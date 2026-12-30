export interface NewMachineSpec {
  name: string;
  hostname: string;
  box: string;
  provider: "hyperv" | "virtualbox";
  cpus: number;
  memoryMb: number;
  switchName: string;
  syncedFolder: boolean;
  linkedClone: boolean;
  provision: string;
}

/** Double-quoted Ruby string literal (no accidental `#{}` interpolation). */
function rb(s: string): string {
  return JSON.stringify(s).replace(/#\{/g, "\\#{");
}

export function generateVagrantfile(s: NewMachineSpec): string {
  const L: string[] = [];
  L.push(`Vagrant.configure("2") do |config|`);
  L.push(`  config.vm.box = ${rb(s.box || "generic/ubuntu2204")}`);
  if (s.hostname) L.push(`  config.vm.hostname = ${rb(s.hostname)}`);
  if (s.provider === "hyperv" && s.switchName) {
    L.push(`  config.vm.network "public_network", bridge: ${rb(s.switchName)}`);
  }
  if (!s.syncedFolder) L.push(`  config.vm.synced_folder ".", "/vagrant", disabled: true`);
  L.push("");

  if (s.provider === "hyperv") {
    L.push(`  config.vm.provider "hyperv" do |h|`);
    L.push(`    h.vmname = ${rb(s.name)}`);
    L.push(`    h.cpus = ${s.cpus}`);
    L.push(`    h.memory = ${s.memoryMb}`);
    L.push(`    h.maxmemory = nil`);
    if (s.linkedClone) L.push(`    h.linked_clone = true`);
    L.push(`  end`);
  } else {
    L.push(`  config.vm.provider "virtualbox" do |vb|`);
    L.push(`    vb.name = ${rb(s.name)}`);
    L.push(`    vb.cpus = ${s.cpus}`);
    L.push(`    vb.memory = ${s.memoryMb}`);
    if (s.linkedClone) L.push(`    vb.linked_clone = true`);
    L.push(`  end`);
  }

  const script = s.provision.replace(/\s+$/, "");
  if (script) {
    L.push("");
    L.push(`  config.vm.provision "shell", inline: <<~'SHELL'`);
    for (const line of script.split(/\r?\n/)) L.push(line ? `    ${line}` : "");
    L.push(`  SHELL`);
  }
  L.push(`end`);
  return L.join("\n") + "\n";
}

export function toHostname(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}
