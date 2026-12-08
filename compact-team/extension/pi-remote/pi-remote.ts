import { AsyncLocalStorage } from "node:async_hooks";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey } from "@earendil-works/pi-tui";
import { attachMirror, type Mirror } from "./pi-remote/mirror.ts";
import { showPairing } from "./pi-remote/pairing.ts";
import { startRemoteServer, type RemoteServer } from "./pi-remote/server.ts";
import { inspectTailscale, serveOnTailnet } from "./pi-remote/tailscale.ts";

type Share = {
  abort: AbortController;
  pairing?: AbortController;
  mirror?: Mirror;
  server?: RemoteServer;
  stopServe?: () => void;
  unsubscribe?: () => void;
  origin?: URL;
};

const statusKey = "pi-remote";
const stopKey = "ctrl+alt+r";

function invitationLifetime(value?: string) {
  if (!value) return 86_400_000;
  const match = /^(\d{1,4})(m|h)$/.exec(value);
  if (!match) return;
  const minutes = Number(match[1]) * (match[2] === "h" ? 60 : 1);
  if (minutes >= 1 && minutes <= 1440) return minutes * 60_000;
}

export default function piRemote(pi: ExtensionAPI) {
  let share: Share | undefined;
  const remoteInput = new AsyncLocalStorage<boolean>();

  function stop(ctx: ExtensionContext) {
    const current = share;
    if (!current) return false;
    share = undefined;
    current.abort.abort();
    current.pairing?.abort();
    current.unsubscribe?.();
    current.server?.close();
    current.mirror?.stop();
    current.stopServe?.();
    ctx.ui.setStatus(statusKey, undefined);
    return true;
  }

  pi.on("session_shutdown", (_event, ctx) => { stop(ctx); });

  async function shareSession(ctx: ExtensionContext) {
    const current: Share = { abort: new AbortController() };
    share = current;
    const signal = current.abort.signal;
    const fail = (message: string) => {
      if (share === current && stop(ctx)) ctx.ui.notify(message, "error");
    };

    current.unsubscribe = ctx.ui.onTerminalInput((data) => {
      if (remoteInput.getStore() || current.mirror?.injecting) return;
      if (matchesKey(data, stopKey)) {
        if (stop(ctx)) ctx.ui.notify("Phone access stopped.", "info");
        return { consume: true };
      }
      if (!isKeyRelease(data) && !/^\x1b\[(?:[IO]|\d+;\d+R)$/.test(data)) current.server?.release();
    });

    try {
      const origin = await inspectTailscale(signal);
      signal.throwIfAborted();
      const tui = await ctx.ui.custom<unknown>((instance, _theme, _keys, done) => {
        done(instance);
        return { render: () => [], invalidate() {} };
      }, { overlay: true });
      signal.throwIfAborted();
      const mirror = attachMirror(tui);
      current.mirror = mirror;
      current.origin = origin;
      const server = await startRemoteServer(origin, {
        snapshot: mirror.snapshot,
        input: (sequence) => remoteInput.run(true, () => mirror.input(sequence)),
      }, () => fail("Pi Remote stopped after a mirror or connection error. Your local Pi session is still open."));
      if (signal.aborted) {
        server.close();
        return;
      }
      current.server = server;
      const stopServe = await serveOnTailnet(server.port, signal, () => fail("Tailscale Serve stopped. Phone access is off."));
      if (signal.aborted) {
        stopServe();
        return;
      }
      current.stopServe = stopServe;
      ctx.ui.setStatus(statusKey, "Phone access on");
      return current;
    } catch (error) {
      if (!signal.aborted) fail(error instanceof Error ? error.message : "Pi Remote could not start.");
    }
  }

  async function pair(current: Share, ctx: ExtensionContext, lifetime: number) {
    const server = current.server;
    if (!server) return;
    current.pairing?.abort();
    const pairing = new AbortController();
    current.pairing = pairing;
    const expires = Date.now() + lifetime;
    const url = server.invite(expires, () => { pairing.abort(); });
    try {
      await showPairing(url, expires, pairing.signal);
      if (!pairing.signal.aborted) ctx.ui.notify("Pairing link and QR code opened on your Mac.", "info");
    } catch {
      if (current.pairing !== pairing || pairing.signal.aborted) return;
      server.clearInvite();
      pairing.abort();
      ctx.ui.notify("Could not open the local pairing window. Run /pi-remote to try again.", "error");
    }
  }

  pi.registerCommand("pi-remote", {
    description: "Share this live Pi session with your phone over Tailscale",
    getArgumentCompletions: (prefix) => ["pair", "status", "devices", "revoke", "stop"]
      .filter((name) => name.startsWith(prefix)).map((name) => ({ value: name, label: name })),
    handler: async (args, ctx) => {
      if (ctx.mode !== "tui") {
        ctx.ui.notify("Pi Remote requires an interactive Pi terminal.", "warning");
        return;
      }
      const [action = "pair", value, extra] = args.trim().split(/\s+/).filter(Boolean);
      if (action === "stop" && !value) {
        ctx.ui.notify(stop(ctx) ? "Phone access stopped." : "Phone access is off.", "info");
        return;
      }
      if (action === "status" && !value) {
        ctx.ui.notify(share?.stopServe && share.origin
          ? `Phone access on at ${share.origin.origin}. Stop from this Mac with Ctrl+Alt+R.`
          : share ? "Starting Pi Remote…" : "Phone access is off.", "info");
        return;
      }
      if (action === "devices" && !value) {
        const devices = share?.server?.devices() ?? [];
        ctx.ui.notify(devices.length
          ? devices.map(({ id, connected }) => `${id} (${connected ? "connected" : "paired"})`).join(", ")
          : "No paired devices.", "info");
        return;
      }
      if (action === "revoke" && value && !extra) {
        ctx.ui.notify(share?.server?.revoke(value) ? `Revoked device ${value}.` : "Device was not found.", "info");
        return;
      }
      const lifetime = action === "pair" && !extra ? invitationLifetime(value) : undefined;
      if (!lifetime) {
        ctx.ui.notify("Use /pi-remote [pair [10m] | status | devices | revoke <id> | stop]. Invitations can last 1 minute to 24 hours.", "warning");
        return;
      }
      if (remoteInput.getStore()) {
        ctx.ui.notify("Create pairing links from your Mac terminal.", "warning");
        return;
      }
      if (share && !share.stopServe) {
        ctx.ui.notify("Pi Remote is starting. Try again in a moment.", "info");
        return;
      }
      const current = share ?? await shareSession(ctx);
      if (current && share === current) await pair(current, ctx, lifetime);
    },
  });
}
