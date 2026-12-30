import type { MachineState } from "./machine";

export type ActionId =
  | "up"
  | "upProvision"
  | "halt"
  | "reload"
  | "reloadProvision"
  | "provision"
  | "suspend"
  | "resume"
  | "destroy"
  | "validate";

export interface ActionDef {
  id: ActionId;
  label: string;
  args: string[];
  /** Shown while the action runs, e.g. "Starting". */
  progress: string;
  danger?: boolean;
}

export const ACTIONS: Record<ActionId, ActionDef> = {
  up: { id: "up", label: "Start", args: ["up"], progress: "Starting" },
  upProvision: {
    id: "upProvision",
    label: "Start and provision",
    args: ["up", "--provision"],
    progress: "Starting",
  },
  halt: { id: "halt", label: "Stop", args: ["halt"], progress: "Stopping" },
  reload: { id: "reload", label: "Restart", args: ["reload"], progress: "Restarting" },
  reloadProvision: {
    id: "reloadProvision",
    label: "Restart and provision",
    args: ["reload", "--provision"],
    progress: "Restarting",
  },
  provision: { id: "provision", label: "Provision", args: ["provision"], progress: "Provisioning" },
  suspend: { id: "suspend", label: "Suspend", args: ["suspend"], progress: "Suspending" },
  resume: { id: "resume", label: "Resume", args: ["resume"], progress: "Resuming" },
  destroy: {
    id: "destroy",
    label: "Destroy",
    args: ["destroy", "-f"],
    progress: "Destroying",
    danger: true,
  },
  validate: { id: "validate", label: "Validate Vagrantfile", args: ["validate"], progress: "Validating" },
};

/** The one big button for a machine in a given state. */
export function primaryAction(state: MachineState): ActionId | null {
  switch (state) {
    case "running":
      return "halt";
    case "saved":
    case "paused":
      return "resume";
    case "off":
    case "not_created":
    case "unknown":
      return "up";
    default:
      return null;
  }
}

export function primaryLabel(state: MachineState): string {
  if (state === "not_created") return "Create and start";
  const id = primaryAction(state);
  return id ? ACTIONS[id].label : "Start";
}

export function availableActions(state: MachineState): ActionId[] {
  switch (state) {
    case "running":
      return ["reload", "provision", "reloadProvision", "suspend", "validate", "destroy"];
    case "off":
      return ["upProvision", "validate", "destroy"];
    case "saved":
    case "paused":
      return ["halt", "validate", "destroy"];
    case "not_created":
      return ["validate"];
    case "missing":
      return ["up", "validate", "destroy"];
    default:
      return ["up", "halt", "reload", "provision", "validate", "destroy"];
  }
}
