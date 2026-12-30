import clsx from "clsx";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowClockwise20Regular,
  Box20Regular,
  Camera20Regular,
  HardDrive20Regular,
  ChevronRight20Regular,
  Code20Regular,
  CodeBlock20Regular,
  Copy16Regular,
  Delete20Regular,
  Desktop20Regular,
  DeveloperBoard20Regular,
  Dismiss20Regular,
  DocumentCheckmark20Regular,
  DocumentEdit20Regular,
  Folder20Regular,
  FolderOpen20Regular,
  Globe20Regular,
  MoreHorizontal20Regular,
  Pause20Regular,
  Play20Filled,
  Play20Regular,
  Ram20Regular,
  Router20Regular,
  Server20Regular,
  Stop20Filled,
  Tag20Regular,
  Timer20Regular,
  WindowConsole20Regular,
  Wrench20Regular,
} from "@fluentui/react-icons";
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  InfoBar,
  Menu,
  ProgressBar,
  ProgressRing,
  SectionTitle,
  SettingsGroup,
  SettingsRow,
  Sparkline,
  StatusBadge,
  type MenuItem,
} from "../components/ui";
import { ACTIONS, availableActions, primaryAction, primaryLabel, type ActionId } from "../lib/actions";
import { formatBytes, formatDuration, formatMb, formatTime, formatUptime, primaryIp, providerLabel } from "../lib/format";
import { envStatus, STATE_LABEL, STATE_TONE, type MachineStatus } from "../lib/machine";
import { lastMeaningfulLine } from "../lib/output";
import type { Environment } from "../lib/types";
import { api } from "../lib/api";
import { isHyperV } from "../lib/launch";
import { useMachineLaunchers } from "../lib/useMachineActions";
import { useVmDetails } from "../lib/useVmDetails";
import { useApp, useRunningJob, useStatusSources, type EnvTab } from "../store";
import { JobBadge, OutputPanel } from "./OutputPanel";

const FilesPanel = lazy(() => import("./FilesPanel"));
const ConfigurePanel = lazy(() => import("./ConfigurePanel"));
const SnapshotsPanel = lazy(() => import("./SnapshotsPanel"));
const TerminalPanel = lazy(() => import("./TerminalPanel"));

const ACTION_ICON: Partial<Record<ActionId, ReactNode>> = {
  up: <Play20Regular />,
  upProvision: <Play20Regular />,
  halt: <Stop20Filled />,
  reload: <ArrowClockwise20Regular />,
  reloadProvision: <ArrowClockwise20Regular />,
  provision: <Wrench20Regular />,
  suspend: <Pause20Regular />,
  resume: <Play20Regular />,
  validate: <DocumentCheckmark20Regular />,
  destroy: <Delete20Regular />,
};

export function EnvironmentPage({ env }: { env: Environment }) {
  const tab = useApp((s) => s.envTab[env.id] ?? "overview");
  const setTab = useApp((s) => s.setEnvTab);
  const navigate = useApp((s) => s.navigate);
  const src = useStatusSources();
  const status = envStatus(env, src);
  const job = useRunningJob(env.id);
  const launch = useMachineLaunchers(env, status);
  const jobCount = useApp((s) => s.jobOrder.filter((id) => s.jobs[id]?.envId === env.id).length);

  const busy = !!job || status.state === "transition";
  const badge = job ? `${job.progress}…` : status.state === "transition" ? `${status.detail}…` : STATE_LABEL[status.state];

  return (
    <div className="flex h-full flex-col">
      <div className="animate-page shrink-0 px-10 pt-7">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <h1 className="flex min-w-0 items-center gap-1.5 font-display text-[28px] leading-9 font-semibold tracking-[-0.01em]">
              <button
                className="shrink-0 rounded-[4px] text-fg2 transition-colors hover:text-fg"
                onClick={() => navigate({ kind: "overview" })}
              >
                Machines
              </button>
              <ChevronRight20Regular className="shrink-0 text-fg2" />
              <span className="truncate">{env.name}</span>
            </h1>
            <div className="mt-2 flex min-w-0 items-center gap-3 text-[12px] text-fg2">
              <StatusBadge tone={busy ? "accent" : STATE_TONE[status.state]} label={badge} busy={busy} />
              <span className="shrink-0">{providerLabel(env.machines[0]?.provider ?? env.config.provider)}</span>
              <span className="text-fg3">·</span>
              <button
                className="selectable min-w-0 truncate rounded-[4px] hover:text-fg hover:underline"
                onClick={() => void launch.explorer()}
                title="Open in File Explorer"
              >
                {env.path}
              </button>
            </div>
          </div>
          <ActionBar env={env} status={status} />
        </div>

        <Tabs
          value={tab}
          onChange={(t) => setTab(env.id, t)}
          tabs={[
            { id: "overview", label: "Overview" },
            { id: "configure", label: "Configure" },
            ...(isHyperV(env) ? [{ id: "snapshots" as const, label: "Snapshots" }] : []),
            { id: "terminal", label: "Terminal" },
            { id: "files", label: "Files" },
            { id: "output", label: "Output", badge: job ? <ProgressRing size={12} /> : jobCount ? <span className="text-[12px] text-fg3">{jobCount}</span> : null },
          ]}
        />
      </div>

      <div className="min-h-0 flex-1">
        <Suspense fallback={<div className="flex h-full items-center justify-center"><ProgressRing size={28} /></div>}>
          {tab === "overview" && <OverviewTab env={env} status={status} />}
          {tab === "configure" && <ConfigurePanel env={env} status={status} />}
          {tab === "snapshots" && <SnapshotsPanel env={env} status={status} />}
          {tab === "terminal" && <TerminalPanel env={env} status={status} />}
          {tab === "files" && <FilesPanel env={env} status={status} />}
          {tab === "output" && <OutputPanel envId={env.id} />}
        </Suspense>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- Actions */

function ActionBar({ env, status }: { env: Environment; status: MachineStatus }) {
  const runAction = useApp((s) => s.runAction);
  const cancelJob = useApp((s) => s.cancelJob);
  const job = useRunningJob(env.id);
  const launch = useMachineLaunchers(env, status);
  const [confirmDestroy, setConfirmDestroy] = useState(false);

  const run = (a: ActionId) => {
    if (a === "destroy") return setConfirmDestroy(true);
    void runAction(env, a, { focusOutput: a !== "validate" });
  };

  const primary = primaryAction(status.state);
  const running = status.state === "running";
  const busy = status.state === "transition";

  const items: MenuItem[] = availableActions(status.state).map((a, i, all) => ({
    label: ACTIONS[a].label,
    icon: ACTION_ICON[a],
    danger: ACTIONS[a].danger,
    disabled: !!job,
    separatorBefore: a === "destroy" && i > 0 && all.length > 1,
    onClick: () => run(a),
  }));
  items.push(
    { label: "Open in File Explorer", icon: <FolderOpen20Regular />, onClick: () => void launch.explorer(), separatorBefore: true },
    { label: "Open folder in VS Code", icon: <Code20Regular />, onClick: () => void launch.vscode() },
  );
  if (running) items.push({ label: "Open in VS Code over SSH", icon: <CodeBlock20Regular />, onClick: () => void launch.vscodeRemote() });
  if (isHyperV(env) && env.machines[0]?.vmId)
    items.push({ label: "Snapshots", icon: <Camera20Regular />, onClick: () => useApp.getState().setEnvTab(env.id, "snapshots") });

  return (
    <div className="flex shrink-0 items-center gap-2">
      {job ? (
        <Button icon={<Dismiss20Regular />} onClick={() => void cancelJob(job.id)}>
          Stop task
        </Button>
      ) : (
        primary && (
          <Button
            variant={running ? "standard" : "accent"}
            className="min-w-[120px]"
            icon={running ? <Stop20Filled /> : <Play20Filled />}
            disabled={busy}
            onClick={() => run(primary)}
          >
            {primaryLabel(status.state)}
          </Button>
        )
      )}
      {running && !job && (
        <IconButton label="Restart" variant="standard" icon={<ArrowClockwise20Regular />} onClick={() => run("reload")} />
      )}
      <IconButton
        label="SSH in terminal"
        variant="standard"
        icon={<WindowConsole20Regular />}
        disabled={!running}
        onClick={() => void launch.ssh()}
      />
      {running && (
        <IconButton label="Open in VS Code over SSH" variant="standard" icon={<CodeBlock20Regular />} onClick={() => void launch.vscodeRemote()} />
      )}
      {launch.canConsole && (
        <IconButton label="Hyper-V console" variant="standard" icon={<Desktop20Regular />} onClick={() => void launch.console()} />
      )}
      <Menu
        items={items}
        trigger={(open, active) => (
          <IconButton
            label="More actions"
            variant="standard"
            icon={<MoreHorizontal20Regular />}
            className={clsx(active && "bg-control-pressed")}
            onClick={open}
          />
        )}
      />

      <Dialog
        open={confirmDestroy}
        title={`Destroy ${env.name}?`}
        onClose={() => setConfirmDestroy(false)}
        primary={{
          label: "Destroy",
          danger: true,
          onClick: () => {
            setConfirmDestroy(false);
            void runAction(env, "destroy", { focusOutput: true });
          },
        }}
      >
        This deletes the virtual machine and its disks. Your Vagrantfile and the other files in{" "}
        <span className="font-semibold break-all">{env.path}</span> stay on disk, so you can create it again.
      </Dialog>
    </div>
  );
}

/* ------------------------------------------------------------------ Tabs */

function Tabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: EnvTab; label: string; badge?: ReactNode }[];
  value: EnvTab;
  onChange: (t: EnvTab) => void;
}) {
  return (
    <div className="mt-4 -ml-3 flex gap-1" role="tablist">
      {tabs.map((t) => {
        const selected = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(t.id)}
            className={clsx(
              "relative flex h-10 items-center gap-2 rounded-[4px] px-3 text-[14px] outline-none transition-colors",
              "hover:bg-subtle-hover active:bg-subtle-pressed focus-visible:outline-2 focus-visible:outline-fg",
              selected ? "text-fg" : "text-fg2 hover:text-fg",
            )}
          >
            <span className="grid">
              <span className="invisible col-start-1 row-start-1 font-semibold">{t.label}</span>
              <span className={clsx("col-start-1 row-start-1", selected && "font-semibold")}>{t.label}</span>
            </span>
            {t.badge}
            <span
              className={clsx(
                "absolute bottom-0.5 left-1/2 h-[3px] -translate-x-1/2 rounded-full bg-accent transition-all duration-200 ease-fluent",
                selected ? "w-4 opacity-100" : "w-0 opacity-0",
              )}
            />
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------- Overview */

function OverviewTab({ env, status }: { env: Environment; status: MachineStatus }) {
  const runAction = useApp((s) => s.runAction);
  const setTab = useApp((s) => s.setEnvTab);
  const job = useRunningJob(env.id);
  const vm = status.vm;
  const history = useApp((s) => (vm ? s.cpuHistory[vm.id.toLowerCase()] : undefined));
  const memHistory = useApp((s) => (vm ? s.memHistory[vm.id.toLowerCase()] : undefined));
  const running = status.state === "running";
  const cfg = env.config;
  const machine = env.machines[0];
  const recent = useApp(
    useShallow((s) =>
      s.jobOrder
        .map((id) => s.jobs[id])
        .filter((j) => j && j.envId === env.id)
        .slice(-5)
        .reverse(),
    ),
  );

  return (
    <div className="h-full overflow-y-auto [scrollbar-gutter:stable]">
      <div className="animate-page px-10 pt-5 pb-12">
        {job && (
          <div className="mb-4">
            <InfoBar
              title={`${job.progress}…`}
              actions={
                <Button size="sm" onClick={() => setTab(env.id, "output")}>
                  View output
                </Button>
              }
            >
              <span className="font-mono text-[12px] text-fg2">{lastMeaningfulLine(job.log) || job.label}</span>
            </InfoBar>
          </div>
        )}

        {running && vm ? (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <MetricCard icon={<DeveloperBoard20Regular />} label="CPU" value={`${vm.cpu}%`} caption={`${vm.processors} virtual processor${vm.processors === 1 ? "" : "s"}`}>
              <Sparkline values={history ?? []} height={36} className="mt-2" />
            </MetricCard>
            <MetricCard
              icon={<Ram20Regular />}
              label="Memory"
              value={formatBytes(vm.memory)}
              caption={vm.memoryDemand ? `Demand ${formatBytes(vm.memoryDemand)} (${Math.round((vm.memoryDemand / vm.memory) * 100)}%)` : "Assigned"}
            >
              {memHistory && memHistory.some((v) => v > 0) ? (
                <Sparkline values={memHistory} max={Math.max(vm.memory, ...memHistory)} height={36} className="mt-2" />
              ) : (
                <div className="mt-5">
                  <ProgressBar
                    value={vm.memory ? (vm.memoryDemand / vm.memory) * 100 : 0}
                    tone={vm.memoryDemand > vm.memory * 0.9 ? "caution" : "accent"}
                  />
                </div>
              )}
            </MetricCard>
            <MetricCard
              icon={<Timer20Regular />}
              label="Uptime"
              value={formatUptime(vm.uptime)}
              caption={`Since ${formatTime(Date.now() - vm.uptime * 1000)}`}
            />
            <IpCard ips={vm.ips} switchName={vm.switchName} uptime={vm.uptime} />
          </div>
        ) : (
          <Card>
            <EmptyState
              icon={status.state === "not_created" ? <Box20Regular /> : <Desktop20Regular />}
              title={
                status.state === "not_created"
                  ? "This machine hasn't been created yet"
                  : status.state === "saved"
                    ? "This machine is suspended"
                    : status.state === "missing"
                      ? "The virtual machine no longer exists"
                      : status.state === "transition"
                        ? `${status.detail}…`
                        : "This machine is stopped"
              }
              actions={
                !job &&
                primaryAction(status.state) && (
                  <Button
                    variant="accent"
                    icon={<Play20Filled />}
                    onClick={() => void runAction(env, primaryAction(status.state)!, { focusOutput: true })}
                  >
                    {primaryLabel(status.state)}
                  </Button>
                )
              }
            >
              {status.state === "not_created"
                ? `Starting it downloads ${cfg.boxName ?? "the box"} if needed, then creates and provisions the VM.`
                : status.state === "missing"
                  ? "Vagrant still remembers it, but Hyper-V doesn't. Start it to create a new one."
                  : "Live CPU, memory and network details appear here while it runs."}
            </EmptyState>
          </Card>
        )}

        {vm && isHyperV(env) && <StorageSection env={env} vmId={vm.id} />}

        <SectionTitle
          trailing={
            <div className="flex gap-1">
              <Button size="sm" variant="subtle" icon={<Wrench20Regular />} onClick={() => setTab(env.id, "configure")}>
                Configure
              </Button>
              <Button size="sm" variant="subtle" icon={<DocumentEdit20Regular />} onClick={() => setTab(env.id, "files")}>
                Edit Vagrantfile
              </Button>
            </div>
          }
        >
          Configuration
        </SectionTitle>
        <SettingsGroup>
          <SettingsRow icon={<Box20Regular />} title="Box" description="Base image the machine is built from">
            <span className="selectable text-fg">{cfg.boxName ?? "Not set"}</span>
            {(machine?.boxVersion || cfg.boxVersion) && (
              <span className="rounded-[4px] border border-card-stroke bg-card-secondary px-1.5 text-[12px] text-fg2">
                v{machine?.boxVersion ?? cfg.boxVersion}
              </span>
            )}
          </SettingsRow>
          <SettingsRow
            icon={<Server20Regular />}
            title="Provider"
            description={cfg.vmName ? `VM name: ${cfg.vmName}` : "Virtualization backend"}
          >
            {providerLabel(machine?.provider ?? cfg.provider)}
          </SettingsRow>
          <SettingsRow icon={<Tag20Regular />} title="Hostname">
            <span className="selectable">{cfg.hostname ?? "Box default"}</span>
          </SettingsRow>
          <SettingsRow icon={<DeveloperBoard20Regular />} title="Processors">
            {cfg.cpus ? `${cfg.cpus} vCPU` : "Provider default"}
          </SettingsRow>
          <SettingsRow icon={<Ram20Regular />} title="Memory">
            {cfg.memoryMb ? `${formatMb(cfg.memoryMb)} (${cfg.memoryMb} MB)` : "Provider default"}
          </SettingsRow>
          <SettingsRow
            icon={<Router20Regular />}
            title="Network"
            description={cfg.networks.length > 1 ? `${cfg.networks.length} adapters` : undefined}
          >
            <span className="selectable max-w-[420px] truncate">
              {cfg.networks.length
                ? cfg.networks.map((n) => `${n.kind.replace("_", " ")}${n.options ? ` (${n.options})` : ""}`).join(", ")
                : "Default"}
            </span>
          </SettingsRow>
          <SettingsRow
            icon={<Wrench20Regular />}
            title="Provisioning"
            description={cfg.triggers ? `${cfg.triggers} trigger${cfg.triggers > 1 ? "s" : ""}` : undefined}
          >
            {cfg.provisioners.length ? cfg.provisioners.join(", ") : "None"}
          </SettingsRow>
          <SettingsRow icon={<Folder20Regular />} title="Synced folder" description="Project folder shared at /vagrant">
            {cfg.syncedFolderDisabled ? "Disabled" : "Enabled"}
          </SettingsRow>
          {cfg.machines.length > 1 && (
            <SettingsRow icon={<Desktop20Regular />} title="Machines" description="Multi-machine environment">
              {cfg.machines.join(", ")}
            </SettingsRow>
          )}
        </SettingsGroup>

        {recent.length > 0 && (
          <>
            <SectionTitle>Recent tasks</SectionTitle>
            <SettingsGroup>
              {recent.map((j) => (
                <SettingsRow
                  key={j.id}
                  title={<span className="font-mono text-[13px]">{j.label}</span>}
                  description={`${formatTime(j.startedAt)} · ${formatDuration((j.endedAt ?? Date.now()) - j.startedAt)}`}
                  onClick={() => {
                    useApp.getState().selectJob(env.id, j.id);
                    setTab(env.id, "output");
                  }}
                >
                  <JobBadge status={j.status} />
                  <ChevronRight20Regular className="text-fg2" />
                </SettingsRow>
              ))}
            </SettingsGroup>
          </>
        )}
      </div>
    </div>
  );
}

function StorageSection({ env, vmId }: { env: Environment; vmId: string }) {
  const { details } = useVmDetails(vmId, 30000);
  const setTab = useApp((s) => s.setEnvTab);
  if (!details || details.disks.length === 0) return null;
  const snaps = details.snapshots.length;
  return (
    <>
      <SectionTitle
        trailing={
          <Button size="sm" variant="subtle" icon={<Camera20Regular />} onClick={() => setTab(env.id, "snapshots")}>
            {snaps ? `${snaps} snapshot${snaps === 1 ? "" : "s"}` : "Snapshots"}
          </Button>
        }
      >
        Storage
      </SectionTitle>
      <SettingsGroup>
        {details.disks.map((d) => {
          const pct = d.size ? (d.fileSize / d.size) * 100 : 0;
          return (
            <SettingsRow
              key={d.path}
              icon={<HardDrive20Regular />}
              title={<span className="selectable">{d.path.split("\\").pop()}</span>}
              description={`${d.kind} disk${d.chain > 1 ? ` · ${d.chain - 1} snapshot layer${d.chain > 2 ? "s" : ""} included` : ""}`}
            >
              <div className="flex w-56 flex-col gap-1.5">
                <span className="text-right text-[13px] text-fg tabular-nums">
                  {formatBytes(d.fileSize)} <span className="text-fg2">of {formatBytes(d.size)}</span>
                </span>
                <ProgressBar value={pct} tone={pct > 90 ? "caution" : "accent"} />
              </div>
              <IconButton
                label="Show in File Explorer"
                size="sm"
                icon={<FolderOpen20Regular />}
                onClick={() => void api.openExplorer(d.path.replace(/\\[^\\]+$/, "")).catch(() => {})}
              />
            </SettingsRow>
          );
        })}
      </SettingsGroup>
    </>
  );
}

function MetricCard({
  icon,
  label,
  value,
  caption,
  children,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  caption?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card className="flex min-h-[148px] flex-col p-4">
      <div className="flex items-center gap-2 text-[13px] text-fg2 [&>svg]:size-[18px]">
        {icon}
        {label}
      </div>
      <div className="mt-2 truncate font-display text-[28px] leading-9 font-semibold tabular-nums">{value}</div>
      {caption && <div className="truncate text-[12px] text-fg3">{caption}</div>}
      <div className="mt-auto">{children}</div>
    </Card>
  );
}

function IpCard({ ips, switchName, uptime }: { ips: string[]; switchName: string; uptime: number }) {
  const [copied, setCopied] = useState(false);
  const ip = primaryIp(ips);
  return (
    <MetricCard
      icon={<Globe20Regular />}
      label="IP address"
      value={
        ip ? (
          <span className="flex items-center gap-1">
            <span className="selectable truncate text-[22px]">{ip}</span>
            <IconButton
              label={copied ? "Copied" : "Copy"}
              size="sm"
              icon={<Copy16Regular />}
              onClick={() => {
                void navigator.clipboard.writeText(ip);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            />
          </span>
        ) : (
          <span className="text-[20px] text-fg2">{uptime > 120 ? "Not reported" : "Waiting…"}</span>
        )
      }
      caption={
        !ip && uptime > 120
          ? "Hyper-V integration services report no IP"
          : switchName
            ? `Switch: ${switchName}`
            : "No network adapter"
      }
    >
      {ips.length > 1 && (
        <div className="selectable mt-2 truncate font-mono text-[11px] text-fg3">{ips.filter((i) => i !== ip).join("  ")}</div>
      )}
    </MetricCard>
  );
}
