import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Box20Regular,
  Copy20Regular,
  DesktopFlow20Regular,
  DeveloperBoard20Regular,
  DocumentEdit20Regular,
  FolderLink20Regular,
  History20Regular,
  Power20Regular,
  Ram20Regular,
  Router20Regular,
  Server20Regular,
  Tag20Regular,
  Window20Regular,
} from "@fluentui/react-icons";
import { DiffView } from "../components/DiffView";
import { Button, Card, Dialog, EmptyState, InfoBar, ProgressRing, SectionTitle, Select, SettingsGroup, SettingsRow, TextField, Toggle } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { isFileDirty } from "../lib/editorState";
import { formatMb } from "../lib/format";
import type { MachineStatus } from "../lib/machine";
import type { BoxInfo, Environment, VmSwitch } from "../lib/types";
import { refreshVmDetails, useVmDetails } from "../lib/useVmDetails";
import { analyze, fieldSupported, readAll, writeField, type FieldKey, type FieldValue, type RubyValue } from "../lib/vagrantEdit";
import { useApp } from "../store";

const MEMORY = [512, 1024, 2048, 3072, 4096, 6144, 8192, 12288, 16384, 24576, 32768, 49152, 65536];
const LIVE_KEYS: FieldKey[] = ["autoStart", "autoStop", "checkpoints"];
const RESTART_KEYS: FieldKey[] = ["cpus", "memory", "maxMemory", "nested", "vmName", "bridge", "hostname", "syncedFolder"];

const DEFAULTS: Partial<Record<FieldKey, RubyValue>> = {
  autoStart: "Nothing",
  autoStop: "ShutDown",
  checkpoints: true,
  syncedFolder: true,
  nested: false,
  linkedClone: false,
  gui: false,
  maxMemory: null,
};

export default function ConfigurePanel({ env, status }: { env: Environment; status: MachineStatus }) {
  const toast = useApp((s) => s.toast);
  const rescan = useApp((s) => s.rescan);
  const runAction = useApp((s) => s.runAction);
  const lastFs = useApp((s) => s.lastFsChange);
  const provider = env.machines[0]?.provider ?? env.config.provider ?? "hyperv";
  const hyperv = provider === "hyperv";

  const [disk, setDisk] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restartHint, setRestartHint] = useState(false);
  const [changedOnDisk, setChangedOnDisk] = useState(false);
  const [boxes, setBoxes] = useState<BoxInfo[]>([]);
  const [switches, setSwitches] = useState<VmSwitch[]>([]);
  const filesDirty = isFileDirty(env.vagrantfile);
  const { details } = useVmDetails(hyperv && status.vm ? env.machines[0]?.vmId : null, 0);

  const load = async () => {
    try {
      const text = await api.readTextFile(env.vagrantfile);
      setDisk(text);
      setDraft(text);
      setLoadError(null);
      setChangedOnDisk(false);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  };

  useEffect(() => {
    void load();
    void api.listBoxes().then(setBoxes).catch(() => {});
    if (hyperv) void api.hypervSwitches().then(setSwitches).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.vagrantfile]);

  // Edited elsewhere: reload silently unless there are pending changes here.
  useEffect(() => {
    if (!lastFs || !lastFs.paths.some((p) => p.toLowerCase() === env.vagrantfile.toLowerCase())) return;
    void api.readTextFile(env.vagrantfile).then((text) => {
      if (text === disk) return;
      if (draft === disk) {
        setDisk(text);
        setDraft(text);
      } else setChangedOnDisk(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastFs]);

  const doc = useMemo(() => (draft ? analyze(draft) : null), [draft]);
  const fields = useMemo(() => (draft ? readAll(draft, provider) : {}), [draft, provider]);
  const diskFields = useMemo(() => (disk ? readAll(disk, provider) : {}), [disk, provider]);
  const dirty = draft !== null && disk !== null && draft !== disk;
  const readOnly = !doc || doc.multiMachine || filesDirty;

  const get = (k: FieldKey): FieldValue | undefined => fields[k];
  const val = (k: FieldKey): RubyValue | undefined => (fields[k] ? fields[k]!.value : DEFAULTS[k]);
  const set = (k: FieldKey, v: RubyValue) => draft !== null && setDraft(writeField(draft, k, v, provider));
  const expr = (k: FieldKey) => fields[k] && !fields[k]!.literal;

  const save = async () => {
    if (draft === null || disk === null) return;
    setSaving(true);
    try {
      await api.writeTextFile(env.vagrantfile, draft);
      const changed = (keys: FieldKey[]) => keys.filter((k) => JSON.stringify(diskFields[k]?.value) !== JSON.stringify(fields[k]?.value));
      const live = hyperv ? changed(LIVE_KEYS) : [];
      const vmId = env.machines[0]?.vmId;
      let liveNote = "";
      if (live.length && vmId && status.vm) {
        // One call per setting: Hyper-V refuses some changes on a running VM
        // (e.g. the shutdown action), and that shouldn't block the others.
        const applied: string[] = [];
        const later: string[] = [];
        for (const k of live) {
          const label = k === "autoStart" ? "start action" : k === "autoStop" ? "shutdown action" : "snapshots";
          try {
            await api.hypervSetVm(vmId, {
              startAction: k === "autoStart" ? String(val("autoStart")) : null,
              stopAction: k === "autoStop" ? String(val("autoStop")) : null,
              checkpoints: k === "checkpoints" ? !!val("checkpoints") : null,
            });
            applied.push(label);
          } catch {
            later.push(label);
          }
        }
        if (applied.length) liveNote += ` Applied now: ${applied.join(", ")}.`;
        if (later.length) liveNote += ` Hyper-V can't change the ${later.join(", ")} while the machine runs; Vagrant applies it on next start.`;
        void refreshVmDetails(vmId);
      }
      setDisk(draft);
      setReview(false);
      toast({ tone: "success", title: "Vagrantfile saved", body: liveNote.trim() || undefined });
      if (status.state === "running" && changed(RESTART_KEYS).length) setRestartHint(true);
      void rescan();
    } catch (e) {
      toast({ tone: "critical", title: "Could not save the Vagrantfile", body: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <Wrap>
        <Card>
          <EmptyState icon={<DocumentEdit20Regular />} title="Can't read the Vagrantfile">
            {loadError}
          </EmptyState>
        </Card>
      </Wrap>
    );
  }
  if (draft === null) {
    return (
      <div className="flex h-full items-center justify-center">
        <ProgressRing size={28} />
      </div>
    );
  }

  const goFiles = () => useApp.getState().setEnvTab(env.id, "files");
  const boxNames = [...new Set([...boxes.filter((b) => b.provider === provider).map((b) => b.name), String(val("box") ?? "")])].filter(Boolean);
  const memory = typeof val("memory") === "number" ? (val("memory") as number) : null;
  const maxMemory = typeof val("maxMemory") === "number" ? (val("maxMemory") as number) : null;
  const memOptions = (cur: number | null) => [...new Set([...MEMORY, ...(cur ? [cur] : [])])].sort((a, b) => a - b);
  const cpuMax = Math.max(2, navigator.hardwareConcurrency || 16);
  const cpus = typeof val("cpus") === "number" ? (val("cpus") as number) : null;
  const bridge = String(val("bridge") ?? "");

  /** "Hyper-V currently: …" when the live VM differs from what Vagrant will apply. */
  const liveHint = (key: "autoStart" | "autoStop" | "checkpoints", fallback: string) => {
    if (!details) return fallback;
    const labels: Record<string, string> = {
      Nothing: "do nothing",
      StartIfRunning: "start if it was running",
      Start: "always start",
      ShutDown: "shut down the guest",
      Save: "save its state",
      TurnOff: "turn it off",
    };
    const liveVal =
      key === "autoStart" ? details.automaticStartAction : key === "autoStop" ? details.automaticStopAction : details.checkpointType !== "Disabled";
    const want = val(key);
    if (liveVal === want || (key === "checkpoints" && !!liveVal === !!want)) return fallback;
    const shown = typeof liveVal === "boolean" ? (liveVal ? "on" : "off") : labels[liveVal] ?? liveVal;
    return `Hyper-V currently: ${shown}. Vagrant applies the setting below on next start.`;
  };

  const row = (key: FieldKey, icon: ReactNode, title: string, description: ReactNode, control: ReactNode) =>
    fieldSupported(key, provider) && (
      <SettingsRow icon={icon} title={title} description={expr(key) ? `Set by an expression: ${get(key)!.raw}` : description}>
        {expr(key) ? (
          <Button size="sm" variant="subtle" onClick={goFiles}>
            Edit in Files
          </Button>
        ) : (
          control
        )}
      </SettingsRow>
    );

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="animate-page px-10 pb-10">
          {doc?.multiMachine && (
            <div className="mb-4">
              <InfoBar title="This Vagrantfile defines several machines." actions={<Button size="sm" onClick={goFiles}>Open in Files</Button>}>
                Edit it directly; the form only handles single-machine files.
              </InfoBar>
            </div>
          )}
          {!doc && (
            <div className="mb-4">
              <InfoBar tone="caution" title="Unusual Vagrantfile layout." actions={<Button size="sm" onClick={goFiles}>Open in Files</Button>}>
                The form couldn't find a Vagrant.configure("2") block.
              </InfoBar>
            </div>
          )}
          {filesDirty && (
            <div className="mb-4">
              <InfoBar tone="caution" title="Unsaved edits in the Files tab." actions={<Button size="sm" onClick={goFiles}>Go to Files</Button>}>
                Save or revert them first.
              </InfoBar>
            </div>
          )}
          {changedOnDisk && (
            <div className="mb-4">
              <InfoBar tone="caution" title="The Vagrantfile changed on disk." actions={<Button size="sm" onClick={() => void load()}>Reload</Button>}>
                Reloading discards your changes here.
              </InfoBar>
            </div>
          )}
          {restartHint && (
            <div className="mb-4">
              <InfoBar
                title="Saved."
                onClose={() => setRestartHint(false)}
                actions={
                  <Button size="sm" variant="accent" onClick={() => { setRestartHint(false); void runAction(env, "reload", { focusOutput: true }); }}>
                    Restart now
                  </Button>
                }
              >
                Restart the machine to apply processors, memory and network changes.
              </InfoBar>
            </div>
          )}

          <fieldset disabled={readOnly} className="contents">
            <SectionTitle>Machine</SectionTitle>
            <SettingsGroup>
              {row(
                "box",
                <Box20Regular />,
                "Box",
                "Base image; changing it only affects newly created machines",
                <>
                  <TextField value={String(val("box") ?? "")} onChange={(e) => set("box", e.target.value)} list="cfg-boxes" spellCheck={false} className="w-64" />
                  <datalist id="cfg-boxes">
                    {boxNames.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </>,
              )}
              {row(
                "boxVersion",
                <Tag20Regular />,
                "Box version",
                "Leave empty for the latest",
                <TextField value={String(val("boxVersion") ?? "")} onChange={(e) => set("boxVersion", e.target.value || null)} placeholder="Latest" spellCheck={false} className="w-64" />,
              )}
              {row(
                "hostname",
                <Tag20Regular />,
                "Hostname",
                "Name inside the guest",
                <TextField value={String(val("hostname") ?? "")} onChange={(e) => set("hostname", e.target.value || null)} placeholder="Box default" spellCheck={false} className="w-64" />,
              )}
              {row(
                "vmName",
                <Server20Regular />,
                hyperv ? "Hyper-V VM name" : "VM name",
                "Name shown in the hypervisor",
                <TextField value={String(val("vmName") ?? "")} onChange={(e) => set("vmName", e.target.value || null)} placeholder="Automatic" spellCheck={false} className="w-64" />,
              )}
              {row(
                "bridge",
                <Router20Regular />,
                "Network switch",
                hyperv ? "Public network bridged to this Hyper-V switch" : "Host adapter for the public network",
                hyperv ? (
                  <Select value={bridge} onChange={(e) => set("bridge", e.target.value)} className="w-64">
                    <option value="">Ask when starting</option>
                    {switches.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name} ({s.kind})
                      </option>
                    ))}
                    {bridge && !switches.some((s) => s.name === bridge) && <option value={bridge}>{bridge}</option>}
                  </Select>
                ) : (
                  <TextField value={bridge} onChange={(e) => set("bridge", e.target.value)} placeholder="Ask when starting" className="w-64" />
                ),
              )}
              {row(
                "syncedFolder",
                <FolderLink20Regular />,
                "Synced folder",
                hyperv ? "Share this folder at /vagrant (SMB, asks for your Windows password)" : "Share this folder at /vagrant",
                <Toggle checked={!!val("syncedFolder")} onChange={(v) => set("syncedFolder", v)} label={val("syncedFolder") ? "On" : "Off"} />,
              )}
            </SettingsGroup>

            <SectionTitle>Resources</SectionTitle>
            <SettingsGroup>
              {row(
                "cpus",
                <DeveloperBoard20Regular />,
                "Processors",
                cpus ? `${cpus} virtual processor${cpus === 1 ? "" : "s"}` : "Provider default",
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={1}
                    max={cpuMax}
                    value={cpus ?? 1}
                    onChange={(e) => set("cpus", Number(e.target.value))}
                    className="w-48 accent-[var(--accent)]"
                  />
                  <span className="w-6 text-right text-fg tabular-nums">{cpus ?? "—"}</span>
                </div>,
              )}
              {row(
                "memory",
                <Ram20Regular />,
                hyperv && maxMemory ? "Startup memory" : "Memory",
                memory ? `${memory} MB` : "Provider default",
                <Select value={memory ?? ""} onChange={(e) => set("memory", e.target.value ? Number(e.target.value) : null)} className="w-64">
                  {!memory && <option value="">Provider default</option>}
                  {memOptions(memory).map((m) => (
                    <option key={m} value={m}>
                      {formatMb(m)}
                    </option>
                  ))}
                </Select>,
              )}
              {hyperv &&
                row(
                  "maxMemory",
                  <Ram20Regular />,
                  "Dynamic memory",
                  maxMemory ? "Hyper-V adds memory on demand, up to the maximum" : "Off: the VM always gets its startup memory",
                  <div className="flex items-center gap-3">
                    {maxMemory && (
                      <Select value={maxMemory} onChange={(e) => set("maxMemory", Number(e.target.value))} className="w-40">
                        {memOptions(maxMemory)
                          .filter((m) => !memory || m >= memory)
                          .map((m) => (
                            <option key={m} value={m}>
                              Up to {formatMb(m)}
                            </option>
                          ))}
                      </Select>
                    )}
                    <Toggle
                      checked={!!maxMemory}
                      onChange={(v) => set("maxMemory", v ? Math.max((memory ?? 2048) * 2, 4096) : null)}
                      label={maxMemory ? "On" : "Off"}
                    />
                  </div>,
                )}
              {row(
                "nested",
                <DesktopFlow20Regular />,
                "Nested virtualization",
                "Run Docker, KVM or Hyper-V inside the machine",
                <Toggle checked={!!val("nested")} onChange={(v) => set("nested", v)} label={val("nested") ? "On" : "Off"} />,
              )}
              {row(
                "linkedClone",
                <Copy20Regular />,
                "Linked clone",
                "Faster creation, shares the box's disk (used when the machine is created)",
                <Toggle checked={!!val("linkedClone")} onChange={(v) => set("linkedClone", v)} label={val("linkedClone") ? "On" : "Off"} />,
              )}
              {row(
                "gui",
                <Window20Regular />,
                "Show VM window",
                "Open the VirtualBox window when the machine starts",
                <Toggle checked={!!val("gui")} onChange={(v) => set("gui", v)} label={val("gui") ? "On" : "Off"} />,
              )}
            </SettingsGroup>

            {hyperv && (
              <>
                <SectionTitle>When Windows starts and shuts down</SectionTitle>
                <SettingsGroup>
                  {row(
                    "autoStart",
                    <Power20Regular />,
                    "When Windows starts",
                    liveHint("autoStart", "Hyper-V can bring the machine back automatically"),
                    <Select value={String(val("autoStart"))} onChange={(e) => set("autoStart", e.target.value)} className="w-64">
                      <option value="Nothing">Do nothing</option>
                      <option value="StartIfRunning">Start it if it was running</option>
                      <option value="Start">Always start it</option>
                    </Select>,
                  )}
                  {row(
                    "autoStop",
                    <Power20Regular />,
                    "When Windows shuts down",
                    liveHint("autoStop", "What Hyper-V does with the running machine"),
                    <Select value={String(val("autoStop"))} onChange={(e) => set("autoStop", e.target.value)} className="w-64">
                      <option value="ShutDown">Shut down the guest</option>
                      <option value="Save">Save its state</option>
                      <option value="TurnOff">Turn it off</option>
                    </Select>,
                  )}
                  {row(
                    "checkpoints",
                    <History20Regular />,
                    "Snapshots",
                    liveHint("checkpoints", "Allow saving and restoring the machine's state"),
                    <Toggle checked={!!val("checkpoints")} onChange={(v) => set("checkpoints", v)} label={val("checkpoints") ? "On" : "Off"} />,
                  )}
                </SettingsGroup>
              </>
            )}
          </fieldset>
        </div>
      </div>

      {dirty && (
        <div className="animate-page flex shrink-0 items-center gap-3 border-t border-divider bg-card px-10 py-3">
          <span className="size-2 rounded-full bg-accent" />
          <span className="flex-1 text-[14px]">You have unsaved changes to the Vagrantfile.</span>
          <Button onClick={() => setDraft(disk)}>Discard</Button>
          <Button variant="accent" onClick={() => setReview(true)}>
            Review and save
          </Button>
        </div>
      )}

      <Dialog
        open={review}
        width={780}
        title="Save these changes?"
        busy={saving}
        onClose={() => setReview(false)}
        primary={{ label: "Save", onClick: () => void save() }}
      >
        {disk !== null && <DiffView before={disk} after={draft} />}
        <p className="mt-3 text-[13px] text-fg2">
          {status.state === "running"
            ? "Processor, memory and network changes apply the next time the machine starts."
            : "Changes apply the next time the machine starts."}
        </p>
      </Dialog>
    </div>
  );
}

function Wrap({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="animate-page px-10 pt-5 pb-12">{children}</div>
    </div>
  );
}
