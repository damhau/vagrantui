import type { Environment, HyperVVm, Machine, VagrantMachineStatus } from "./types";

export type MachineState =
  | "running"
  | "off"
  | "saved"
  | "paused"
  | "transition"
  | "not_created"
  | "missing"
  | "unknown";

export interface MachineStatus {
  state: MachineState;
  /** Raw provider state (e.g. "Starting") for transitions. */
  detail?: string;
  vm?: HyperVVm;
}

const HYPERV_STATE: Record<string, MachineState> = {
  Running: "running",
  Off: "off",
  Saved: "saved",
  Paused: "paused",
  Starting: "transition",
  Stopping: "transition",
  Saving: "transition",
  Pausing: "transition",
  Resuming: "transition",
  Reset: "transition",
  FastSaved: "saved",
  FastSaving: "transition",
  RunningCritical: "running",
  OffCritical: "off",
  SavedCritical: "saved",
  PausedCritical: "paused",
};

const VAGRANT_STATE: Record<string, MachineState> = {
  running: "running",
  poweroff: "off",
  stopped: "off",
  aborted: "off",
  shutoff: "off",
  saved: "saved",
  suspended: "saved",
  paused: "paused",
  not_created: "not_created",
};

export interface StatusSources {
  vms: Record<string, HyperVVm>;
  vmsLoaded: boolean;
  vagrantStates: Record<string, VagrantMachineStatus[]>;
}

export function machineStatus(env: Environment, m: Machine, src: StatusSources): MachineStatus {
  if (!m.vmId) return { state: "not_created" };

  if ((m.provider ?? env.config.provider) === "hyperv") {
    const vm = src.vms[m.vmId.toLowerCase()];
    if (!vm) return { state: src.vmsLoaded ? "missing" : "unknown" };
    return { state: HYPERV_STATE[vm.state] ?? "unknown", detail: vm.state, vm };
  }

  const vs = src.vagrantStates[env.id]?.find((s) => s.machine === m.name);
  if (!vs) return { state: "unknown" };
  return { state: VAGRANT_STATE[vs.state] ?? "unknown", detail: vs.state };
}

/** Status of an environment: its first machine (multi-machine aware enough for v1). */
export function envStatus(env: Environment, src: StatusSources): MachineStatus {
  const statuses = env.machines.map((m) => machineStatus(env, m, src));
  return (
    statuses.find((s) => s.state === "running") ??
    statuses.find((s) => s.state === "transition") ??
    statuses[0] ?? { state: "unknown" }
  );
}

export const STATE_LABEL: Record<MachineState, string> = {
  running: "Running",
  off: "Stopped",
  saved: "Suspended",
  paused: "Paused",
  transition: "Changing",
  not_created: "Not created",
  missing: "VM missing",
  unknown: "Unknown",
};

export type Tone = "success" | "neutral" | "caution" | "critical" | "accent" | "ghost";

export const STATE_TONE: Record<MachineState, Tone> = {
  running: "success",
  off: "neutral",
  saved: "caution",
  paused: "caution",
  transition: "accent",
  not_created: "ghost",
  missing: "critical",
  unknown: "ghost",
};

export function vmDisplayName(env: Environment): string {
  return env.config.vmName ?? env.config.hostname ?? env.name;
}
