import { Terminal } from "/xterm.js";

const element = (id) => document.getElementById(id);
const view = element("view");
const status = element("status");
const control = element("control");
const notice = element("notice");
const retry = element("retry");
const draft = element("draft");
const insert = element("insert");
const submit = element("submit");
const keyButtons = [...document.querySelectorAll("[data-key]")];

const terminal = new Terminal({
  scrollback: 400,
  convertEol: false,
  cursorBlink: false,
  fontFamily: '"SF Mono", Menlo, Consolas, monospace',
  fontSize: 13,
  theme: { background: "#101515", foreground: "#e7efec", cursor: "#a4e5c4", selectionBackground: "#4b6158" },
});
terminal.open(element("terminal"));

let socket;
let connecting = false;
let reconnectTimer;
let delay = 800;
let controlActive = false;
let paused = false;
let hiddenAt = 0;
let lastFrame;
let pendingFrame;
let writing = false;
let invitation = new URLSearchParams(location.hash.slice(1)).get("pair");
if (location.hash) history.replaceState(null, "", location.pathname);

function show(title, detail, allowRetry = false) {
  notice.hidden = false;
  element("notice-title").textContent = title;
  element("notice-detail").textContent = detail;
  retry.hidden = !allowRetry;
}

function refreshControls() {
  const connected = socket?.readyState === WebSocket.OPEN;
  control.disabled = !connected || paused;
  control.textContent = controlActive ? "Release control" : "Take control";
  control.setAttribute("aria-pressed", String(controlActive));
  const enabled = connected && controlActive && !paused;
  for (const field of [draft, insert, submit, ...keyButtons]) field.disabled = !enabled;
  terminal.options.disableStdin = !enabled;
  if (connected) status.textContent = paused ? "Pi is in an external editor or terminal app" :
    controlActive ? "Controlling Pi" : "Viewing Pi";
}

function send(message) {
  if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 64 * 1024) return false;
  socket.send(JSON.stringify(message));
  return true;
}

function input(kind, value) {
  return controlActive && !paused && send({ type: "input", kind, value });
}

function updateFrame(frame) {
  lastFrame = frame;
  pendingFrame = frame;
  if (writing) return;
  draw();
}

function draw() {
  const frame = pendingFrame;
  if (!frame) return;
  pendingFrame = undefined;
  paused = frame.paused;
  refreshControls();

  const availableWidth = Math.max(100, view.clientWidth - 16);
  const font = Math.max(10, Math.min(15, Math.floor(availableWidth / (frame.columns * 0.62))));
  const rows = Math.max(3, Math.floor((view.clientHeight - 16) / (font + 3)));
  if (terminal.options.fontSize !== font) terminal.options.fontSize = font;
  if (terminal.cols !== frame.columns || terminal.rows !== rows) terminal.resize(frame.columns, rows);

  const buffer = terminal.buffer.active;
  const scrollDistance = Math.max(0, buffer.baseY - buffer.viewportY);
  const lines = frame.lines.map((line) => `\x1b[0m${line}`);
  const offset = Math.max(0, lines.length - rows);
  const cursor = frame.cursor;
  const placeCursor = !paused && cursor && cursor.row >= offset && cursor.row < offset + rows
    ? `\x1b[${cursor.row - offset + 1};${Math.min(frame.columns, cursor.col + 1)}H\x1b[?25h`
    : "";
  writing = true;
  terminal.write(`\x1b[?25l\x1b[0m\x1b[3J\x1b[2J\x1b[H${lines.join("\r\n")}${placeCursor}`, () => {
    if (scrollDistance > 0) terminal.scrollToLine(Math.max(0, terminal.buffer.active.baseY - scrollDistance));
    writing = false;
    draw();
  });
}

function forgetFrame() {
  lastFrame = pendingFrame = undefined;
  paused = false;
  terminal.clear();
  terminal.write("\x1b[?25l\x1b[0m\x1b[3J\x1b[2J\x1b[H");
}

function reconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, delay);
  delay = Math.min(delay * 2, 10_000);
}

async function connect() {
  if (connecting || socket) return;
  clearTimeout(reconnectTimer);
  connecting = true;
  status.textContent = "Connecting…";
  notice.hidden = true;
  try {
    if (invitation) {
      const response = await fetch("/api/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: invitation }),
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) {
        const { error } = await response.json();
        if (response.status !== 429) invitation = null;
        show("Could not pair", error ?? "Run /pi-remote on your Mac to generate a new link.", response.status === 429);
        status.textContent = "Pairing required";
        return;
      }
      invitation = null;
    }
    const state = await fetch("/api/state", { signal: AbortSignal.timeout(7000) });
    if (state.status === 401) {
      forgetFrame();
      show("Pair with Pi", "Run /pi-remote on your Mac and open the new invitation on this phone.");
      status.textContent = "Pairing required";
      return;
    }
    if (!state.ok) throw new Error("Pi is unavailable");
    const address = new URL("/ws", location.href);
    address.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const peer = new WebSocket(address);
    socket = peer;
    const timeout = setTimeout(() => { if (peer.readyState === WebSocket.CONNECTING) peer.close(); }, 6000);
    peer.addEventListener("open", () => {
      clearTimeout(timeout);
      delay = 800;
      refreshControls();
      notice.hidden = true;
    });
    peer.addEventListener("message", (event) => {
      if (socket !== peer) return;
      const message = JSON.parse(event.data);
      if (message.type === "control") {
        controlActive = message.active;
        refreshControls();
      }
      if (message.type === "frame") updateFrame(message);
    });
    peer.addEventListener("close", () => {
      clearTimeout(timeout);
      if (socket !== peer) return;
      socket = undefined;
      controlActive = false;
      refreshControls();
      status.textContent = "Disconnected · reconnecting";
      reconnect();
    });
  } catch {
    status.textContent = "Disconnected · reconnecting";
    show("Waiting for Pi", "Check that Tailscale is connected and that Pi is still sharing on your Mac.", true);
    reconnect();
  } finally {
    connecting = false;
  }
}

control.addEventListener("click", () => send({ type: controlActive ? "release" : "take" }));
retry.addEventListener("click", connect);
for (const button of keyButtons) button.addEventListener("click", () => input("key", button.dataset.key));

function sendDraft(withEnter) {
  if (!draft.value) {
    if (withEnter) input("key", "Enter");
    return;
  }
  if (!input("paste", draft.value)) return;
  draft.value = "";
  if (withEnter) input("key", "Enter");
}

draft.maxLength = 12_000;
insert.addEventListener("click", () => sendDraft(false));
element("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  sendDraft(true);
});

const plainKeys = new Set(["Enter", "Escape", "Tab", "Backspace", "Delete", "Home", "End",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"]);
terminal.attachCustomKeyEventHandler((event) => {
  if (event.type !== "keydown" || event.isComposing || event.metaKey || !controlActive) return true;
  if (event.ctrlKey && event.key.toLowerCase() === "c" && terminal.hasSelection()) return true;
  let key;
  if (event.ctrlKey && !event.altKey && !event.shiftKey && /^[acekuw]$/i.test(event.key)) key = `Ctrl+${event.key.toUpperCase()}`;
  if (!event.ctrlKey && event.altKey && event.key === "Enter") key = "Alt+Enter";
  if (!event.ctrlKey && !event.altKey && event.shiftKey && ["Tab", "Enter"].includes(event.key)) key = `Shift+${event.key}`;
  if (!event.ctrlKey && !event.altKey && !event.shiftKey && plainKeys.has(event.key)) key = event.key;
  if (!key || !input("key", key)) return true;
  event.preventDefault();
  return false;
});
terminal.onData((data) => {
  if (/[\x00-\x1f\x7f-\x9f]/.test(data)) return;
  input(data.length > 12 ? "paste" : "text", data);
});
view.addEventListener("paste", (event) => {
  const text = event.clipboardData?.getData("text");
  if (text && input("paste", text.slice(0, 12_000))) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

function wake() {
  if (socket) {
    const previous = socket;
    socket = undefined;
    previous.close();
    controlActive = false;
    refreshControls();
  }
  connect();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (Date.now() - hiddenAt > 5000) wake();
});
window.addEventListener("online", wake);
new ResizeObserver(() => { if (lastFrame) updateFrame(lastFrame); }).observe(view);
refreshControls();
connect();
