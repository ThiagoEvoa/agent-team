import { stripVTControlCharacters } from "node:util";

export type Frame = {
  columns: number;
  rows: number;
  lines: string[];
  cursor: { row: number; col: number } | null;
  paused: boolean;
};

type Cursor = Frame["cursor"];
type TuiInternals = {
  terminal: { columns: number; rows: number };
  ownsTerminal: boolean;
  previousLines?: string[];
  previousScreen?: string[];
  doRender(): void;
  extractCursorPosition(lines: string[], height: number): Cursor;
  handleTerminalInput(data: string): void;
  renderNow(): void;
};

const SGR = /\x1b\[[0-9;:]{0,80}m/g;
const controlStrings = /(?:\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$))|(?:\x1b[_P^X][^\x1b]*(?:\x1b\\|$))/g;
const controls = /[\x00-\x1f\x7f-\x9f]/g;

function cleanLine(line: string): string {
  if (/\x1b(?:_G|\]1337;File=)/.test(line)) return "[image on Mac]";
  const clean = line.replace(controlStrings, "").slice(0, 4096);
  const parts: string[] = [];
  let start = 0;
  for (const match of clean.matchAll(SGR)) {
    parts.push(stripVTControlCharacters(clean.slice(start, match.index)).replace(controls, ""), match[0]);
    start = match.index! + match[0].length;
  }
  parts.push(stripVTControlCharacters(clean.slice(start)).replace(controls, ""));
  return parts.join("");
}

const keys = new Map([
  ["Enter", "\r"], ["Shift+Enter", "\x1b[13;2u"], ["Alt+Enter", "\x1b[13;3u"],
  ["Escape", "\x1b"], ["Tab", "\t"], ["Shift+Tab", "\x1b[Z"],
  ["Backspace", "\x7f"], ["Delete", "\x1b[3~"], ["Home", "\x1b[H"], ["End", "\x1b[F"],
  ["ArrowUp", "\x1b[A"], ["ArrowDown", "\x1b[B"], ["ArrowRight", "\x1b[C"], ["ArrowLeft", "\x1b[D"],
  ["PageUp", "\x1b[5~"], ["PageDown", "\x1b[6~"],
  ["Ctrl+A", "\x01"], ["Ctrl+C", "\x03"], ["Ctrl+E", "\x05"], ["Ctrl+K", "\x0b"],
  ["Ctrl+U", "\x15"], ["Ctrl+W", "\x17"],
]);

export function inputSequence(kind: string, value: string): string | undefined {
  if (kind === "key") return keys.get(value);
  if ((kind !== "text" && kind !== "paste") || value.length > 12_000) return;
  if (kind === "text") return value.replace(controls, "") || undefined;
  const text = value.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
  return text ? `\x1b[200~${text}\x1b[201~` : undefined;
}

export function attachMirror(candidate: unknown) {
  const tui = candidate as TuiInternals;
  if (typeof tui?.doRender !== "function" || typeof tui.extractCursorPosition !== "function" ||
      typeof tui.handleTerminalInput !== "function" || typeof tui.renderNow !== "function" ||
      typeof tui.ownsTerminal !== "boolean" || !tui.terminal ||
      !(Array.isArray(tui.previousLines) || Array.isArray(tui.previousScreen))) {
    throw new Error("This Pi version has an unsupported terminal renderer. Sharing stayed off.");
  }

  const originalRender = tui.doRender;
  const originalCursor = tui.extractCursorPosition;
  let active = true;
  let injecting = false;
  let cursor: Cursor = null;
  let paused: Frame = { columns: 80, rows: 24, lines: [], cursor: null, paused: true };
  let frame: Frame = paused;
  let lastLines: string[] | undefined;
  let changed = true;

  function captureCursor(this: TuiInternals, lines: string[], height: number) {
    cursor = originalCursor.call(this, lines, height);
    return cursor;
  }

  function observeRender(this: TuiInternals) {
    originalRender.call(this);
    changed = true;
  }

  function stop() {
    active = false;
    if (tui.doRender === observeRender) tui.doRender = originalRender;
    if (tui.extractCursorPosition === captureCursor) tui.extractCursorPosition = originalCursor;
  }

  try {
    tui.extractCursorPosition = captureCursor;
    tui.doRender = observeRender;
    tui.renderNow();
  } catch (error) {
    stop();
    throw error;
  }

  return {
    stop,
    get injecting() { return injecting; },
    snapshot(): Frame {
      if (!active || !tui.ownsTerminal) return paused;
      const source = tui.previousScreen ?? tui.previousLines!;
      const columns = Math.min(500, Math.max(2, tui.terminal.columns || 80));
      const rows = Math.min(180, Math.max(2, tui.terminal.rows || 24));
      if (!changed && source === lastLines && frame.columns === columns && frame.rows === rows) return frame;
      lastLines = source;
      changed = false;
      const lines: string[] = [];
      let characters = 0;
      for (let index = source.length - 1; index >= 0 && lines.length < 400; index--) {
        const line = cleanLine(source[index]);
        characters += line.length;
        if (characters > 180_000) break;
        lines.push(line);
      }
      const offset = source.length - lines.length;
      const position = cursor && cursor.row >= offset ? { col: cursor.col, row: cursor.row - offset } : null;
      frame = { columns, rows, lines: lines.reverse(), cursor: position, paused: false };
      if (paused.columns !== columns || paused.rows !== rows) paused = { ...paused, columns, rows };
      return frame;
    },
    input(sequence: string): boolean {
      if (!active || !tui.ownsTerminal) return false;
      injecting = true;
      try {
        tui.handleTerminalInput(sequence);
        return true;
      } finally {
        injecting = false;
      }
    },
  };
}

export type Mirror = ReturnType<typeof attachMirror>;
