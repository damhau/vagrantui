export interface NetworkDef {
  kind: string;
  options: string;
}

export interface VagrantConfig {
  boxName: string | null;
  boxVersion: string | null;
  hostname: string | null;
  provider: string | null;
  vmName: string | null;
  cpus: number | null;
  memoryMb: number | null;
  networks: NetworkDef[];
  provisioners: string[];
  machines: string[];
  triggers: number;
  syncedFolderDisabled: boolean;
}

export interface Machine {
  name: string;
  provider: string | null;
  vmId: string | null;
  boxName: string | null;
  boxVersion: string | null;
}

export interface Environment {
  id: string;
  name: string;
  path: string;
  root: string;
  vagrantfile: string;
  modifiedMs: number;
  config: VagrantConfig;
  machines: Machine[];
}

export interface HyperVVm {
  id: string;
  name: string;
  state: string;
  status: string;
  cpu: number;
  memory: number;
  memoryDemand: number;
  uptime: number;
  ips: string[];
  switchName: string;
  processors: number;
  generation: number;
  /** VM configuration folder (Vagrant: ...\.vagrant\machines\<name>\hyperv). */
  path: string;
}

export interface VmSwitch {
  name: string;
  kind: string;
}

export interface BoxInfo {
  name: string;
  version: string;
  provider: string;
  arch: string | null;
  path: string;
  size: number;
}

export interface FileEntry {
  path: string;
  rel: string;
  name: string;
  size: number;
  isDir: boolean;
  depth: number;
}

export interface VagrantMachineStatus {
  machine: string;
  state: string;
  provider: string;
}

export type ThemeSetting = "system" | "light" | "dark";

export interface Settings {
  roots: string[];
  pollIntervalMs: number;
  theme: ThemeSetting;
  terminal: "builtin" | "wt" | "cmd";
  useSystemAccent: boolean;
  closeToTray: boolean;
  notifications: boolean;
  checkUpdates: boolean;
  trayHintShown: boolean;
}

export type JobEvent =
  | { event: "started"; data: { pid: number } }
  | { event: "output"; data: { stream: "stdout" | "stderr"; text: string } }
  | { event: "exit"; data: { code: number | null } };

export interface BoxUpdate {
  name: string;
  provider: string;
  current: string | null;
  latest: string | null;
  status: "current" | "outdated" | "unknown";
}

export interface VmDisk {
  path: string;
  fileSize: number;
  size: number;
  kind: string;
  chain: number;
}

export interface VmSnapshot {
  id: string;
  name: string;
  created: number;
  parentId: string;
  kind: string;
  state: string;
}

export interface VmDetails {
  checkpointType: string;
  automaticCheckpoints: boolean;
  automaticStartAction: string;
  automaticStopAction: string;
  currentSnapshotId: string;
  dynamicMemory: boolean;
  memoryStartup: number;
  memoryMaximum: number;
  path: string;
  version: string;
  disks: VmDisk[];
  snapshots: VmSnapshot[];
}

export interface JobRecord {
  id: string;
  envId: string;
  envName: string;
  cwd: string;
  action: string;
  label: string;
  progress: string;
  args: string[];
  status: "success" | "failed" | "cancelled";
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
}

export interface SshTarget {
  alias: string;
  user: string;
  host: string;
  port: number;
}

export interface PathInfo {
  path: string;
  exists: boolean;
  hasVagrantfile: boolean;
}

export interface FsChanged {
  envs: string[];
  paths: string[];
  rescan: boolean;
}

export interface TrayMachine {
  id: string;
  name: string;
  label: string;
  running: boolean;
  canStart: boolean;
  busy: boolean;
}

export type PtyEvent = { event: "output"; data: { text: string } } | { event: "exit"; data: { code: number | null } };

export interface CatalogProvider {
  name: string;
  architecture: string | null;
}

export interface CatalogBox {
  tag: string;
  username: string;
  name: string;
  downloads: number;
  updatedAt: string | null;
  description: string;
  version: string | null;
  providers: CatalogProvider[];
}
