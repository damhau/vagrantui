import clsx from "clsx";
import { useState, type ReactNode } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Add20Regular,
  ArrowClockwise20Regular,
  ArrowSync20Regular,
  Broom20Regular,
  Camera20Regular,
  Desktop20Regular,
  DeveloperBoard20Regular,
  Dismiss20Regular,
  FolderOpen20Regular,
  MoreHorizontal20Regular,
  MultiselectLtr20Regular,
  Play20Filled,
  Play20Regular,
  Pulse20Regular,
  Ram20Regular,
  Stop20Filled,
  Stop20Regular,
  WindowConsole20Regular,
} from "@fluentui/react-icons";
import { Page } from "../components/Page";
import { Button, Card, Checkbox, EmptyState, IconButton, InfoBar, Menu, SectionTitle, Sparkline, StatusBadge } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { isHyperV } from "../lib/launch";
import { primaryAction, type ActionId } from "../lib/actions";
import { formatBytes, primaryIp } from "../lib/format";
import { envStatus, STATE_LABEL, STATE_TONE } from "../lib/machine";
import { lastMeaningfulLine } from "../lib/output";
import type { Environment } from "../lib/types";
import { useMachineLaunchers } from "../lib/useMachineActions";
import { useCleanupCount, useFilteredEnvs } from "../hooks";
import { useApp, useRoots, useRunningJob, useStatusSources } from "../store";

export function OverviewPage() {
  const envs = useFilteredEnvs();
  const allEnvs = useApp((s) => s.envs);
  const scanned = useApp((s) => s.scanned);
  const roots = useRoots();
  const hypervError = useApp((s) => s.hypervError);
  const rescan = useApp((s) => s.rescan);
  const poll = useApp((s) => s.pollHyperV);
  const navigate = useApp((s) => s.navigate);
  const updateSettings = useApp((s) => s.updateSettings);
  const activeJobs = useApp((s) => Object.values(s.jobs).filter((j) => j.status === "running").length);
  const busyEnvs = useApp((s) => s.jobOrder.filter((id) => s.jobs[id]?.status === "running").map((id) => s.jobs[id].envId).join("|"));
  const runAction = useApp((s) => s.runAction);
  const toast = useApp((s) => s.toast);
  const cleanup = useCleanupCount();
  const src = useStatusSources();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const toggle = (id: string, v: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (v) next.add(id);
      else next.delete(id);
      return next;
    });

  const statuses = allEnvs.map((e) => envStatus(e, src));
  const idle = (e: Environment) => !busyEnvs.split("|").includes(e.id);
  const withState = allEnvs.map((env, i) => ({ env, st: statuses[i] }));
  const startable = (st: (typeof statuses)[number]) => ["off", "saved", "paused", "not_created"].includes(st.state);

  /** Runs the matching action on every selected (or every) machine it applies to. */
  const bulk = (what: "start" | "stop" | "restart" | "snapshot", only?: Set<string>) => {
    const targets = withState.filter(({ env }) => (!only || only.has(env.id)) && idle(env));
    let n = 0;
    for (const { env, st } of targets) {
      let a: ActionId | null = null;
      if (what === "start" && startable(st)) a = primaryAction(st.state);
      if (what === "stop" && st.state === "running") a = "halt";
      if (what === "restart" && st.state === "running") a = "reload";
      if (a) {
        void runAction(env, a);
        n++;
      }
      if (what === "snapshot" && isHyperV(env) && env.machines[0]?.vmId && st.vm) {
        n++;
        const name = `Snapshot ${new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
        void api
          .snapshotCreate(env.machines[0].vmId, name)
          .then(() => toast({ tone: "success", title: `${env.name}: snapshot taken` }))
          .catch((e) => toast({ tone: "critical", title: `${env.name}: snapshot failed`, body: errorMessage(e) }));
      }
    }
    if (!n) toast({ tone: "info", title: "Nothing to do", body: "None of these machines is in a state for that action." });
    if (only) setSelected(new Set());
  };
  const running = statuses.filter((s) => s.state === "running");
  const memory = running.reduce((sum, s) => sum + (s.vm?.memory ?? 0), 0);
  const vcpus = running.reduce((sum, s) => sum + (s.vm?.processors ?? 0), 0);
  const cpuAvg = running.length ? Math.round(running.reduce((sum, s) => sum + (s.vm?.cpu ?? 0), 0) / running.length) : 0;

  const pickRoot = async () => {
    const dir = await openDialog({ directory: true, title: "Choose the folder that holds your Vagrant machines" });
    if (typeof dir === "string") await updateSettings({ roots: [...roots, dir] });
  };

  const subtitle =
    roots.length === 0
      ? "Choose a folder to get started"
      : `${allEnvs.length} machine${allEnvs.length === 1 ? "" : "s"} in ${roots.length === 1 ? roots[0] : `${roots.length} folders`}`;

  return (
    <Page
      title="Overview"
      subtitle={subtitle}
      actions={
        roots.length > 0 && (
          <>
            <Button icon={<ArrowSync20Regular />} onClick={() => void Promise.all([rescan(), poll()])}>
              Refresh
            </Button>
            <Menu
              items={[
                { label: "Start all stopped machines", icon: <Play20Regular />, disabled: !withState.some(({ env, st }) => idle(env) && (st.state === "off" || st.state === "saved" || st.state === "paused")), onClick: () => bulk("start", new Set(withState.filter(({ st }) => st.state !== "not_created").map(({ env }) => env.id))) },
                { label: "Stop all running machines", icon: <Stop20Regular />, disabled: running.length === 0, onClick: () => bulk("stop") },
                { label: "Select all machines", icon: <MultiselectLtr20Regular />, separatorBefore: true, onClick: () => setSelected(new Set(envs.map((e) => e.id))) },
              ]}
              trigger={(open) => <IconButton label="More" variant="standard" icon={<MoreHorizontal20Regular />} onClick={open} />}
            />
            <Button variant="accent" icon={<Add20Regular />} onClick={() => navigate({ kind: "new" })}>
              New machine
            </Button>
          </>
        )
      }
    >
      {hypervError && (
        <div className="mb-4">
          <InfoBar tone="caution" title="Hyper-V status unavailable">
            {hypervError}
          </InfoBar>
        </div>
      )}
      {cleanup > 0 && (
        <div className="mb-4">
          <InfoBar
            tone="caution"
            title={`${cleanup} leftover${cleanup === 1 ? "" : "s"} found.`}
            actions={
              <Button size="sm" icon={<Broom20Regular />} onClick={() => navigate({ kind: "cleanup" })}>
                Review
              </Button>
            }
          >
            Hyper-V VMs Vagrant created but no machine uses any more, or machines whose VM was deleted.
          </InfoBar>
        </div>
      )}

      {roots.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FolderOpen20Regular />}
            title="Where do your Vagrant machines live?"
            actions={
              <Button variant="accent" icon={<FolderOpen20Regular />} onClick={() => void pickRoot()}>
                Choose folder
              </Button>
            }
          >
            Pick the folder that contains one sub-folder per machine, each with its own Vagrantfile.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatTile icon={<Desktop20Regular />} label="Running" value={`${running.length}`} suffix={`of ${allEnvs.length}`} />
            <StatTile icon={<Pulse20Regular />} label="Average CPU" value={`${cpuAvg}%`} suffix={running.length ? `across ${running.length} running` : "idle"} />
            <StatTile icon={<Ram20Regular />} label="Memory in use" value={formatBytes(memory)} suffix={`${vcpus} vCPU assigned`} />
            <StatTile
              icon={<DeveloperBoard20Regular />}
              label="Active tasks"
              value={`${activeJobs}`}
              suffix={activeJobs ? "running now" : "all quiet"}
              highlight={activeJobs > 0}
            />
          </div>

          <SectionTitle
            trailing={
              selected.size > 0 && (
                <div className="animate-pop flex items-center gap-1">
                  <span className="mr-2 text-[13px] text-fg2">{selected.size} selected</span>
                  <Button size="sm" variant="subtle" icon={<Play20Regular />} onClick={() => bulk("start", selected)}>
                    Start
                  </Button>
                  <Button size="sm" variant="subtle" icon={<Stop20Regular />} onClick={() => bulk("stop", selected)}>
                    Stop
                  </Button>
                  <Button size="sm" variant="subtle" icon={<ArrowClockwise20Regular />} onClick={() => bulk("restart", selected)}>
                    Restart
                  </Button>
                  <Button size="sm" variant="subtle" icon={<Camera20Regular />} onClick={() => bulk("snapshot", selected)}>
                    Snapshot
                  </Button>
                  <Button size="sm" variant="subtle" onClick={() => setSelected(new Set(envs.map((e) => e.id)))}>
                    All
                  </Button>
                  <IconButton label="Clear selection" size="sm" icon={<Dismiss20Regular />} onClick={() => setSelected(new Set())} />
                </div>
              )
            }
          >
            Machines
          </SectionTitle>
          {scanned && envs.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Desktop20Regular />}
                title={allEnvs.length ? "No machine matches your search" : "No machines yet"}
                actions={
                  !allEnvs.length && (
                    <Button variant="accent" icon={<Add20Regular />} onClick={() => navigate({ kind: "new" })}>
                      New machine
                    </Button>
                  )
                }
              >
                {allEnvs.length ? "Try another name, box or path." : "No sub-folder with a Vagrantfile was found."}
              </EmptyState>
            </Card>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3">
              {envs.map((env) => (
                <MachineCard
                  key={env.id}
                  env={env}
                  selected={selected.has(env.id)}
                  selecting={selected.size > 0}
                  onSelect={(v) => toggle(env.id, v)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </Page>
  );
}

function StatTile({
  icon,
  label,
  value,
  suffix,
  highlight,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  suffix?: string;
  highlight?: boolean;
}) {
  return (
    <Card className="flex items-center gap-4 p-4">
      <div
        className={clsx(
          "flex size-10 shrink-0 items-center justify-center rounded-lg [&>svg]:size-5",
          highlight ? "bg-accent text-on-accent" : "bg-accent-soft text-accent-text",
        )}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[12px] leading-4 text-fg2">{label}</div>
        <div className="truncate font-display text-[20px] leading-7 font-semibold whitespace-nowrap tabular-nums">{value}</div>
        {suffix && <div className="truncate text-[12px] leading-4 text-fg3">{suffix}</div>}
      </div>
    </Card>
  );
}

function MachineCard({
  env,
  selected,
  selecting,
  onSelect,
}: {
  env: Environment;
  selected: boolean;
  selecting: boolean;
  onSelect: (v: boolean) => void;
}) {
  const navigate = useApp((s) => s.navigate);
  const runAction = useApp((s) => s.runAction);
  const src = useStatusSources();
  const status = envStatus(env, src);
  const job = useRunningJob(env.id);
  const vm = status.vm;
  const history = useApp((s) => (vm ? s.cpuHistory[vm.id.toLowerCase()] : undefined));
  const launch = useMachineLaunchers(env, status);
  const running = status.state === "running";
  const primary = primaryAction(status.state);
  const ip = primaryIp(vm?.ips);

  const busy = !!job || status.state === "transition";
  const badgeLabel = job ? `${job.progress}…` : status.state === "transition" ? `${status.detail}…` : STATE_LABEL[status.state];

  return (
    <Card
      interactive
      className={clsx("group flex flex-col p-4", selected && "!border-accent !bg-accent-soft")}
      onClick={() => (selecting ? onSelect(!selected) : navigate({ kind: "env", id: env.id }))}
    >
      <div className="flex items-start gap-3">
        <div className="relative size-10 shrink-0">
          <div
            className={clsx(
              "flex size-10 items-center justify-center rounded-lg transition-[colors,opacity] [&>svg]:size-5",
              running ? "bg-accent text-on-accent" : "border border-card-stroke bg-card-secondary text-fg2",
              selecting ? "opacity-0" : "group-hover:opacity-0",
            )}
          >
            <Desktop20Regular />
          </div>
          <div
            className={clsx("absolute inset-0 flex items-center justify-center transition-opacity", selecting ? "opacity-100" : "opacity-0 group-hover:opacity-100")}
            title="Select"
          >
            <Checkbox checked={selected} onChange={onSelect} />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] leading-5 font-semibold">{env.name}</div>
          <div className="truncate text-[12px] leading-4 text-fg2">{env.config.boxName ?? "No box set"}</div>
        </div>
        <StatusBadge tone={busy ? "accent" : STATE_TONE[status.state]} label={badgeLabel} busy={busy} />
      </div>

      <div className="mt-4 grid grid-cols-3 gap-3">
        <Metric label="CPU" value={running && vm ? `${vm.cpu}%` : "—"} />
        <Metric
          label="Memory"
          value={running && vm ? formatBytes(vm.memory) : env.config.memoryMb ? `${Math.round(env.config.memoryMb / 1024)} GB` : "—"}
          dim={!running}
        />
        <Metric label="IP address" value={running && ip ? ip : "—"} />
      </div>

      <div className="mt-3 -mx-1">
        {running && history ? (
          <Sparkline values={history} height={34} />
        ) : (
          <div className="flex h-[34px] items-end px-1">
            <div className="h-px w-full border-t border-dashed border-divider" />
          </div>
        )}
      </div>

      <div className="mt-3 flex h-8 items-center gap-1 border-t border-divider pt-3" onClick={(e) => e.stopPropagation()}>
        {job ? (
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg2">
            {lastMeaningfulLine(job.log) || `${job.label}…`}
          </span>
        ) : (
          <>
            {primary && (
              <Button
                size="sm"
                variant={running ? "standard" : "accent"}
                icon={running ? <Stop20Filled /> : <Play20Filled />}
                disabled={busy}
                onClick={() => void runAction(env, primary)}
              >
                {running ? "Stop" : status.state === "not_created" ? "Create" : status.state === "saved" || status.state === "paused" ? "Resume" : "Start"}
              </Button>
            )}
            <div className="flex-1" />
            {running && (
              <IconButton label="SSH in terminal" size="sm" icon={<WindowConsole20Regular />} onClick={() => void launch.ssh()} />
            )}
            <IconButton label="Open folder" size="sm" icon={<FolderOpen20Regular />} onClick={() => void launch.explorer()} />
          </>
        )}
      </div>
    </Card>
  );
}

function Metric({ label, value, dim }: { label: string; value: string; dim?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] leading-4 text-fg3">{label}</div>
      <div className={clsx("truncate text-[13px] leading-5 font-semibold tabular-nums", dim ? "text-fg2" : "text-fg")}>{value}</div>
    </div>
  );
}
