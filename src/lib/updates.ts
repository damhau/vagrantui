import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { errorMessage } from "./api";
import { useApp } from "../store";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "none" }
  | { kind: "available"; version: string; notes?: string }
  | { kind: "downloading"; percent: number | null }
  | { kind: "error"; message: string };

let pending: Update | null = null;
const listeners = new Set<(s: UpdateState) => void>();
let state: UpdateState = { kind: "idle" };

function setState(s: UpdateState) {
  state = s;
  listeners.forEach((l) => l(s));
}

export function getUpdateState() {
  return state;
}

export function onUpdateState(fn: (s: UpdateState) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Looks for a newer release on GitHub. Silent mode only speaks up when one exists. */
export async function checkForUpdate({ silent = false } = {}) {
  if (state.kind === "checking" || state.kind === "downloading") return;
  setState({ kind: "checking" });
  try {
    pending = await check();
    if (!pending) {
      setState({ kind: "none" });
      return;
    }
    setState({ kind: "available", version: pending.version, notes: pending.body ?? undefined });
    const s = useApp.getState();
    s.toast({
      tone: "info",
      title: `Vagrantui ${pending.version} is available`,
      body: "Install it now; the app restarts in a few seconds.",
      duration: 0,
      action: { label: "Install and restart", run: () => void installUpdate() },
    });
  } catch (e) {
    setState(silent ? { kind: "idle" } : { kind: "error", message: errorMessage(e) });
  }
}

export async function installUpdate() {
  if (!pending) return;
  let total = 0;
  let done = 0;
  setState({ kind: "downloading", percent: null });
  try {
    await pending.downloadAndInstall((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? 0;
      if (ev.event === "Progress") {
        done += ev.data.chunkLength;
        setState({ kind: "downloading", percent: total ? Math.round((done / total) * 100) : null });
      }
    });
    await relaunch();
  } catch (e) {
    setState({ kind: "error", message: errorMessage(e) });
    useApp.getState().toast({ tone: "critical", title: "The update could not be installed", body: errorMessage(e) });
  }
}
