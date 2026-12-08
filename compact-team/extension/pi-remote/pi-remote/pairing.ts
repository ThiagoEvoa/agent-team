import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { promisify } from "node:util";
import QRCode from "qrcode";

const execute = promisify(execFile);

export async function showPairing(url: string, expiresAt: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const qr = await QRCode.toDataURL(url, { width: 360, margin: 3, errorCorrectionLevel: "M" });
  signal.throwIfAborted();
  const path = `/${randomBytes(24).toString("base64url")}`;
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pair with Pi</title>
  <style>body{margin:0;padding:24px;background:#131819;color:#edf3f2;font:16px system-ui}main{max-width:440px;margin:6vh auto}img{display:block;width:min(100%,360px);height:auto;margin:24px 0;border-radius:10px}label{display:block}input{box-sizing:border-box;width:100%;margin-top:8px;padding:12px;background:#20292a;color:inherit;border:1px solid #536560;border-radius:8px;font:14px ui-monospace,monospace}p{color:#b4c3bf;line-height:1.55}</style>
  <main><h1>Pair with Pi</h1><p>Connect your phone to Tailscale, then scan this code or copy the link into its browser.</p><img width="360" height="360" alt="One-time Pi pairing QR code" src="${qr}">
  <label>Pairing link<input readonly spellcheck="false" value="${escape(url)}"></label><p>Expires ${escape(new Date(expiresAt).toLocaleString())} or after the first use.</p></main></html>`;
  const server = createServer({ headersTimeout: 5000, requestTimeout: 5000 }, (req, res) => {
    const address = server.address();
    if (typeof address !== "object" || !address || req.headers.host !== `127.0.0.1:${address.port}` ||
        req.method !== "GET" || req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
    }).end(body);
  });
  let timer: ReturnType<typeof setTimeout>;
  const close = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", close);
    server.close();
    server.closeAllConnections();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    timer = setTimeout(close, Math.min(expiresAt - Date.now(), 2_147_483_647));
    signal.addEventListener("abort", close, { once: true });
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("The local pairing window could not start.");
    await execute("/usr/bin/open", [`http://127.0.0.1:${address.port}${path}`], { timeout: 5000, signal });
  } catch (error) {
    close();
    throw error;
  }
}
