import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";
import { WebSocket } from "ws";
import { attachMirror, inputSequence } from "./mirror.ts";
import { startRemoteServer } from "./server.ts";

test("mirror preserves the local renderer, filters output, and suspends input outside the TUI", () => {
  const keys: string[] = [];
  const cursor = () => ({ row: 0, col: 7 });
  const tui = {
    terminal: { columns: 80, rows: 24 },
    ownsTerminal: true,
    previousScreen: ["\x1b[32mHello\x1b[0m\x1b]52;c;private\x07\x1b[2J"],
    doRender() { this.extractCursorPosition(); },
    extractCursorPosition: cursor,
    handleTerminalInput: (data: string) => { keys.push(data); },
    renderNow() { this.doRender(); },
  };
  const draw = tui.doRender;
  const mirror = attachMirror(tui);
  assert.deepEqual(mirror.snapshot().lines, ["\x1b[32mHello\x1b[0m"]);
  assert.deepEqual(mirror.snapshot().cursor, { row: 0, col: 7 });
  assert.equal(mirror.input("x"), true);
  tui.ownsTerminal = false;
  assert.equal(mirror.input("y"), false);
  assert.equal(mirror.snapshot().paused, true);
  mirror.stop();
  assert.equal(tui.doRender, draw);
  assert.equal(tui.extractCursorPosition, cursor);
  assert.deepEqual(keys, ["x"]);
  assert.equal(inputSequence("paste", "a\r\nb\x1b"), "\x1b[200~a\nb\x1b[201~");
  assert.equal(inputSequence("key", "Shift+Enter"), "\x1b[13;2u");
  assert.equal(inputSequence("text", "\r\x1b"), undefined);
});

test("invitations are single-use and private, and revocation immediately closes the WebSocket", { timeout: 5000 }, async (t) => {
  const origin = new URL("https://pi.example.ts.net:8443");
  const input: string[] = [];
  const frame = { columns: 80, rows: 24, lines: ["Live Pi"], cursor: null, paused: false };
  const server = await startRemoteServer(origin, {
    snapshot: () => frame,
    input: (sequence) => { input.push(sequence); return true; },
  }, () => assert.fail("Unexpected server error"));
  t.after(() => server.close());

  function http(path: string, method = "GET", headers: Record<string, string> = {}, body?: string) {
    return new Promise<{ status: number; cookie?: string }>((resolve, reject) => {
      const req = request({
        host: "127.0.0.1", port: server.port, path, method,
        headers: { Host: origin.host, ...headers },
      }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode!, cookie: res.headers["set-cookie"]?.[0] }));
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  function ws(cookie?: string, from = origin.origin) {
    return new WebSocket(`ws://127.0.0.1:${server.port}/ws`, {
      origin: from, headers: { Host: origin.host, ...(cookie ? { Cookie: cookie } : {}) },
    });
  }

  async function rejectUpgrade(peer: WebSocket) {
    const [error] = await once(peer, "error");
    assert.match(error.message, /403/);
  }

  assert.equal((await http("/", "GET", { Host: "unexpected" })).status, 403);
  assert.equal((await http("/api/state")).status, 401);
  await rejectUpgrade(ws());
  let used = 0;
  const invitation = server.invite(Date.now() + 5000, () => { used++; });
  const value = new URLSearchParams(new URL(invitation).hash.slice(1)).get("pair");
  const headers = { Origin: origin.origin, "Content-Type": "application/json" };
  const body = JSON.stringify({ token: value });
  assert.equal((await http("/api/pair", "POST", { ...headers, Origin: "https://other.invalid" }, body)).status, 403);
  const responses = await Promise.all([http("/api/pair", "POST", headers, body), http("/api/pair", "POST", headers, body)]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 401]);
  assert.equal(used, 1);
  const setCookie = responses.find((response) => response.cookie)!.cookie!;
  assert.match(setCookie, /Secure; HttpOnly; SameSite=Strict/);
  const cookie = setCookie.split(";")[0];
  assert.equal((await http("/api/state", "GET", { Cookie: cookie })).status, 200);
  await rejectUpgrade(ws(cookie, "https://other.invalid"));

  const peer = ws(cookie);
  const received: object[] = [];
  peer.on("message", (payload) => { received.push(JSON.parse(payload.toString())); });
  await once(peer, "open");
  peer.send(JSON.stringify({ type: "input", kind: "text", value: "ignored" }));
  peer.send('{"type":"take"}');
  peer.send(JSON.stringify({ type: "input", kind: "paste", value: "draft" }));
  for (let attempt = 0; attempt < 30 && !received.some((message) => "lines" in message); attempt++) await sleep(20);
  assert(received.some((message) => "lines" in message && JSON.stringify(message.lines) === '["Live Pi"]'));
  assert.deepEqual(input, ["\x1b[200~draft\x1b[201~"]);
  server.release();
  peer.send(JSON.stringify({ type: "input", kind: "key", value: "Enter" }));
  await sleep(30);
  assert.equal(input.length, 1);

  const closed = once(peer, "close");
  assert.equal(server.revoke(server.devices()[0].id), true);
  await closed;
  assert.equal((await http("/api/state", "GET", { Cookie: cookie })).status, 401);
  await rejectUpgrade(ws(cookie));
});
