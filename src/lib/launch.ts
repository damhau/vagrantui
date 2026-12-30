import { api, errorMessage } from "./api";
import { primaryIp } from "./format";
import { envStatus, type MachineStatus } from "./machine";
import type { Environment, SshTarget } from "./types";
import { useApp } from "../store";

/** `vagrantui-<name>` host alias used in ~/.ssh/vagrantui_config. */
export function sshAlias(env: Environment): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const multi = env.machines.length > 1 ? `-${slug(env.machines[0].name)}` : "";
  return `vagrantui-${slug(env.name) || "machine"}${multi}`.slice(0, 64);
}

const sshCache = new Map<string, SshTarget>();

function currentStatus(env: Environment): MachineStatus {
  const s = useApp.getState();
  return envStatus(env, { vms: s.vms, vmsLoaded: s.vmsLoaded, vagrantStates: s.vagrantStates });
}

/**
 * Connection details for `ssh <alias>`. Asking Vagrant takes a few seconds,
 * so the answer is reused while the machine keeps the same IP.
 */
export async function ensureSsh(env: Environment, force = false): Promise<SshTarget> {
  const ip = primaryIp(currentStatus(env).vm?.ips);
  const cached = sshCache.get(env.id);
  if (!force && cached && (!ip || cached.host === ip)) return cached;
  const multi = env.machines.length > 1 ? env.machines[0].name : undefined;
  const target = await api.prepareSsh(env.path, sshAlias(env), multi);
  sshCache.set(env.id, target);
  return target;
}

function guard(title: string, p: Promise<unknown>) {
  return p.catch((e) => {
    useApp.getState().toast({ tone: "critical", title, body: errorMessage(e) });
  });
}

/** SSH in the terminal chosen in Settings (the Terminal tab by default). */
export function openSsh(env: Environment) {
  const s = useApp.getState();
  const terminal = s.settings?.terminal ?? "builtin";
  if (terminal === "builtin") {
    s.navigate({ kind: "env", id: env.id });
    s.setEnvTab(env.id, "terminal");
    return Promise.resolve();
  }
  const multi = env.machines.length > 1 ? env.machines[0]?.name : undefined;
  return guard("Could not open SSH", api.openSsh(env.path, `ssh ${env.name}`, terminal, multi));
}

export function openVsCodeRemote(env: Environment) {
  const t = useApp.getState().toast;
  const id = t({ tone: "info", title: `Connecting VS Code to ${env.name}…`, body: "Reading SSH details from Vagrant", duration: 0 });
  return ensureSsh(env)
    .then((target) => api.openVscodeRemote(target.alias, target.user))
    .then(() => useApp.getState().dismissToast(id))
    .catch((e) => {
      useApp.getState().dismissToast(id);
      t({ tone: "critical", title: "Could not open VS Code over SSH", body: errorMessage(e) });
    });
}

export function openFolder(env: Environment) {
  return guard("Could not open the folder", api.openExplorer(env.path));
}

export function openVsCodeLocal(env: Environment) {
  return guard("Could not open VS Code", api.openVscode(env.path));
}

export function openConsole(env: Environment) {
  const vmName = currentStatus(env).vm?.name ?? env.config.vmName ?? env.name;
  return guard("Could not open the VM console", api.openVmConsole(vmName));
}

export function canConsole(env: Environment): boolean {
  return (env.machines[0]?.provider ?? env.config.provider) === "hyperv" && !!env.machines[0]?.vmId;
}

export function isHyperV(env: Environment): boolean {
  return (env.machines[0]?.provider ?? env.config.provider ?? "hyperv") === "hyperv";
}
