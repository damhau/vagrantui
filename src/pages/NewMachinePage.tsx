import { useEffect, useMemo, useState } from "react";
import {
  Box20Regular,
  DeveloperBoard20Regular,
  Folder20Regular,
  FolderLink20Regular,
  Play20Filled,
  Ram20Regular,
  Router20Regular,
  Server20Regular,
  Tag20Regular,
  Copy20Regular,
  Wrench20Regular,
  Add20Regular,
  Search20Regular,
} from "@fluentui/react-icons";
import { Page } from "../components/Page";
import { CatalogDialog } from "../components/CatalogDialog";
import { Button, Card, IconButton, SectionTitle, Select, SettingsGroup, SettingsRow, TextArea, TextField, Toggle } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import type { BoxInfo, VmSwitch } from "../lib/types";
import { generateVagrantfile, toHostname, type NewMachineSpec } from "../lib/vagrantfile";
import { useApp, useRoots } from "../store";

const MEMORY_OPTIONS = [1024, 2048, 4096, 8192, 12288, 16384, 24576, 32768];
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function NewMachinePage() {
  const roots = useRoots();
  const envs = useApp((s) => s.envs);
  const rescan = useApp((s) => s.rescan);
  const navigate = useApp((s) => s.navigate);
  const runAction = useApp((s) => s.runAction);
  const toast = useApp((s) => s.toast);

  const [boxes, setBoxes] = useState<BoxInfo[]>([]);
  const [switches, setSwitches] = useState<VmSwitch[]>([]);
  const [root, setRoot] = useState(roots[0] ?? "");
  const [hostnameTouched, setHostnameTouched] = useState(false);
  const [creating, setCreating] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  // Arriving from the box catalog with a box already chosen.
  const [initial] = useState(() => {
    const v = useApp.getState().view;
    return v.kind === "new" ? v : null;
  });
  const [spec, setSpec] = useState<NewMachineSpec>({
    name: "",
    hostname: "",
    box: initial?.box ?? "generic/ubuntu2204",
    provider: initial?.provider ?? "hyperv",
    cpus: 2,
    memoryMb: 4096,
    switchName: "Default Switch",
    syncedFolder: false,
    linkedClone: false,
    provision: "",
  });

  useEffect(() => {
    void api.listBoxes().then(setBoxes).catch(() => {});
    void api
      .hypervSwitches()
      .then((s) => {
        setSwitches(s);
        if (s.length && !s.some((x) => x.name === "Default Switch")) setSpec((p) => ({ ...p, switchName: s[0].name }));
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!root && roots[0]) setRoot(roots[0]);
  }, [roots, root]);

  const set = <K extends keyof NewMachineSpec>(key: K, value: NewMachineSpec[K]) =>
    setSpec((p) => ({ ...p, [key]: value }));

  const setName = (name: string) =>
    setSpec((p) => ({ ...p, name, hostname: hostnameTouched ? p.hostname : toHostname(name) }));

  const boxNames = useMemo(() => {
    const names = new Set(boxes.filter((b) => b.provider === spec.provider).map((b) => b.name));
    ["generic/ubuntu2204", "generic/debian12", "generic/alma9", "generic/rocky9"].forEach((n) => names.add(n));
    return [...names];
  }, [boxes, spec.provider]);
  const installed = boxes.some((b) => b.name === spec.box && b.provider === spec.provider);

  const nameTaken = envs.some((e) => e.root === root && e.name.toLowerCase() === spec.name.toLowerCase());
  const nameError = !spec.name
    ? null
    : !NAME_RE.test(spec.name)
      ? "Use letters, digits, '-', '_' or '.'"
      : nameTaken
        ? "A machine with this name already exists"
        : null;
  const canCreate = !!spec.name && !nameError && !!root && !!spec.box && !creating;

  const vagrantfile = generateVagrantfile({ ...spec, name: spec.name || "my-machine" });

  const create = async (start: boolean) => {
    setCreating(true);
    try {
      const path = await api.createEnvironment(root, spec.name, vagrantfile);
      await rescan();
      const env = useApp.getState().envs.find((e) => e.id === path.toLowerCase());
      if (env) {
        navigate({ kind: "env", id: env.id });
        if (start) void runAction(env, "up", { focusOutput: true });
      }
      toast({ tone: "success", title: `${spec.name} created`, body: path });
    } catch (e) {
      toast({ tone: "critical", title: "Could not create the machine", body: errorMessage(e) });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Page title="New machine" subtitle="Creates a folder with a Vagrantfile you can edit at any time.">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="min-w-0">
          <SettingsGroup>
            <SettingsRow icon={<Tag20Regular />} title="Name" description={nameError ?? "Folder and VM name"}>
              <TextField
                value={spec.name}
                onChange={(e) => setName(e.target.value)}
                placeholder="my-machine"
                spellCheck={false}
                autoFocus
                className="w-60"
              />
            </SettingsRow>
            {roots.length > 1 && (
              <SettingsRow icon={<Folder20Regular />} title="Location">
                <Select value={root} onChange={(e) => setRoot(e.target.value)} className="w-60">
                  {roots.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              </SettingsRow>
            )}
            <SettingsRow
              icon={<Box20Regular />}
              title="Box"
              description={installed ? "Installed locally" : "Downloaded on first start"}
            >
              <TextField
                value={spec.box}
                onChange={(e) => set("box", e.target.value)}
                list="box-suggestions"
                spellCheck={false}
                className="w-[200px]"
              />
              <datalist id="box-suggestions">
                {boxNames.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
              <IconButton label="Browse the public catalog" variant="standard" icon={<Search20Regular />} onClick={() => setBrowsing(true)} />
            </SettingsRow>
            <CatalogDialog
              open={browsing}
              onClose={() => setBrowsing(false)}
              mode="pick"
              provider={spec.provider}
              lockProvider
              isInstalled={(tag, provider) => boxes.some((b) => b.name === tag && b.provider === provider)}
              onPick={(tag) => {
                set("box", tag);
                setBrowsing(false);
              }}
            />
            <SettingsRow icon={<Server20Regular />} title="Provider">
              <Select value={spec.provider} onChange={(e) => set("provider", e.target.value as NewMachineSpec["provider"])} className="w-60">
                <option value="hyperv">Hyper-V</option>
                <option value="virtualbox">VirtualBox</option>
              </Select>
            </SettingsRow>
            <SettingsRow icon={<Tag20Regular />} title="Hostname" description="Name inside the guest">
              <TextField
                value={spec.hostname}
                onChange={(e) => {
                  setHostnameTouched(true);
                  set("hostname", toHostname(e.target.value));
                }}
                placeholder="my-machine"
                spellCheck={false}
                className="w-60"
              />
            </SettingsRow>
          </SettingsGroup>

          <SectionTitle>Resources</SectionTitle>
          <SettingsGroup>
            <SettingsRow icon={<DeveloperBoard20Regular />} title="Processors" description={`${spec.cpus} virtual CPU${spec.cpus > 1 ? "s" : ""}`}>
              <input
                type="range"
                min={1}
                max={Math.max(2, navigator.hardwareConcurrency || 16)}
                value={spec.cpus}
                onChange={(e) => set("cpus", Number(e.target.value))}
                className="w-60 accent-[var(--accent)]"
              />
            </SettingsRow>
            <SettingsRow icon={<Ram20Regular />} title="Memory">
              <Select value={spec.memoryMb} onChange={(e) => set("memoryMb", Number(e.target.value))} className="w-60">
                {MEMORY_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m / 1024} GB
                  </option>
                ))}
              </Select>
            </SettingsRow>
            {spec.provider === "hyperv" && (
              <SettingsRow icon={<Router20Regular />} title="Network switch" description="Bridged public network">
                <Select value={spec.switchName} onChange={(e) => set("switchName", e.target.value)} className="w-60">
                  <option value="">Ask when starting</option>
                  {switches.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.kind})
                    </option>
                  ))}
                  {!switches.some((s) => s.name === spec.switchName) && spec.switchName && (
                    <option value={spec.switchName}>{spec.switchName}</option>
                  )}
                </Select>
              </SettingsRow>
            )}
            <SettingsRow icon={<FolderLink20Regular />} title="Synced folder" description="Share this folder at /vagrant (SMB on Hyper-V)">
              <Toggle checked={spec.syncedFolder} onChange={(v) => set("syncedFolder", v)} label={spec.syncedFolder ? "On" : "Off"} />
            </SettingsRow>
            <SettingsRow icon={<Copy20Regular />} title="Linked clone" description="Faster creation, shares the box's base disk">
              <Toggle checked={spec.linkedClone} onChange={(v) => set("linkedClone", v)} label={spec.linkedClone ? "On" : "Off"} />
            </SettingsRow>
          </SettingsGroup>

          <SectionTitle>Provisioning</SectionTitle>
          <Card className="p-4">
            <div className="mb-2 flex items-center gap-3 text-[14px]">
              <Wrench20Regular className="text-fg" />
              Shell script <span className="text-[12px] text-fg2">runs as root on first start and on Provision</span>
            </div>
            <TextArea
              rows={6}
              value={spec.provision}
              onChange={(e) => set("provision", e.target.value)}
              placeholder={"apt-get update\napt-get install -y git curl"}
              spellCheck={false}
            />
          </Card>

          <div className="mt-6 flex gap-2">
            <Button variant="accent" icon={<Play20Filled />} disabled={!canCreate} onClick={() => void create(true)}>
              Create and start
            </Button>
            <Button icon={<Add20Regular />} disabled={!canCreate} onClick={() => void create(false)}>
              Create
            </Button>
          </div>
        </div>

        <div className="min-w-0">
          <div className="sticky top-0">
            <div className="mb-2 flex h-7 items-center text-[14px] font-semibold">Vagrantfile preview</div>
            <Card className="overflow-hidden">
              <pre className="selectable max-h-[640px] overflow-auto bg-log p-4 font-mono text-[12.5px] leading-[19px] text-fg">
                {vagrantfile}
              </pre>
            </Card>
          </div>
        </div>
      </div>
    </Page>
  );
}
