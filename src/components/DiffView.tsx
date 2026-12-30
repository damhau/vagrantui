import clsx from "clsx";
import { useMemo } from "react";
import { diffLines, diffStats, foldDiff } from "../lib/diff";

/** Compact unified diff with folded context (Fluent colors). */
export function DiffView({ before, after, maxHeight = 420 }: { before: string; after: string; maxHeight?: number }) {
  const { chunks, stats } = useMemo(() => {
    const lines = diffLines(before, after);
    return { chunks: foldDiff(lines, 2), stats: diffStats(lines) };
  }, [before, after]);

  return (
    <div className="overflow-hidden rounded-lg border border-card-stroke">
      <div className="flex h-8 items-center gap-3 border-b border-divider bg-card-secondary px-3 text-[12px] text-fg2">
        <span className="text-success">+{stats.added}</span>
        <span className="text-critical">−{stats.removed}</span>
        <span>Vagrantfile</span>
      </div>
      <div className="selectable overflow-auto bg-log font-mono text-[12px] leading-[18px]" style={{ maxHeight }}>
        {chunks.map((c, i) =>
          c.kind === "gap" ? (
            <div key={i} className="border-y border-divider bg-card-secondary px-3 py-0.5 text-[11px] text-fg3">
              ⋯ {c.count} unchanged line{c.count === 1 ? "" : "s"}
            </div>
          ) : (
            c.lines.map((l, j) => (
              <div
                key={`${i}-${j}`}
                className={clsx(
                  "flex whitespace-pre",
                  l.kind === "add" && "bg-success-bg",
                  l.kind === "del" && "bg-critical-bg",
                )}
              >
                <span className="w-10 shrink-0 pr-2 text-right text-fg3 select-none">{l.kind === "add" ? "" : l.a}</span>
                <span className="w-10 shrink-0 pr-2 text-right text-fg3 select-none">{l.kind === "del" ? "" : l.b}</span>
                <span className={clsx("w-4 shrink-0 select-none", l.kind === "add" ? "text-success" : l.kind === "del" ? "text-critical" : "text-fg3")}>
                  {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
                </span>
                <span className="pr-4">{l.text || " "}</span>
              </div>
            ))
          ),
        )}
      </div>
    </div>
  );
}
