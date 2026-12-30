export interface LogLine {
  text: string;
  err?: boolean;
}

export interface LogBuffer {
  lines: LogLine[];
  /** The line currently being written (no newline yet). */
  tail: LogLine;
  /** A bare `\r` was seen: the next text overwrites the tail (progress bars). */
  cr: boolean;
}

const MAX_LINES = 5000;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

export const emptyLog = (): LogBuffer => ({ lines: [], tail: { text: "" }, cr: false });

/** Appends a raw output chunk, honouring `\n`, `\r\n` and progress-style `\r`. */
export function appendLog(buf: LogBuffer, chunk: string, err = false): LogBuffer {
  const lines = buf.lines.slice();
  let tail = { ...buf.tail };
  let cr = buf.cr;

  for (const part of chunk.replace(ANSI, "").split(/(\r\n|\n|\r)/)) {
    if (part === "\n" || part === "\r\n") {
      lines.push(tail);
      tail = { text: "" };
      cr = false;
    } else if (part === "\r") {
      cr = true;
    } else if (part) {
      if (cr) {
        tail = { text: "" };
        cr = false;
      }
      tail.text += part;
      if (err) tail.err = true;
    }
  }

  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  return { lines, tail, cr };
}

export function logText(buf: LogBuffer): string {
  return [...buf.lines, buf.tail].map((l) => l.text).join("\n");
}

export function lastMeaningfulLine(buf: LogBuffer): string {
  if (buf.tail.text.trim()) return buf.tail.text.trim();
  for (let i = buf.lines.length - 1; i >= 0; i--) {
    const t = buf.lines[i].text.trim();
    if (t) return t;
  }
  return "";
}

export function lineClass(line: LogLine): string | undefined {
  const t = line.text;
  if (line.err || /\b(error|failed|failure)\b/i.test(t)) return "log-line-err";
  if (/^==> /.test(t)) return "log-line-step";
  if (/^\s*\S+: (Machine booted and ready|.*successfully)/i.test(t)) return "log-line-ok";
  return undefined;
}
