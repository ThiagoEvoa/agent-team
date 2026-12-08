import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);
const HTTPS_PORT = 8443;

type ServeConfig = {
  TCP?: Record<string, unknown>;
  Web?: Record<string, unknown>;
  AllowFunnel?: Record<string, boolean>;
  Foreground?: Record<string, ServeConfig>;
};

function usesPort(config: ServeConfig): boolean {
  const hasPort = (key: string) => key.endsWith(`:${HTTPS_PORT}`);
  return !!config.TCP?.[HTTPS_PORT] ||
    Object.keys(config.Web ?? {}).some(hasPort) ||
    Object.entries(config.AllowFunnel ?? {}).some(([key, enabled]) => enabled && hasPort(key)) ||
    Object.values(config.Foreground ?? {}).some(usesPort);
}

export async function inspectTailscale(signal: AbortSignal) {
  const options = { timeout: 6000, maxBuffer: 1024 * 1024, signal };
  const [status, serve] = await Promise.all([
    execute("tailscale", ["status", "--json"], options),
    execute("tailscale", ["serve", "status", "--json"], options),
  ]).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new Error("The tailscale command is unavailable. Open Tailscale and add its CLI to PATH.");
    if (signal.aborted) throw error;
    throw new Error("Could not read Tailscale status. Open Tailscale on your Mac and check that it is connected.");
  });
  const network = JSON.parse(status.stdout);
  const dns: string = typeof network.Self?.DNSName === "string" ? network.Self.DNSName.replace(/\.$/, "") : "";
  if (network.BackendState !== "Running" || !/^[a-z0-9][a-z0-9.-]*\.ts\.net$/i.test(dns)) {
    throw new Error("Connect this Mac to Tailscale with its MagicDNS name before sharing.");
  }
  if (!Array.isArray(network.CertDomains) || !network.CertDomains.includes(dns)) {
    throw new Error("Enable HTTPS Certificates in the Tailscale admin console under DNS, then run /pi-remote again.");
  }
  if (usesPort(JSON.parse(serve.stdout) ?? {})) {
    throw new Error(`Tailscale port ${HTTPS_PORT} is occupied. Pi Remote leaves existing Serve and Funnel routes alone.`);
  }
  return new URL(`https://${dns}:${HTTPS_PORT}`);
}

function startChild(port: number) {
  return spawn("tailscale", ["serve", `--https=${HTTPS_PORT}`, `http://127.0.0.1:${port}`], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export async function serveOnTailnet(port: number, signal: AbortSignal, onExit: () => void) {
  signal.throwIfAborted();
  const child = startChild(port);
  let stopRequested = false;
  let ready = false;
  const stop = () => {
    if (stopRequested) return;
    stopRequested = true;
    if (child.pid === undefined) return;
    try { process.kill(-child.pid, "SIGTERM"); } catch { /* The process group already exited. */ }
  };
  const exitCleanup = () => stop();
  process.once("exit", exitCleanup);
  child.once("close", () => {
    process.off("exit", exitCleanup);
    if (ready && !stopRequested) onExit();
  });

  try {
    await waitForServe(child, signal);
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("Tailscale Serve stopped during startup.");
    ready = true;
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

function waitForServe(child: ChildProcess, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let output = "";
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", aborted);
      child.stdout?.off("data", read);
      child.stderr?.off("data", read);
      child.stdout?.resume();
      child.stderr?.resume();
      child.off("close", closed);
      if (error) reject(error);
      else resolve();
    };
    const read = (part: Buffer) => {
      output = (output + part.toString("utf8")).slice(-4000);
      if (/available within your tailnet/i.test(output) && /proxy http:\/\/127\.0\.0\.1:/i.test(output)) finish();
    };
    const aborted = () => finish(new Error("Sharing was stopped."));
    const closed = () => finish(new Error(
      /funnel/i.test(output) ? "Tailscale refused to start a private Serve route on port 8443." :
      "Tailscale Serve could not start. Run `tailscale serve status` and check that HTTPS certificates are enabled for your tailnet.",
    ));
    const timer = setTimeout(() => finish(new Error(
      "Tailscale Serve did not become ready. Check the Tailscale app and confirm that HTTPS certificates are enabled for your tailnet.",
    )), 12_000);
    child.once("error", () => finish(new Error("Could not start the Tailscale CLI.")));
    child.once("close", closed);
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) aborted();
  });
}
