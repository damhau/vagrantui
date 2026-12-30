import { create } from "zustand";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { api, errorMessage, isTauri } from "./lib/api";
import { ACTIONS, type ActionId } from "./lib/actions";
import { appendLog, emptyLog, logText, type LogBuffer } from "./lib/output";
import type {
  BoxUpdate,
  Environment,
  FsChanged,
  HyperVVm,
  JobRecord,
  PathInfo,
  Settings,
  VagrantMachineStatus,
} from "./lib/types";

export type View =
  | { kind: "overview" }
  | { kind: "env"; id: string }
  | { kind: "new"; box?: string; provider?: "hyperv" | "virtualbox" }
  | { kind: "boxes"; search?: boolean }
  | { kind: "cleanup" }
  | { kind: "settings" };

export type EnvTab = "overview" | "configure" | "snapshots" | "terminal" | "files" | "output";

export type JobStatus = "running" | "success" | "failed" | "cancelled";

/** Pseudo environments for tasks that don't belong to a machine. */
export const BOXES_SCOPE = "__boxes__";
export const CLEANUP_SCOPE = "__cleanup__";

export interface Job {
  id: string;
  envId: string;
  envName: string;
  cwd: string;
  action: string;
  label: string;
  progress: string;
  args: string[];
  status: JobStatus;
  startedAt: number;
  endedAt?: number;
  exitCode?: number | null;
  log: LogBuffer;
  /** Loaded from a previous session: the log is read from disk on demand. */
  fromHistory?: boolean;
  logLoaded?: boolean;
}

export interface Toast {
  id: string;
  tone: "success" | "critical" | "info";
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
  /** Milliseconds; 0 keeps it until dismissed. */
  duration?: number;
}

export interface CommandSpec {
  envId: string;
  envName: string;
  /** Empty for global commands. */
  cwd: string;
  args: string[];
  action: string;
  progress: string;
  /** Short verb for notifications, e.g. "start". */
  verb: string;
  focusOutput?: boolean;
  onDone?: (ok: boolean) => void;
}

const HISTORY = 40;

interface AppState {
  settings: Settings | null;
  envs: Environment[];
  scanned: boolean;
  vms: Record<string, HyperVVm>;
  vmsLoaded: boolean;
  hypervError: string | null;
  cpuHistory: Record<string, number[]>;
  memHistory: Record<string, number[]>;
  vagrantStates: Record<string, VagrantMachineStatus[]>;
  /** Existence of the folders leftover VMs point to (keyed lower-case). */
  pathInfo: Record<string, PathInfo>;
  boxUpdates: BoxUpdate[] | null;
  lastFsChange: (FsChanged & { at: number }) | null;

  view: View;
  envTab: Record<string, EnvTab>;
  search: string;
  paletteOpen: boolean;

  jobs: Record<string, Job>;
  jobOrder: string[];
  selectedJob: Record<string, string>;
  toasts: Toast[];

  init: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  rescan: () => Promise<void>;
  pollHyperV: () => Promise<void>;
  refreshVagrantStatus: (env: Environment) => Promise<void>;
  onFsChanged: (ev: FsChanged) => void;
  setBoxUpdates: (u: BoxUpdate[] | null) => void;

  navigate: (view: View) => void;
  setEnvTab: (envId: string, tab: EnvTab) => void;
  setSearch: (q: string) => void;
  setPaletteOpen: (open: boolean) => void;

  runCommand: (spec: CommandSpec) => Promise<string>;
  runAction: (env: Environment, action: ActionId, opts?: { focusOutput?: boolean; onDone?: (ok: boolean) => void }) => Promise<string>;
  cancelJob: (jobId: string) => Promise<void>;
  selectJob: (envId: string, jobId: string) => void;
  ensureJobLog: (jobId: string) => Promise<void>;
  clearFinishedJobs: (envId: string) => void;

  toast: (t: Omit<Toast, "id">) => string;
  dismissToast: (id: string) => void;
}

let pollInFlight = false;
let rescanTimer: number | undefined;

function notify(title: string, body?: string) {
  const s = useApp.getState().settings;
  if (!isTauri || !s?.notifications) return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  try {
    sendNotification({ title, body });
  } catch {
    /* notifications unavailable */
  }
}

export const useApp = create<AppState>((set, get) => ({
  settings: null,
  envs: [],
  scanned: false,
  vms: {},
  vmsLoaded: false,
  hypervError: null,
  cpuHistory: {},
  memHistory: {},
  vagrantStates: {},
  pathInfo: {},
  boxUpdates: null,
  lastFsChange: null,

  view: { kind: "overview" },
  envTab: {},
  search: "",
  paletteOpen: false,

  jobs: {},
  jobOrder: [],
  selectedJob: {},
  toasts: [],

  async init() {
    if (!isTauri) {
      set({ scanned: true, hypervError: "Run inside the Vagrantui app to manage machines." });
      return;
    }
    const settings = await api.getSettings();
    set({ settings });
    void api.watchRoots(settings.roots).catch(() => {});
    void api
      .historyList()
      .then((records) => {
        const jobs: Record<string, Job> = {};
        const order: string[] = [];
        for (const r of records) jobs[r.id] = fromRecord(r);
        for (const r of records) order.push(r.id);
        set((s) => ({ jobs: { ...jobs, ...s.jobs }, jobOrder: [...order.filter((id) => !s.jobs[id]), ...s.jobOrder] }));
      })
      .catch(() => {});
    await Promise.all([get().rescan(), get().pollHyperV()]);
  },

  async updateSettings(patch) {
    const current = get().settings;
    if (!current) return;
    const next = { ...current, ...patch };
    set({ settings: next });
    try {
      await api.saveSettings(next);
    } catch (e) {
      get().toast({ tone: "critical", title: "Could not save settings", body: errorMessage(e) });
    }
    if (patch.roots) {
      void api.watchRoots(next.roots).catch(() => {});
      await get().rescan();
    }
  },

  async rescan() {
    const roots = get().settings?.roots ?? [];
    try {
      const envs = await api.scanEnvironments(roots);
      set({ envs, scanned: true, pathInfo: {} });
      // Slow path only for environments Hyper-V can't answer for.
      for (const env of envs) {
        const usesHyperV = env.machines.every((m) => (m.provider ?? env.config.provider) === "hyperv");
        const created = env.machines.some((m) => m.vmId);
        if (!usesHyperV && created && !get().vagrantStates[env.id]) void get().refreshVagrantStatus(env);
      }
      void refreshPathInfo();
    } catch (e) {
      set({ scanned: true });
      get().toast({ tone: "critical", title: "Could not read workspace folders", body: errorMessage(e) });
    }
  },

  async pollHyperV() {
    if (pollInFlight) return;
    pollInFlight = true;
    try {
      const list = await api.hypervVms();
      const vms: Record<string, HyperVVm> = {};
      const cpu = { ...get().cpuHistory };
      const mem = { ...get().memHistory };
      for (const vm of list) {
        const id = vm.id.toLowerCase();
        vms[id] = vm;
        const on = vm.state === "Running";
        cpu[id] = [...(cpu[id] ?? []).slice(-(HISTORY - 1)), on ? vm.cpu : 0];
        mem[id] = [...(mem[id] ?? []).slice(-(HISTORY - 1)), on ? vm.memoryDemand || vm.memory : 0];
      }
      set({ vms, cpuHistory: cpu, memHistory: mem, vmsLoaded: true, hypervError: null });
      void refreshPathInfo();
    } catch (e) {
      set({ vmsLoaded: true, hypervError: errorMessage(e) });
    } finally {
      pollInFlight = false;
    }
  },

  async refreshVagrantStatus(env) {
    try {
      const states = await api.vagrantStatus(env.path);
      set({ vagrantStates: { ...get().vagrantStates, [env.id]: states } });
    } catch {
      /* status stays "unknown" */
    }
  },

  onFsChanged(ev) {
    set({ lastFsChange: { ...ev, at: Date.now() } });
    window.clearTimeout(rescanTimer);
    rescanTimer = window.setTimeout(() => void get().rescan(), 150);
  },

  setBoxUpdates(boxUpdates) {
    set({ boxUpdates });
  },

  navigate(view) {
    set({ view });
  },
  setEnvTab(envId, tab) {
    set({ envTab: { ...get().envTab, [envId]: tab } });
  },
  setSearch(search) {
    set({ search });
  },
  setPaletteOpen(paletteOpen) {
    set({ paletteOpen });
  },

  async runCommand(spec) {
    const id = crypto.randomUUID();
    const job: Job = {
      id,
      envId: spec.envId,
      envName: spec.envName,
      cwd: spec.cwd,
      action: spec.action,
      label: `vagrant ${spec.args.join(" ")}`,
      progress: spec.progress,
      args: spec.args,
      status: "running",
      startedAt: Date.now(),
      log: emptyLog(),
      logLoaded: true,
    };
    set((s) => ({
      jobs: { ...s.jobs, [id]: job },
      jobOrder: [...s.jobOrder, id],
      selectedJob: { ...s.selectedJob, [spec.envId]: id },
      envTab: spec.focusOutput ? { ...s.envTab, [spec.envId]: "output" } : s.envTab,
    }));

    const patch = (fn: (j: Job) => Partial<Job>) =>
      set((s) => {
        const j = s.jobs[id];
        return j ? { jobs: { ...s.jobs, [id]: { ...j, ...fn(j) } } } : {};
      });

    const persist = () => {
      const j = get().jobs[id];
      if (!j || j.status === "running") return;
      void api.historySave(toRecord(j), logText(j.log)).catch(() => {});
    };

    const finish = (code: number | null) => {
      const j = get().jobs[id];
      if (!j) return;
      if (j.status !== "running") {
        persist(); // cancelled: keep what was printed
        return;
      }
      const ok = code === 0;
      patch(() => ({ status: ok ? "success" : "failed", exitCode: code, endedAt: Date.now() }));
      persist();
      const title = ok ? `${spec.envName}: ${spec.verb} finished` : `${spec.envName}: ${spec.verb} failed`;
      const isMachine = !spec.envId.startsWith("__");
      get().toast(
        ok
          ? { tone: "success", title }
          : {
              tone: "critical",
              title,
              body: code === null ? "The task was stopped." : `vagrant exited with code ${code}.`,
              action: isMachine
                ? {
                    label: "View output",
                    run: () => {
                      get().navigate({ kind: "env", id: spec.envId });
                      get().setEnvTab(spec.envId, "output");
                      get().selectJob(spec.envId, id);
                    },
                  }
                : undefined,
            },
      );
      notify(title, ok ? undefined : code === null ? "The task was stopped." : `vagrant exited with code ${code}.`);
      spec.onDone?.(ok);
      void get().rescan();
      void get().pollHyperV();
    };

    try {
      await api.runVagrant(id, spec.cwd, spec.args, (ev) => {
        if (ev.event === "output") {
          patch((j) => ({ log: appendLog(j.log, ev.data.text, ev.data.stream === "stderr") }));
        } else if (ev.event === "exit") {
          finish(ev.data.code);
        }
      });
    } catch (e) {
      patch((j) => ({
        log: appendLog(j.log, `${errorMessage(e)}\n`, true),
        status: "failed",
        endedAt: Date.now(),
      }));
      get().toast({ tone: "critical", title: `Could not run vagrant`, body: errorMessage(e) });
      spec.onDone?.(false);
    }
    return id;
  },

  runAction(env, action, opts) {
    const def = ACTIONS[action];
    return get().runCommand({
      envId: env.id,
      envName: env.name,
      cwd: env.path,
      args: def.args,
      action,
      progress: def.progress,
      verb: def.label.toLowerCase(),
      focusOutput: opts?.focusOutput,
      onDone: opts?.onDone,
    });
  },

  async cancelJob(jobId) {
    const job = get().jobs[jobId];
    if (!job || job.status !== "running") return;
    set((s) => ({
      jobs: { ...s.jobs, [jobId]: { ...job, status: "cancelled", endedAt: Date.now() } },
    }));
    try {
      await api.cancelJob(jobId);
    } catch (e) {
      get().toast({ tone: "critical", title: "Could not stop the task", body: errorMessage(e) });
    }
    void get().pollHyperV();
  },

  selectJob(envId, jobId) {
    set({ selectedJob: { ...get().selectedJob, [envId]: jobId } });
  },

  async ensureJobLog(jobId) {
    const j = get().jobs[jobId];
    if (!j || j.logLoaded) return;
    set((s) => ({ jobs: { ...s.jobs, [jobId]: { ...j, logLoaded: true } } }));
    let text: string;
    try {
      text = await api.historyLog(jobId);
    } catch (e) {
      text = errorMessage(e);
    }
    set((s) => {
      const cur = s.jobs[jobId];
      return cur ? { jobs: { ...s.jobs, [jobId]: { ...cur, log: appendLog(emptyLog(), text) } } } : {};
    });
  },

  clearFinishedJobs(envId) {
    const removed: string[] = [];
    set((s) => {
      const jobs = { ...s.jobs };
      const jobOrder = s.jobOrder.filter((id) => {
        const j = jobs[id];
        if (j && j.envId === envId && j.status !== "running") {
          delete jobs[id];
          removed.push(id);
          return false;
        }
        return true;
      });
      return { jobs, jobOrder };
    });
    if (removed.length) void api.historyDelete(removed).catch(() => {});
  },

  toast(t) {
    const id = crypto.randomUUID();
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
    const duration = t.duration ?? (t.tone === "critical" ? 9000 : 4500);
    if (duration > 0) setTimeout(() => get().dismissToast(id), duration);
    return id;
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
}));

function toRecord(j: Job): JobRecord {
  return {
    id: j.id,
    envId: j.envId,
    envName: j.envName,
    cwd: j.cwd,
    action: j.action,
    label: j.label,
    progress: j.progress,
    args: j.args,
    status: j.status === "running" ? "cancelled" : j.status,
    startedAt: j.startedAt,
    endedAt: j.endedAt ?? null,
    exitCode: j.exitCode ?? null,
  };
}

function fromRecord(r: JobRecord): Job {
  return {
    ...r,
    endedAt: r.endedAt ?? undefined,
    log: emptyLog(),
    fromHistory: true,
    logLoaded: false,
  };
}

/* ------------------------------------------------------------- Leftovers */

const VAGRANT_VM_PATH = /^(.*)\\\.vagrant\\machines\\([^\\]+)\\hyperv\\?$/i;

/** The environment folder a Vagrant-created Hyper-V VM belongs to. */
export function vagrantEnvDir(vm: HyperVVm): { dir: string; machine: string } | null {
  const m = VAGRANT_VM_PATH.exec(vm.path ?? "");
  return m ? { dir: m[1], machine: m[2] } : null;
}

async function refreshPathInfo() {
  const { vms, envs, pathInfo } = useApp.getState();
  const tracked = new Set(envs.flatMap((e) => e.machines.map((m) => m.vmId?.toLowerCase()).filter(Boolean)));
  const dirs = Object.values(vms)
    .filter((vm) => !tracked.has(vm.id.toLowerCase()))
    .map((vm) => vagrantEnvDir(vm)?.dir)
    .filter((d): d is string => !!d && !pathInfo[d.toLowerCase()]);
  if (!dirs.length) return;
  try {
    const info = await api.pathInfo([...new Set(dirs)]);
    const next = { ...useApp.getState().pathInfo };
    for (const i of info) next[i.path.toLowerCase()] = i;
    useApp.setState({ pathInfo: next });
  } catch {
    /* ignore */
  }
}

export interface Leftover {
  vm: HyperVVm;
  dir: string;
  /** "gone": folder deleted; "replaced": folder now tracks another VM; "outside": folder not in the workspace. */
  reason: "gone" | "replaced" | "outside";
}

export function computeLeftovers(s: Pick<AppState, "vms" | "envs" | "pathInfo" | "settings">): Leftover[] {
  const tracked = new Set(s.envs.flatMap((e) => e.machines.map((m) => m.vmId?.toLowerCase()).filter(Boolean)));
  const envDirs = new Set(s.envs.map((e) => e.id));
  const roots = (s.settings?.roots ?? []).map((r) => r.toLowerCase().replace(/\\+$/, ""));
  const out: Leftover[] = [];
  for (const vm of Object.values(s.vms)) {
    if (tracked.has(vm.id.toLowerCase())) continue;
    const loc = vagrantEnvDir(vm);
    if (!loc) continue; // not created by Vagrant: none of our business
    const key = loc.dir.toLowerCase();
    const info = s.pathInfo[key];
    if (!info) continue; // not checked yet
    if (!info.exists || !info.hasVagrantfile) out.push({ vm, dir: loc.dir, reason: "gone" });
    else if (envDirs.has(key)) out.push({ vm, dir: loc.dir, reason: "replaced" });
    else if (!roots.some((r) => key.startsWith(`${r}\\`))) out.push({ vm, dir: loc.dir, reason: "outside" });
  }
  return out.sort((a, b) => a.vm.name.localeCompare(b.vm.name));
}

/* ----------------------------------------------------------------- Hooks */

/** Running job for an environment, if any. */
export function useRunningJob(envId: string): Job | undefined {
  return useApp((s) => {
    for (let i = s.jobOrder.length - 1; i >= 0; i--) {
      const j = s.jobs[s.jobOrder[i]];
      if (j && j.envId === envId && j.status === "running") return j;
    }
    return undefined;
  });
}

const NO_ROOTS: string[] = [];

/** Workspace folders (stable reference while settings load). */
export function useRoots(): string[] {
  return useApp((s) => s.settings?.roots ?? NO_ROOTS);
}

export function useStatusSources() {
  const vms = useApp((s) => s.vms);
  const vmsLoaded = useApp((s) => s.vmsLoaded);
  const vagrantStates = useApp((s) => s.vagrantStates);
  return { vms, vmsLoaded, vagrantStates };
}
