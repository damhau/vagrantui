import type * as Monaco from "monaco-editor";

/** [name, snippet value, documentation] */
type Key = [string, string, string];

const VM: Key[] = [
  ["box", 'box = "${1:generic/ubuntu2204}"', "Base box the machine is built from."],
  ["box_version", 'box_version = "${1:>= 0}"', "Version constraint for the box (default: latest)."],
  ["box_check_update", "box_check_update = ${1:false}", "Check for box updates on every `vagrant up`."],
  ["box_url", 'box_url = "${1}"', "URL to download the box from when it is not in a catalog."],
  ["hostname", 'hostname = "${1:name}"', "Hostname set inside the guest."],
  ["network", 'network "${1|public_network,private_network,forwarded_port|}"${2:, bridge: "Default Switch"}', "Adds a network adapter. On Hyper-V only `public_network` (with `bridge:` = switch name) is supported."],
  ["synced_folder", 'synced_folder "${1:.}", "${2:/vagrant}"${3:, disabled: true}', "Shares a host folder with the guest. On Hyper-V this uses SMB (asks for your Windows credentials) or rsync (`type: \"rsync\"`)."],
  ["provider", 'provider "${1|hyperv,virtualbox,vmware_desktop,docker|}" do |${2:h}|\n\t$0\nend', "Provider-specific settings."],
  ["provision", 'provision "shell", inline: <<~SHELL\n\t$0\nSHELL', "Runs a provisioner on first `up` and on `vagrant provision`."],
  ["define", 'define "${1:web}" do |${2:web}|\n\t$0\nend', "Declares one machine of a multi-machine environment."],
  ["boot_timeout", "boot_timeout = ${1:600}", "Seconds to wait for the machine to boot (default 300)."],
  ["graceful_halt_timeout", "graceful_halt_timeout = ${1:60}", "Seconds to wait for a graceful `halt` before forcing it."],
  ["communicator", 'communicator = "${1|ssh,winrm|}"', "How Vagrant talks to the guest."],
  ["guest", "guest = :${1|linux,windows|}", "Guest OS type, when Vagrant can't detect it."],
  ["post_up_message", 'post_up_message = "${1}"', "Message shown after `vagrant up`."],
  ["disk", 'disk :disk, size: "${1:50GB}", primary: true', "Resizes the primary disk or adds disks (experimental feature `disks`)."],
  ["cloud_init", 'cloud_init content_type: "text/cloud-config", path: "${1:cloud-init.yaml}"', "Passes cloud-init user data to the guest."],
];

const SSH: Key[] = [
  ["username", 'username = "${1:vagrant}"', "User for SSH (default `vagrant`)."],
  ["password", 'password = "${1}"', "Password authentication (prefer keys)."],
  ["private_key_path", 'private_key_path = "${1:~/.ssh/id_ed25519}"', "Private key(s) used to connect."],
  ["insert_key", "insert_key = ${1:false}", "Replace the insecure key with a generated one on first boot (default true)."],
  ["forward_agent", "forward_agent = ${1:true}", "Forward your SSH agent into the guest."],
  ["forward_x11", "forward_x11 = ${1:true}", "Enable X11 forwarding."],
  ["keep_alive", "keep_alive = ${1:true}", "Send keep-alive packets every 5 seconds."],
  ["shell", 'shell = "${1:bash -l}"', "Shell used for provisioning commands."],
  ["port", "port = ${1:22}", "SSH port in the guest."],
];

const CONFIG: Key[] = [
  ["vm", "vm.", "Machine settings (box, network, provider, provisioners…)."],
  ["ssh", "ssh.", "SSH connection settings."],
  ["winrm", "winrm.", "WinRM settings for Windows guests."],
  ["vagrant", "vagrant.", "Vagrant settings, e.g. `vagrant.plugins`."],
  ["trigger", 'trigger.${1|after,before|} :${2:up} do |t|\n\tt.${3:run} = { inline: "${4}" }\nend', "Runs a command on the host or guest around an action."],
];

const HYPERV: Key[] = [
  ["vmname", 'vmname = "${1:name}"', "Name of the VM in Hyper-V Manager."],
  ["cpus", "cpus = ${1:2}", "Number of virtual processors."],
  ["memory", "memory = ${1:4096}", "Startup memory in MB."],
  ["maxmemory", "maxmemory = ${1:8192}", "Maximum memory in MB; enables dynamic memory. `nil` keeps memory static."],
  ["linked_clone", "linked_clone = ${1:true}", "Create the disk as a differencing disk of the box (faster, smaller)."],
  ["enable_virtualization_extensions", "enable_virtualization_extensions = ${1:true}", "Nested virtualization (Docker, KVM, Hyper-V inside the guest)."],
  ["auto_start_action", 'auto_start_action = "${1|Nothing,StartIfRunning,Start|}"', "What Hyper-V does when Windows starts (default Nothing)."],
  ["auto_stop_action", 'auto_stop_action = "${1|ShutDown,Save,TurnOff|}"', "What Hyper-V does when Windows shuts down (default ShutDown)."],
  ["enable_checkpoints", "enable_checkpoints = ${1:true}", "Allow checkpoints (snapshots); default true (Standard checkpoints)."],
  ["enable_automatic_checkpoints", "enable_automatic_checkpoints = ${1:false}", "Hyper-V takes a checkpoint on every start (default false)."],
  ["enable_enhanced_session_mode", "enable_enhanced_session_mode = ${1:true}", "Enhanced session (clipboard, resolution) in VMConnect."],
  ["ip_address_timeout", "ip_address_timeout = ${1:240}", "Seconds to wait for the guest to report an IP (default 120)."],
  ["mac", 'mac = "${1:00155D000000}"', "Fixed MAC address of the network adapter."],
  ["vlan_id", "vlan_id = ${1:10}", "VLAN of the network adapter."],
  ["vm_integration_services", 'vm_integration_services = {\n\tguest_service_interface: true,\n\ttime_synchronization: true,\n}', "Turns Hyper-V integration services on or off."],
];

const VIRTUALBOX: Key[] = [
  ["name", 'name = "${1:name}"', "Name of the VM in VirtualBox."],
  ["cpus", "cpus = ${1:2}", "Number of virtual CPUs."],
  ["memory", "memory = ${1:4096}", "Memory in MB."],
  ["gui", "gui = ${1:true}", "Show the VM window when it starts."],
  ["linked_clone", "linked_clone = ${1:true}", "Create the VM as a linked clone of the box."],
  ["customize", 'customize ["modifyvm", :id, "${1:--nested-hw-virt}", "${2:on}"]', "Runs a VBoxManage command on the VM."],
];

const SNIPPETS: Key[] = [
  ["hyperv provider block", 'config.vm.provider "hyperv" do |h|\n\th.vmname = "${1:name}"\n\th.cpus = ${2:2}\n\th.memory = ${3:4096}\n\th.maxmemory = nil\nend', "Hyper-V settings block."],
  ["shell provisioner", 'config.vm.provision "shell", inline: <<~\'SHELL\'\n\t${1:apt-get update}\nSHELL', "Inline shell script run as root."],
  ["shell provisioner (as vagrant)", 'config.vm.provision "shell", privileged: false, inline: <<~\'SHELL\'\n\t$1\nSHELL', "Inline script run as the vagrant user."],
  ["file provisioner", 'config.vm.provision "file", source: "${1:files/}", destination: "${2:/tmp/}"', "Copies files into the guest."],
  ["ansible_local provisioner", 'config.vm.provision "ansible_local" do |ansible|\n\tansible.playbook = "${1:playbook.yml}"\nend', "Runs Ansible inside the guest."],
  ["public network (Hyper-V switch)", 'config.vm.network "public_network", bridge: "${1:Default Switch}"', "Connects the machine to a Hyper-V switch."],
  ["disable synced folder", 'config.vm.synced_folder ".", "/vagrant", disabled: true', "Turns off the default /vagrant share."],
  ["rsync synced folder", 'config.vm.synced_folder "${1:.}", "${2:/vagrant}", type: "rsync", rsync__exclude: [".git/"]', "One-way sync without SMB credentials."],
  ["machine (multi-machine)", 'config.vm.define "${1:web}" do |${2:web}|\n\t${2:web}.vm.hostname = "${1:web}"\nend', "Adds a machine to a multi-machine environment."],
  ["trigger after up", 'config.trigger.after :up do |t|\n\tt.name = "${1:After up}"\n\tt.run = { inline: "${2:echo ready}" }\nend', "Runs a host command after `vagrant up`."],
];

const ALL_DOCS = new Map<string, string>();
for (const [list, prefix] of [
  [VM, "config.vm."],
  [SSH, "config.ssh."],
  [HYPERV, "Hyper-V: "],
  [VIRTUALBOX, "VirtualBox: "],
] as const)
  for (const [n, , d] of list) if (!ALL_DOCS.has(n)) ALL_DOCS.set(n, `**${prefix}${n}**\n\n${d}`);

const isVagrantfile = (model: Monaco.editor.ITextModel) => /(^|[\\/])vagrantfile$/i.test(model.uri.path);

/** Provider block variables (`config.vm.provider "hyperv" do |h|`) above the cursor. */
function providerVars(text: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const m of text.matchAll(/\.vm\.provider\s+[:"']?(\w+)["']?[^\n]*?\bdo\s*\|\s*(\w+)\s*\|/g)) vars.set(m[2], m[1]);
  return vars;
}

function configVar(text: string): string {
  return /Vagrant\.configure\s*\(?\s*["']2["']\s*\)?\s*do\s*\|\s*(\w+)\s*\|/.exec(text)?.[1] ?? "config";
}

let registered = false;

export function registerVagrantfileSupport(monaco: typeof Monaco) {
  if (registered) return;
  registered = true;
  const Kind = monaco.languages.CompletionItemKind;
  const Rule = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  monaco.languages.registerCompletionItemProvider("ruby", {
    triggerCharacters: ["."],
    provideCompletionItems(model, position) {
      if (!isVagrantfile(model)) return { suggestions: [] };
      const line = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const before = model.getValueInRange(new monaco.Range(1, 1, position.lineNumber, position.column));
      const cfg = configVar(before);
      const make = (list: Key[], kind: Monaco.languages.CompletionItemKind) =>
        list.map(([label, insertText, doc]) => ({
          label,
          kind,
          insertText,
          insertTextRules: Rule,
          documentation: { value: doc },
          range,
        }));

      let m: RegExpExecArray | null;
      if ((m = /(\w+)\.vm\.(\w*)$/.exec(line))) return { suggestions: make(VM, Kind.Property) };
      if ((m = /(\w+)\.ssh\.(\w*)$/.exec(line))) return { suggestions: make(SSH, Kind.Property) };
      if ((m = /(\w+)\.(\w*)$/.exec(line))) {
        if (m[1] === cfg) return { suggestions: make(CONFIG, Kind.Module) };
        const provider = providerVars(before).get(m[1]);
        if (provider === "hyperv") return { suggestions: make(HYPERV, Kind.Property) };
        if (provider === "virtualbox") return { suggestions: make(VIRTUALBOX, Kind.Property) };
        // A machine variable from `config.vm.define ... do |web|`.
        if (new RegExp(`define\\s+[^\\n]*\\|\\s*${m[1]}\\s*\\|`).test(before)) return { suggestions: make(CONFIG, Kind.Module) };
        return { suggestions: [] };
      }
      if (/^\s*\w*$/.test(line)) {
        return {
          suggestions: SNIPPETS.map(([label, insertText, doc]) => ({
            label,
            kind: Kind.Snippet,
            insertText: insertText.replace(/^config\./, `${cfg}.`),
            insertTextRules: Rule,
            documentation: { value: doc },
            detail: "Vagrant snippet",
            range,
            sortText: `~${label}`,
          })),
        };
      }
      return { suggestions: [] };
    },
  });

  monaco.languages.registerHoverProvider("ruby", {
    provideHover(model, position) {
      if (!isVagrantfile(model)) return null;
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const line = model.getLineContent(position.lineNumber);
      if (line[word.startColumn - 2] !== ".") return null;
      const doc = ALL_DOCS.get(word.word);
      if (!doc) return null;
      return {
        range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
        contents: [{ value: doc }],
      };
    },
  });
}
