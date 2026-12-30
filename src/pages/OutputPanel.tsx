import clsx from "clsx";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Copy16Regular,
  Delete20Regular,
  Dismiss20Regular,
  Send16Regular,
  WindowConsole20Regular,
} from "@fluentui/react-icons";
import { Button, Card, EmptyState, IconButton, StatusBadge, TextField } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { formatDuration, formatWhen } from "../lib/format";
import { lineClass, logText, type LogLine } from "../lib/output";

import { useApp, type Job } from "../store";

export function JobBadge({ status }: { status: Job["status"] }) {
  return status === "running" ? (
    <StatusBadge tone="accent" label="Running" busy />
  ) : status === "success" ? (
    <StatusBadge tone="success" label="Succeeded" />
  ) : status === "failed" ? (
    <StatusBadge tone="critical" label="Failed" />
  ) : (
    <StatusBadge tone="neutral" label="Stopped" />
  );
}

export function OutputPanel({ envId }: { envId: string }) {
  const jobs = useApp(
    useShallow((s) =>
      s.jobOrder
        .map((id) => s.jobs[id])
        .filter((j) => j && j.envId === envId)
        .reverse(),
    ),
  );
  const selectedId = useApp((s) => s.selectedJob[envId]);
  const selectJob = useApp((s) => s.selectJob);
  const clear = useApp((s) => s.clearFinishedJobs);
  const job = jobs.find((j) => j.id === selectedId) ?? jobs[0];

  if (!job) {
    return (
      <div className="px-10 pt-5">
        <Card>
          <EmptyState icon={<WindowConsole20Regular />} title="No tasks yet">
            Output from vagrant up, halt, provision and the other actions streams here live.
          </EmptyState>
        </Card>
      </div>
    );
  }

  return (
    <div className="animate-page flex h-full gap-4 px-10 pt-5 pb-6">
      {jobs.length > 1 && (
        <div className="flex w-60 shrink-0 flex-col">
          <div className="mb-2 flex h-7 items-center justify-between">
            <span className="text-[12px] font-semibold text-fg2">History</span>
            <Button size="sm" variant="subtle" icon={<Delete20Regular />} onClick={() => clear(envId)}>
              Clear
            </Button>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
            {jobs.map((j) => (
              <button
                key={j.id}
                onClick={() => selectJob(envId, j.id)}
                className={clsx(
                  "relative w-full rounded-[4px] px-3 py-2 text-left transition-colors",
                  j.id === job.id ? "bg-subtle-hover" : "hover:bg-subtle-hover active:bg-subtle-pressed",
                )}
              >
                {j.id === job.id && <span className="absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent" />}
                <div className="truncate font-mono text-[12px] text-fg">{j.label}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-fg3">
                  <StatusGlyph status={j.status} />
                  {formatWhen(j.startedAt)} · {formatDuration((j.endedAt ?? Date.now()) - j.startedAt)}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
      <JobLog key={job.id} job={job} />
    </div>
  );
}

function StatusGlyph({ status }: { status: Job["status"] }) {
  return (
    <span
      className={clsx(
        "inline-block size-1.5 rounded-full",
        status === "running" && "bg-accent",
        status === "success" && "bg-success",
        status === "failed" && "bg-critical",
        status === "cancelled" && "bg-neutral",
      )}
    />
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

export function JobLog({ job }: { job: Job }) {
  const cancel = useApp((s) => s.cancelJob);
  const toast = useApp((s) => s.toast);
  const ensureLog = useApp((s) => s.ensureJobLog);
  useEffect(() => {
    if (job.fromHistory && !job.logLoaded) void ensureLog(job.id);
  }, [job.id, job.fromHistory, job.logLoaded, ensureLog]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [input, setInput] = useState("");
  const [copied, setCopied] = useState(false);
  const running = job.status === "running";
  const now = useNow(running);

  // Follow the output unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [job.log]);

  const send = async () => {
    try {
      await api.writeJobStdin(job.id, input);
      setInput("");
    } catch (e) {
      toast({ tone: "critical", title: "Could not send input", body: errorMessage(e) });
    }
  };

  return (
    <Card className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-divider px-4">
        <span className="truncate font-mono text-[13px] font-semibold">{job.label}</span>
        <JobBadge status={job.status} />
        <span className="text-[12px] text-fg3 tabular-nums">
          {formatWhen(job.startedAt)} · {formatDuration((job.endedAt ?? now) - job.startedAt)}
          {job.exitCode != null && job.exitCode !== 0 && ` · exit code ${job.exitCode}`}
        </span>
        <div className="flex-1" />
        <IconButton
          label={copied ? "Copied" : "Copy output"}
          size="sm"
          icon={<Copy16Regular />}
          onClick={() => {
            void navigator.clipboard.writeText(logText(job.log));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        />
        {running && (
          <Button size="sm" icon={<Dismiss20Regular />} onClick={() => void cancel(job.id)}>
            Stop
          </Button>
        )}
      </div>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="selectable min-h-0 flex-1 overflow-auto bg-log px-4 py-3 font-mono text-[12.5px] leading-[19px] whitespace-pre text-fg"
      >
        <LogLines lines={job.log.lines} />
        {(job.log.tail.text || running) && (
          <div className={lineClass(job.log.tail)}>
            {job.log.tail.text}
            {running && <span className="ml-px inline-block h-[14px] w-[7px] translate-y-[2px] animate-pulse bg-fg2" />}
          </div>
        )}
        {!running && job.log.lines.length === 0 && !job.log.tail.text && <div className="text-fg3">No output.</div>}
      </div>

      {running && (
        <div className="flex shrink-0 items-center gap-2 border-t border-divider px-4 py-2.5">
          <TextField
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void send()}
            placeholder="Answer a prompt from vagrant (e.g. pick a network switch)…"
            className="flex-1"
            spellCheck={false}
          />
          <Button icon={<Send16Regular />} onClick={() => void send()}>
            Send
          </Button>
        </div>
      )}
    </Card>
  );
}

const LogLines = memo(function LogLines({ lines }: { lines: LogLine[] }) {
  return (
    <>
      {lines.map((l, i) => (
        <LogRow key={i} line={l} />
      ))}
    </>
  );
});

const LogRow = memo(function LogRow({ line }: { line: LogLine }) {
  return <div className={lineClass(line)}>{line.text || " "}</div>;
});
