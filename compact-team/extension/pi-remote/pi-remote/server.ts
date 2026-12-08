import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { inputSequence, type Mirror } from "./mirror.ts";

const COOKIE = "__Host-pi-remote";
const DEVICE_SECONDS = 30 * 24 * 60 * 60;
const MAX_DEVICES = 8;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const token = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

const assetPaths = [
  ["/", "./web/index.html", "text/html"],
  ["/app.js", "./web/app.js", "text/javascript"],
  ["/app.css", "./web/app.css", "text/css"],
  ["/xterm.js", "./node_modules/@xterm/xterm/lib/xterm.mjs", "text/javascript"],
  ["/xterm.css", "./node_modules/@xterm/xterm/css/xterm.css", "text/css"],
] as const;

type Device = { id: string; expires: number };
type Peer = {
  ws: WebSocket;
  device: Device;
  alive: boolean;
  frame: string | undefined;
  window: number;
  packets: number;
};

function json(res: ServerResponse, status: number, body: object) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
}

async function pairToken(req: IncomingMessage): Promise<string | undefined> {
  if (req.headers["content-type"] !== "application/json") return;
  let received = 0;
  let body = "";
  for await (const chunk of req) {
    received += chunk.length;
    if (received > 256) return;
    body += chunk.toString("utf8");
  }
  try {
    const value = JSON.parse(body)?.token;
    if (typeof value === "string" && tokenPattern.test(value)) return value;
  } catch {
    // Invalid requests are indistinguishable from invalid invitations.
  }
}

export async function startRemoteServer(origin: URL, mirror: Pick<Mirror, "snapshot" | "input">, onError: () => void) {
  const assets = new Map<string, { mime: string; bytes: Buffer }>(await Promise.all(assetPaths.map(async ([path, filename, mime]) => [
    path, { mime, bytes: await readFile(new URL(filename, import.meta.url)) },
  ] as const)));
  const devices = new Map<string, Device>();
  const peers = new Set<Peer>();
  const webSockets = new WebSocketServer({ noServer: true, maxPayload: 56 * 1024, perMessageDeflate: false });
  let controller: Peer | undefined;
  let invite: { hash: string; expires: number; onUsed: () => void } | undefined;
  let attemptWindow = 0;
  let attempts = 0;
  let closed = false;

  function authenticated(req: IncomingMessage) {
    const value = req.headers.cookie?.split(/;\s*/).find((field) => field.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const device = value && tokenPattern.test(value) ? devices.get(digest(value)) : undefined;
    return device && device.expires > Date.now() ? device : undefined;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy",
      `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss://${origin.host}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    if (req.headers.host !== origin.host || closed) return json(res, 403, {});
    if (req.method === "GET" && req.url === "/api/state") {
      return authenticated(req) ? json(res, 200, { paired: true }) : json(res, 401, { paired: false });
    }
    const asset = req.method === "GET" && req.url ? assets.get(req.url) : undefined;
    if (asset) {
      return res.writeHead(200, { "Content-Type": `${asset.mime}; charset=utf-8` }).end(asset.bytes);
    }
    if (req.method !== "POST" || req.url !== "/api/pair") return json(res, 404, {});
    if (req.headers.origin !== origin.origin) return json(res, 403, {});

    const now = Date.now();
    if (now - attemptWindow >= 60_000) {
      attemptWindow = now;
      attempts = 0;
    }
    if (++attempts > 30) return json(res, 429, { error: "Too many attempts. Try again in a minute." });
    const presented = await pairToken(req);
    if (!presented || !invite || invite.expires <= Date.now() || invite.hash !== digest(presented)) {
      return json(res, 401, { error: "This invitation has expired or was already used. Run /pi-remote on your Mac for a new one." });
    }
    if (devices.size >= MAX_DEVICES) return json(res, 409, { error: "Revoke a paired device on your Mac before adding another." });

    const onUsed = invite.onUsed;
    invite = undefined;
    const sessionToken = token();
    devices.set(digest(sessionToken), { id: randomBytes(4).toString("hex"), expires: Date.now() + DEVICE_SECONDS * 1000 });
    res.setHeader("Set-Cookie", `${COOKIE}=${sessionToken}; Path=/; Max-Age=${DEVICE_SECONDS}; Secure; HttpOnly; SameSite=Strict`);
    json(res, 200, { paired: true });
    onUsed();
  }

  const server = createServer({ headersTimeout: 5000, requestTimeout: 7000, keepAliveTimeout: 4000 }, (req, res) => {
    void handle(req, res).catch(() => {
      if (!res.destroyed && !res.headersSent) json(res, 400, {});
    });
  });
  server.maxConnections = 32;

  function send(peer: Peer, message: string) {
    if (peer.ws.readyState !== WebSocket.OPEN || peer.ws.bufferedAmount > 512 * 1024) return false;
    peer.ws.send(message);
    return true;
  }

  function setController(peer?: Peer) {
    if (controller === peer) return;
    const previous = controller;
    controller = peer;
    if (previous) send(previous, '{"type":"control","active":false}');
    if (peer) send(peer, '{"type":"control","active":true}');
  }

  function disconnect(peer: Peer) {
    peers.delete(peer);
    if (controller === peer) setController();
    peer.ws.terminate();
  }

  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    const device = !closed && req.url === "/ws" && req.headers.host === origin.host &&
      req.headers.origin === origin.origin ? authenticated(req) : undefined;
    if (!device || peers.size >= 12) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }

    webSockets.handleUpgrade(req, socket, head, (ws) => {
      const peer: Peer = { ws, device, alive: true, frame: undefined, packets: 0, window: Date.now() };
      peers.add(peer);
      ws.on("pong", () => { peer.alive = true; });
      ws.on("error", () => disconnect(peer));
      ws.on("close", () => disconnect(peer));
      send(peer, '{"type":"control","active":false}');

      ws.on("message", (payload, binary) => {
        if (binary || closed || device.expires <= Date.now() || !peers.has(peer)) return;
        const now = Date.now();
        if (now - peer.window >= 1000) {
          peer.window = now;
          peer.packets = 0;
        }
        if (++peer.packets > 120) {
          disconnect(peer);
          return;
        }
        let message;
        try {
          message = JSON.parse(payload.toString());
        } catch {
          return;
        }
        if (!message || typeof message !== "object") return;
        if (message.type === "take") return setController(peer);
        if (message.type === "release" && controller === peer) return setController();
        if (message.type !== "input" || controller !== peer ||
            typeof message.kind !== "string" || typeof message.value !== "string") return;
        const sequence = inputSequence(message.kind, message.value);
        if (!sequence) return;
        try {
          if (!mirror.input(sequence)) setController();
        } catch {
          onError();
        }
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.on("error", onError);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The Pi Remote listener could not start.");

  let cached = "";
  let previous: ReturnType<Mirror["snapshot"]> | undefined;
  const refresh = setInterval(() => {
    if (!peers.size) return;
    try {
      const frame = mirror.snapshot();
      if (frame !== previous) {
        previous = frame;
        cached = JSON.stringify({ type: "frame", ...frame });
      }
      for (const peer of peers) {
        if (peer.frame !== cached && send(peer, cached)) peer.frame = cached;
      }
    } catch {
      onError();
    }
  }, 100);

  const heartbeat = setInterval(() => {
    if (invite && invite.expires <= Date.now()) invite = undefined;
    for (const [hash, device] of devices) if (device.expires <= Date.now()) devices.delete(hash);
    for (const peer of peers) {
      if (!peer.alive || peer.device.expires <= Date.now()) {
        disconnect(peer);
      } else {
        peer.alive = false;
        peer.ws.ping();
      }
    }
  }, 15_000);

  return {
    port: address.port,
    clearInvite() { invite = undefined; },
    invite(expires: number, onUsed: () => void) {
      const value = token();
      invite = { hash: digest(value), expires, onUsed };
      return new URL(`/#pair=${value}`, origin).href;
    },
    devices() {
      return Array.from(devices.values())
        .filter((device) => device.expires > Date.now())
        .map((device) => ({ id: device.id, connected: [...peers].some((peer) => peer.device === device) }));
    },
    revoke(id: string) {
      const match = [...devices.entries()].find(([, device]) => device.id === id);
      if (!match) return false;
      const [hash, device] = match;
      devices.delete(hash);
      for (const peer of peers) if (peer.device === device) disconnect(peer);
      return true;
    },
    release() { setController(); },
    close() {
      if (closed) return;
      closed = true;
      invite = undefined;
      devices.clear();
      clearInterval(refresh);
      clearInterval(heartbeat);
      for (const peer of peers) disconnect(peer);
      webSockets.close();
      server.close();
      server.closeAllConnections();
    },
  };
}

export type RemoteServer = Awaited<ReturnType<typeof startRemoteServer>>;
