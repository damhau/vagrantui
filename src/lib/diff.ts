export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
  /** 1-based line numbers in the old / new text. */
  a?: number;
  b?: number;
}

/** Line diff (LCS). Vagrantfiles are small, so O(n·m) is fine. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  if (a.length * b.length > 4_000_000) {
    return [...a.map((text, i) => ({ kind: "del" as const, text, a: i + 1 })), ...b.map((text, i) => ({ kind: "add" as const, text, b: i + 1 }))];
  }
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) out.push({ kind: "same", text: a[i], a: ++i, b: ++j });
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: "del", text: a[i], a: ++i });
    else out.push({ kind: "add", text: b[j], b: ++j });
  }
  while (i < n) out.push({ kind: "del", text: a[i], a: ++i });
  while (j < m) out.push({ kind: "add", text: b[j], b: ++j });
  return out;
}

export type DiffChunk = { kind: "lines"; lines: DiffLine[] } | { kind: "gap"; count: number };

/** Keeps `context` unchanged lines around each change and folds the rest. */
export function foldDiff(lines: DiffLine[], context = 3): DiffChunk[] {
  const keep = new Array(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.kind !== "same") for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const chunks: DiffChunk[] = [];
  let i = 0;
  while (i < lines.length) {
    if (keep[i]) {
      const start = i;
      while (i < lines.length && keep[i]) i++;
      chunks.push({ kind: "lines", lines: lines.slice(start, i) });
    } else {
      const start = i;
      while (i < lines.length && !keep[i]) i++;
      chunks.push({ kind: "gap", count: i - start });
    }
  }
  return chunks;
}

export function diffStats(lines: DiffLine[]) {
  return { added: lines.filter((l) => l.kind === "add").length, removed: lines.filter((l) => l.kind === "del").length };
}
