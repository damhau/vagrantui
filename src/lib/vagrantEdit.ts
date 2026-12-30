/**
 * Reads and rewrites individual settings of a Vagrantfile in place, keeping
 * everything else (comments, provisioning, triggers, formatting) untouched.
 * Works on the common single-machine layout:
 *
 *   Vagrant.configure("2") do |config|
 *     config.vm.box = "..."
 *     config.vm.provider "hyperv" do |h|
 *       h.cpus = 2
 *     end
 *   end
 */

export type RubyValue = string | number | boolean | null;

export interface FieldValue {
  value: RubyValue;
  /** false when the line holds an expression (e.g. ENV["CPUS"] || 2). */
  literal: boolean;
  raw: string;
}

export type FieldKey =
  | "box"
  | "boxVersion"
  | "hostname"
  | "bridge"
  | "syncedFolder"
  | "vmName"
  | "cpus"
  | "memory"
  | "maxMemory"
  | "linkedClone"
  | "nested"
  | "autoStart"
  | "autoStop"
  | "checkpoints"
  | "gui";

type Spec =
  | { scope: "vm"; attr: string }
  | { scope: "provider"; attr: Record<string, string> }
  | { scope: "special" };

const FIELDS: Record<FieldKey, Spec> = {
  box: { scope: "vm", attr: "box" },
  boxVersion: { scope: "vm", attr: "box_version" },
  hostname: { scope: "vm", attr: "hostname" },
  bridge: { scope: "special" },
  syncedFolder: { scope: "special" },
  vmName: { scope: "provider", attr: { hyperv: "vmname", virtualbox: "name" } },
  cpus: { scope: "provider", attr: { hyperv: "cpus", virtualbox: "cpus" } },
  memory: { scope: "provider", attr: { hyperv: "memory", virtualbox: "memory" } },
  maxMemory: { scope: "provider", attr: { hyperv: "maxmemory" } },
  linkedClone: { scope: "provider", attr: { hyperv: "linked_clone", virtualbox: "linked_clone" } },
  nested: { scope: "provider", attr: { hyperv: "enable_virtualization_extensions" } },
  autoStart: { scope: "provider", attr: { hyperv: "auto_start_action" } },
  autoStop: { scope: "provider", attr: { hyperv: "auto_stop_action" } },
  checkpoints: { scope: "provider", attr: { hyperv: "enable_checkpoints" } },
  gui: { scope: "provider", attr: { virtualbox: "gui" } },
};

export function fieldSupported(key: FieldKey, provider: string): boolean {
  const spec = FIELDS[key];
  return spec.scope !== "provider" || provider in spec.attr;
}

interface Block {
  start: number;
  end: number;
  indent: string;
  inner: string;
  variable: string;
}

export interface Doc {
  /** Separator after each line (files can mix LF and CRLF; each line keeps its own). */
  seps: string[];
  lines: string[];
  eol: string;
  configure: Block;
  provider: (Block & { name: string }) | null;
  multiMachine: boolean;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isComment = (l: string) => /^\s*#/.test(l);
const indentOf = (l: string) => /^\s*/.exec(l)![0];

/** Line index of the `end` closing a block opened at `start` (by indentation). */
function blockEnd(lines: string[], start: number): number {
  const ind = indentOf(lines[start]);
  const re = new RegExp(`^${esc(ind)}end\\b`);
  for (let i = start + 1; i < lines.length; i++) if (re.test(lines[i])) return i;
  return -1;
}

function innerIndent(lines: string[], b: { start: number; end: number; indent: string }): string {
  for (let i = b.start + 1; i < b.end; i++) {
    const l = lines[i];
    if (l.trim() && !isComment(l) && indentOf(l).length > b.indent.length) return indentOf(l);
  }
  return `${b.indent}  `;
}

export function analyze(text: string): Doc | null {
  const parts = text.split(/(\r?\n)/);
  const lines = parts.filter((_, i) => i % 2 === 0);
  const seps = parts.filter((_, i) => i % 2 === 1);
  const crlf = seps.filter((s) => s === "\r\n").length;
  const eol = crlf > seps.length - crlf ? "\r\n" : "\n";
  const ci = lines.findIndex((l) => !isComment(l) && /Vagrant\.configure\s*\(?\s*["']2["']\s*\)?\s*do\s*\|\s*(\w+)\s*\|/.test(l));
  if (ci < 0) return null;
  const cfgVar = /\|\s*(\w+)\s*\|/.exec(lines[ci])![1];
  let ce = blockEnd(lines, ci);
  if (ce < 0) {
    for (let i = lines.length - 1; i > ci; i--) if (/^\s*end\b/.test(lines[i])) { ce = i; break; }
    if (ce < 0) return null;
  }
  const cIndent = indentOf(lines[ci]);
  const configure: Block = { start: ci, end: ce, indent: cIndent, inner: "", variable: cfgVar };
  configure.inner = innerIndent(lines, configure);

  let provider: Doc["provider"] = null;
  const pRe = new RegExp(`^\\s*${esc(cfgVar)}\\.vm\\.provider\\s+[:"']?(\\w+)["']?[^\\n]*?\\bdo\\s*\\|\\s*(\\w+)\\s*\\|`);
  for (let i = ci + 1; i < ce; i++) {
    const m = pRe.exec(lines[i]);
    if (!m || isComment(lines[i])) continue;
    const end = blockEnd(lines, i);
    if (end < 0 || end > ce) continue;
    const b = { start: i, end, indent: indentOf(lines[i]), inner: "", variable: m[2], name: m[1] };
    b.inner = innerIndent(lines, b);
    provider = b;
    break;
  }

  const defRe = new RegExp(`^\\s*${esc(cfgVar)}\\.vm\\.define\\b`);
  const multiMachine = lines.some((l, i) => i > ci && i < ce && !isComment(l) && defRe.test(l));
  return { lines, seps, eol, configure, provider, multiMachine };
}

/* ----------------------------------------------------------- Ruby values */

function stripComment(s: string): string {
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === "\\") i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === "#") return s.slice(0, i).trimEnd();
  }
  return s.trim();
}

export function parseRuby(raw: string): FieldValue {
  const r = stripComment(raw);
  let m: RegExpExecArray | null;
  if ((m = /^"((?:[^"\\]|\\.)*)"$/.exec(r))) return { value: m[1].replace(/\\(.)/g, "$1"), literal: !m[1].includes("#{"), raw: r };
  if ((m = /^'((?:[^'\\]|\\.)*)'$/.exec(r))) return { value: m[1].replace(/\\(['\\])/g, "$1"), literal: true, raw: r };
  if ((m = /^:(\w+)$/.exec(r))) return { value: m[1], literal: true, raw: r };
  if (/^-?\d+$/.test(r)) return { value: Number(r), literal: true, raw: r };
  if (r === "true" || r === "false") return { value: r === "true", literal: true, raw: r };
  if (r === "nil") return { value: null, literal: true, raw: r };
  return { value: r, literal: false, raw: r };
}

export function rubyLiteral(v: RubyValue): string {
  if (v === null) return "nil";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  return JSON.stringify(v).replace(/#\{/g, "\\#{");
}

/* --------------------------------------------------------------- Reading */

function attrLine(doc: Doc, variable: string, attr: string, from: number, to: number): { index: number; m: RegExpExecArray } | null {
  const re = new RegExp(`^(\\s*)${esc(variable)}\\.${esc(attr)}\\s*=\\s*(.*)$`);
  for (let i = from; i < to; i++) {
    if (isComment(doc.lines[i])) continue;
    const m = re.exec(doc.lines[i]);
    if (m) return { index: i, m };
  }
  return null;
}

/** Top-level `config.vm.*` lines: inside configure, outside the provider block. */
function vmLine(doc: Doc, attr: string) {
  const c = doc.configure;
  const p = doc.provider;
  const found = attrLine(doc, `${c.variable}.vm`, attr, c.start + 1, p ? p.start : c.end);
  return found ?? (p ? attrLine(doc, `${c.variable}.vm`, attr, p.end + 1, c.end) : null);
}

function networkLine(doc: Doc) {
  const c = doc.configure;
  const re = new RegExp(`^\\s*${esc(c.variable)}\\.vm\\.network\\s+[:"']public_network["']?(.*)$`);
  for (let i = c.start + 1; i < c.end; i++) {
    if (isComment(doc.lines[i])) continue;
    const m = re.exec(doc.lines[i]);
    if (m) return { index: i, m };
  }
  return null;
}

const SYNCED_DISABLED = (v: string) =>
  new RegExp(`^\\s*${esc(v)}\\.vm\\.synced_folder\\s+["']\\.["']\\s*,\\s*["']/vagrant["'].*disabled:\\s*true`);

function syncedLine(doc: Doc): number {
  const c = doc.configure;
  const re = SYNCED_DISABLED(c.variable);
  for (let i = c.start + 1; i < c.end; i++) if (!isComment(doc.lines[i]) && re.test(doc.lines[i])) return i;
  return -1;
}

export function readField(doc: Doc, key: FieldKey, provider: string): FieldValue | undefined {
  const spec = FIELDS[key];
  if (key === "bridge") {
    const n = networkLine(doc);
    if (!n) return undefined;
    const b = /bridge:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/.exec(n.m[1]);
    return b ? parseRuby(b[1]) : { value: "", literal: true, raw: "" };
  }
  if (key === "syncedFolder") {
    const disabled = syncedLine(doc) >= 0;
    return { value: !disabled, literal: true, raw: disabled ? "disabled" : "" };
  }
  if (spec.scope === "vm") {
    const l = vmLine(doc, spec.attr);
    return l ? parseRuby(l.m[2]) : undefined;
  }
  if (spec.scope === "provider") {
    const attr = spec.attr[provider];
    const p = doc.provider;
    if (!attr || !p || p.name !== provider) return undefined;
    const l = attrLine(doc, p.variable, attr, p.start + 1, p.end);
    return l ? parseRuby(l.m[2]) : undefined;
  }
  return undefined;
}

export function readAll(text: string, provider: string): Partial<Record<FieldKey, FieldValue>> {
  const doc = analyze(text);
  if (!doc) return {};
  const out: Partial<Record<FieldKey, FieldValue>> = {};
  for (const key of Object.keys(FIELDS) as FieldKey[]) {
    const v = readField(doc, key, provider);
    if (v) out[key] = v;
  }
  return out;
}

/* --------------------------------------------------------------- Writing */

function join(doc: Doc): string {
  return doc.lines.map((l, i) => l + (doc.seps[i] ?? "")).join("");
}

/** Inserts lines before `index`; they use the file's dominant line ending. */
function insertLines(doc: Doc, index: number, ...lines: string[]) {
  doc.lines.splice(index, 0, ...lines);
  doc.seps.splice(index, 0, ...lines.map(() => doc.eol));
}

function removeLine(doc: Doc, index: number) {
  doc.lines.splice(index, 1);
  doc.seps.splice(index, 1);
}

function replaceValue(line: string, m: RegExpExecArray, literal: string): string {
  const rest = m[2];
  const comment = rest.slice(stripComment(rest).length).match(/\s*#.*$/)?.[0] ?? "";
  return `${line.slice(0, line.length - rest.length)}${literal}${comment}`;
}

/** Where a new `config.vm.*` line goes: after the last one near the top. */
function vmInsertIndex(doc: Doc): number {
  const c = doc.configure;
  const re = new RegExp(`^\\s*${esc(c.variable)}\\.vm\\.(box|box_version|box_check_update|hostname|network|synced_folder)\\b`);
  let last = c.start;
  const stop = doc.provider ? doc.provider.start : c.end;
  for (let i = c.start + 1; i < stop; i++) if (!isComment(doc.lines[i]) && re.test(doc.lines[i])) last = i;
  return last + 1;
}

/**
 * Sets one field. `null` removes a `config.vm.*` line, and writes `nil` for
 * provider settings that mean "off" when nil (e.g. maxmemory).
 */
export function writeField(text: string, key: FieldKey, value: RubyValue, provider: string): string {
  const doc = analyze(text);
  if (!doc) return text;
  const c = doc.configure;
  const spec = FIELDS[key];

  if (key === "bridge") {
    const n = networkLine(doc);
    const v = typeof value === "string" ? value : "";
    if (n) {
      const line = doc.lines[n.index];
      if (/bridge:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/.test(line)) {
        doc.lines[n.index] = v
          ? line.replace(/bridge:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/, `bridge: ${rubyLiteral(v)}`)
          : line.replace(/\s*,\s*bridge:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/, "");
      } else if (v) {
        const code = stripComment(line);
        doc.lines[n.index] = `${code}, bridge: ${rubyLiteral(v)}${line.slice(code.length)}`;
      }
    } else if (v) {
      insertLines(doc, vmInsertIndex(doc), `${c.inner}${c.variable}.vm.network "public_network", bridge: ${rubyLiteral(v)}`);
    }
    return join(doc);
  }

  if (key === "syncedFolder") {
    const idx = syncedLine(doc);
    if (value && idx >= 0) removeLine(doc, idx);
    if (!value && idx < 0) {
      insertLines(doc, vmInsertIndex(doc), `${c.inner}${c.variable}.vm.synced_folder ".", "/vagrant", disabled: true`);
    }
    return join(doc);
  }

  if (spec.scope === "vm") {
    const l = vmLine(doc, spec.attr);
    if (value === null || value === "") {
      if (l) removeLine(doc, l.index);
    } else if (l) {
      doc.lines[l.index] = replaceValue(doc.lines[l.index], l.m, rubyLiteral(value));
    } else {
      insertLines(doc, vmInsertIndex(doc), `${c.inner}${c.variable}.vm.${spec.attr} = ${rubyLiteral(value)}`);
    }
    return join(doc);
  }

  if (spec.scope === "provider") {
    const attr = spec.attr[provider];
    if (!attr) return text;
    const p = doc.provider && doc.provider.name === provider ? doc.provider : null;
    if (p) {
      const l = attrLine(doc, p.variable, attr, p.start + 1, p.end);
      if (l) {
        doc.lines[l.index] = replaceValue(doc.lines[l.index], l.m, rubyLiteral(value));
      } else if (value !== null) {
        insertLines(doc, p.end, `${p.inner}${p.variable}.${attr} = ${rubyLiteral(value)}`);
      }
    } else if (value !== null) {
      const v = provider === "hyperv" ? "h" : "vb";
      const block = [`${c.inner}${c.variable}.vm.provider "${provider}" do |${v}|`, `${c.inner}  ${v}.${attr} = ${rubyLiteral(value)}`, `${c.inner}end`];
      const prev = doc.lines[c.end - 1] ?? "";
      insertLines(doc, c.end, ...(prev.trim() ? ["", ...block] : block));
    }
    return join(doc);
  }
  return text;
}

export function writeFields(text: string, patch: Partial<Record<FieldKey, RubyValue>>, provider: string): string {
  let out = text;
  for (const [k, v] of Object.entries(patch) as [FieldKey, RubyValue][]) out = writeField(out, k, v, provider);
  return out;
}
