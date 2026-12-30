import type { Environment } from "./types";
import type { MachineStatus } from "./machine";
import { canConsole, openConsole, openFolder, openSsh, openVsCodeLocal, openVsCodeRemote } from "./launch";

/** Launchers shared by the overview cards and the machine page. */
export function useMachineLaunchers(env: Environment, status: MachineStatus) {
  return {
    ssh: () => openSsh(env),
    console: () => openConsole(env),
    explorer: () => openFolder(env),
    vscode: () => openVsCodeLocal(env),
    vscodeRemote: () => openVsCodeRemote(env),
    canConsole: canConsole(env),
    running: status.state === "running",
  };
}
