import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  BoxInfo,
  BoxUpdate,
  CatalogBox,
  Environment,
  FileEntry,
  HyperVVm,
  JobEvent,
  JobRecord,
  PathInfo,
  PtyEvent,
  Settings,
  SshTarget,
  TrayMachine,
  VagrantMachineStatus,
  VmDetails,
  VmSwitch,
} from "./types";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),

  scanEnvironments: (roots: string[]) => invoke<Environment[]>("scan_environments", { roots }),
  listBoxes: () => invoke<BoxInfo[]>("list_boxes"),
  boxOutdated: () => invoke<BoxUpdate[]>("box_outdated"),
  catalogSearch: (query: string, provider: string | null, sort: "downloads" | "updated", page: number) =>
    invoke<CatalogBox[]>("catalog_search", { query, provider, sort, page }),

  hypervVms: () => invoke<HyperVVm[]>("hyperv_vms"),
  hypervSwitches: () => invoke<VmSwitch[]>("hyperv_switches"),
  systemAccent: () => invoke<string[]>("system_accent"),
  hypervVmDetails: (vmId: string) => invoke<VmDetails>("hyperv_vm_details", { vmId }),
  snapshotCreate: (vmId: string, name: string) => invoke<void>("hyperv_snapshot_create", { vmId, name }),
  snapshotRestore: (snapshotId: string) => invoke<void>("hyperv_snapshot_restore", { snapshotId }),
  snapshotDelete: (snapshotId: string, includeChildren: boolean) =>
    invoke<void>("hyperv_snapshot_delete", { snapshotId, includeChildren }),
  snapshotRename: (snapshotId: string, name: string) => invoke<void>("hyperv_snapshot_rename", { snapshotId, name }),
  hypervSetVm: (
    vmId: string,
    opts: { startAction?: string | null; stopAction?: string | null; checkpoints?: boolean | null },
  ) =>
    invoke<void>("hyperv_set_vm", {
      vmId,
      startAction: opts.startAction ?? null,
      stopAction: opts.stopAction ?? null,
      checkpoints: opts.checkpoints ?? null,
    }),
  hypervRemoveVm: (vmId: string, deleteDisks: boolean) => invoke<string[]>("hyperv_remove_vm", { vmId, deleteDisks }),

  /** `cwd` empty = a global command (runs from ~/.vagrant.d). */
  runVagrant: (jobId: string, cwd: string, args: string[], onEvent: (e: JobEvent) => void) => {
    const channel = new Channel<JobEvent>();
    channel.onmessage = onEvent;
    return invoke<number>("run_vagrant", { jobId, cwd, args, onEvent: channel });
  },
  cancelJob: (jobId: string) => invoke<void>("cancel_job", { jobId }),
  writeJobStdin: (jobId: string, text: string) => invoke<void>("write_job_stdin", { jobId, text }),
  vagrantStatus: (cwd: string) => invoke<VagrantMachineStatus[]>("vagrant_status", { cwd }),
  vagrantVersion: () => invoke<string>("vagrant_version"),

  historySave: (record: JobRecord, log: string) => invoke<void>("history_save", { record, log }),
  historyList: () => invoke<JobRecord[]>("history_list"),
  historyLog: (id: string) => invoke<string>("history_log", { id }),
  historyDelete: (ids: string[]) => invoke<void>("history_delete", { ids }),

  listFiles: (dir: string) => invoke<FileEntry[]>("list_files", { dir }),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  writeTextFile: (path: string, content: string) => invoke<void>("write_text_file", { path, content }),
  createEnvironment: (root: string, name: string, vagrantfile: string) =>
    invoke<string>("create_environment", { root, name, vagrantfile }),

  prepareSsh: (cwd: string, alias: string, machine?: string) =>
    invoke<SshTarget>("prepare_ssh", { cwd, alias, machine: machine ?? null }),
  openVscodeRemote: (alias: string, user: string) => invoke<void>("open_vscode_remote", { alias, user }),

  ptyOpen: (
    id: string,
    cwd: string,
    program: "ssh" | "vagrant" | "powershell" | "cmd",
    args: string[],
    cols: number,
    rows: number,
    onEvent: (e: PtyEvent) => void,
  ) => {
    const channel = new Channel<PtyEvent>();
    channel.onmessage = onEvent;
    return invoke<void>("pty_open", { id, cwd, program, args, cols, rows, onEvent: channel });
  },
  ptyWrite: (id: string, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: string, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  ptyClose: (id: string) => invoke<void>("pty_close", { id }),

  watchRoots: (roots: string[]) => invoke<void>("watch_roots", { roots }),
  updateTray: (machines: TrayMachine[]) => invoke<void>("update_tray", { machines }),
  pathInfo: (paths: string[]) => invoke<PathInfo[]>("path_info", { paths }),

  openSsh: (cwd: string, title: string, terminal: string, machine?: string) =>
    invoke<void>("open_ssh", { cwd, title, terminal, machine: machine ?? null }),
  openExplorer: (path: string) => invoke<void>("open_explorer", { path }),
  openVscode: (path: string) => invoke<void>("open_vscode", { path }),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  openVmConsole: (vmName: string) => invoke<void>("open_vm_console", { vmName }),
};

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return JSON.stringify(e);
}
