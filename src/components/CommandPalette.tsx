import clsx from "clsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowClockwise20Regular,
  ArrowSync20Regular,
  Box20Regular,
  Broom20Regular,
  Camera20Regular,
  Code20Regular,
  DarkTheme20Regular,
  Desktop20Regular,
  FolderOpen20Regular,
  Home20Regular,
  Play20Regular,
  Add20Regular,
  Search20Regular,
  Settings20Regular,
  Stop20Regular,
  WindowConsole20Regular,
  Wrench20Regular,
} from "@fluentui/react-icons";
import { api, errorMessage } from "../lib/api";
import { ACTIONS, primaryAction, type ActionId } from "../lib/actions";
import { canConsole, isHyperV, openConsole, openFolder, openSsh, openVsCodeRemote } from "../lib/launch";
import { envStatus, STATE_LABEL } from "../lib/machine";
import type { Environment } from "../lib/types";
import { useApp, type EnvTab } from "../store";
import { Kbd } from "./ui";

interface Command {
  id: string;
  title: string;
  group: string;
  icon: ReactNode;
  hint?: string;
  keywords?: string;
  run: () => void;
}

/** Subsequence match with a bonus for word starts and contiguous runs. */
function score(query: string, text: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t.includes(q)) return 1000 - t.indexOf(q) + (t.startsWith(q) ? 200 : 0);
  let s = 0;
  let ti = 0;
  let run = 0;
  for (const c of q) {
    const found = t.indexOf(c, ti);
    if (found < 0) return 0;
    run = found === ti ? run + 1 : 0;
    s += 10 + run * 5 + (found === 0 || /[\s:/-]/.test(t[found - 1]) ? 15 : 0);
    ti = found + 1;
  }
  return s;
}

function snapshotNow(env: Environment) {
  const s = useApp.getState();
  const vmId = env.machines[0]?.vmId;
  if (!vmId) return;
  const name = `Snapshot ${new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
  const t = s.toast({ tone: "info", title: `Taking a snapshot of ${env.name}…`, duration: 0 });
  api
    .snapshotCreate(vmId, name)
    .then(() => s.toast({ tone: "success", title: `${env.name}: snapshot taken`, body: name }))
    .catch((e) => s.toast({ tone: "critical", title: "Could not take the snapshot", body: errorMessage(e) }))
    .finally(() => s.dismissToast(t));
}

export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen);
  const setOpen = useApp((s) => s.setPaletteOpen);
  if (!open) return null;
  return <PaletteBody onClose={() => setOpen(false)} />;
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const envs = useApp((s) => s.envs);
  const vms = useApp((s) => s.vms);
  const vmsLoaded = useApp((s) => s.vmsLoaded);
  const vagrantStates = useApp((s) => s.vagrantStates);
  const jobs = useApp((s) => s.jobs);
  const settings = useApp((s) => s.settings);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const commands = useMemo<Command[]>(() => {
    const s = useApp.getState();
    const go = (env: Environment, tab?: EnvTab) => {
      s.navigate({ kind: "env", id: env.id });
      if (tab) s.setEnvTab(env.id, tab);
    };
    const run = (env: Environment, a: ActionId) => void s.runAction(env, a);
    const busy = (env: Environment) => Object.values(jobs).some((j) => j.envId === env.id && j.status === "running");
    const out: Command[] = [];
    const statuses = envs.map((env) => ({ env, st: envStatus(env, { vms, vmsLoaded, vagrantStates }) }));

    for (const { env, st } of statuses) {
      out.push({ id: `go:${env.id}`, group: "Machines", title: env.name, hint: STATE_LABEL[st.state], icon: <Desktop20Regular />, keywords: env.config.boxName ?? "", run: () => go(env) });
    }
    for (const { env, st } of statuses) {
      if (busy(env)) continue;
      const p = primaryAction(st.state);
      const icon = (a: ActionId) => (a === "halt" ? <Stop20Regular /> : a === "reload" || a === "reloadProvision" ? <ArrowClockwise20Regular /> : a === "provision" ? <Wrench20Regular /> : <Play20Regular />);
      const add = (a: ActionId) => out.push({ id: `${a}:${env.id}`, group: "Actions", title: `${ACTIONS[a].label}: ${env.name}`, icon: icon(a), run: () => run(env, a) });
      if (p) add(p);
      if (st.state === "running") {
        add("reload");
        add("provision");
        out.push({ id: `ssh:${env.id}`, group: "Actions", title: `SSH: ${env.name}`, icon: <WindowConsole20Regular />, run: () => void openSsh(env) });
        out.push({ id: `code:${env.id}`, group: "Actions", title: `Open in VS Code (SSH): ${env.name}`, icon: <Code20Regular />, run: () => void openVsCodeRemote(env) });
      }
      if (isHyperV(env) && env.machines[0]?.vmId) {
        out.push({ id: `snap:${env.id}`, group: "Actions", title: `Take snapshot: ${env.name}`, icon: <Camera20Regular />, run: () => snapshotNow(env) });
        if (canConsole(env)) out.push({ id: `con:${env.id}`, group: "Actions", title: `Hyper-V console: ${env.name}`, icon: <Desktop20Regular />, run: () => void openConsole(env) });
      }
      out.push({ id: `cfg:${env.id}`, group: "Actions", title: `Configure: ${env.name}`, icon: <Wrench20Regular />, run: () => go(env, "configure") });
      out.push({ id: `dir:${env.id}`, group: "Actions", title: `Open folder: ${env.name}`, icon: <FolderOpen20Regular />, run: () => void openFolder(env) });
    }

    const stopped = statuses.filter(({ env, st }) => (st.state === "off" || st.state === "saved") && !busy(env));
    const running = statuses.filter(({ env, st }) => st.state === "running" && !busy(env));
    if (stopped.length > 1)
      out.push({ id: "all:up", group: "App", title: `Start all stopped machines (${stopped.length})`, icon: <Play20Regular />, run: () => stopped.forEach(({ env, st }) => run(env, primaryAction(st.state) ?? "up")) });
    if (running.length > 1)
      out.push({ id: "all:halt", group: "App", title: `Stop all running machines (${running.length})`, icon: <Stop20Regular />, run: () => running.forEach(({ env }) => run(env, "halt")) });

    const theme = settings?.theme ?? "system";
    const nextTheme = theme === "dark" ? "light" : "dark";
    out.push(
      { id: "nav:overview", group: "App", title: "Overview", icon: <Home20Regular />, run: () => s.navigate({ kind: "overview" }) },
      { id: "nav:new", group: "App", title: "New machine", icon: <Add20Regular />, run: () => s.navigate({ kind: "new" }) },
      { id: "nav:boxes", group: "App", title: "Boxes", icon: <Box20Regular />, keywords: "images", run: () => s.navigate({ kind: "boxes" }) },
      { id: "nav:catalog", group: "App", title: "Find a box in the public catalog", icon: <Search20Regular />, keywords: "search download add box image", run: () => s.navigate({ kind: "boxes", search: true }) },
      { id: "nav:cleanup", group: "App", title: "Clean up leftover VMs", icon: <Broom20Regular />, run: () => s.navigate({ kind: "cleanup" }) },
      { id: "nav:settings", group: "App", title: "Settings", icon: <Settings20Regular />, keywords: "preferences options", run: () => s.navigate({ kind: "settings" }) },
      { id: "app:refresh", group: "App", title: "Refresh", hint: "F5", icon: <ArrowSync20Regular />, run: () => void Promise.all([s.rescan(), s.pollHyperV()]) },
      { id: "app:theme", group: "App", title: `Switch to ${nextTheme} theme`, icon: <DarkTheme20Regular />, run: () => void s.updateSettings({ theme: nextTheme }) },
    );
    return out;
  }, [envs, vms, vmsLoaded, vagrantStates, jobs, settings]);

  const results = useMemo(() => {
    const q = query.trim();
    return commands
      .map((c) => ({ c, s: Math.max(score(q, c.title), score(q, `${c.title} ${c.keywords ?? ""}`) * 0.8) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => (q ? b.s - a.s : 0))
      .slice(0, 60)
      .map((r) => r.c);
  }, [commands, query]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const exec = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  let lastGroup = "";
  return createPortal(
    <div className="fixed inset-0 z-[96] flex justify-center bg-black/10 pt-[72px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Command palette"
        className="animate-flyout flex h-fit max-h-[min(560px,calc(100vh-120px))] w-[600px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-lg border border-flyout-stroke bg-flyout shadow-dialog backdrop-blur-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-divider px-4">
          <Search20Regular className="shrink-0 text-fg2" />
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                exec(results[index]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="Type a command or a machine name"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg3"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div ref={list} className="min-h-0 overflow-y-auto p-1.5">
          {results.length === 0 && <div className="px-3 py-6 text-center text-[13px] text-fg2">No matching command</div>}
          {results.map((c, i) => {
            const header = !query.trim() && c.group !== lastGroup;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {header && <div className="px-3 pt-2 pb-1 text-[11px] font-semibold text-fg3">{c.group}</div>}
                <button
                  data-index={i}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => exec(c)}
                  className={clsx(
                    "relative flex h-9 w-full items-center gap-3 rounded-[4px] px-3 text-left text-[14px] text-fg",
                    i === index && "bg-subtle-hover",
                  )}
                >
                  {i === index && <span className="absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent" />}
                  <span className="flex size-5 shrink-0 items-center justify-center text-fg2 [&>svg]:size-[18px]">{c.icon}</span>
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  {c.hint && <span className="shrink-0 text-[12px] text-fg3">{c.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
