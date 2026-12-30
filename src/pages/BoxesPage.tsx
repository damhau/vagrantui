import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Search20Regular,
  ArrowDownload20Regular,
  ArrowSync20Regular,
  Box20Regular,
  Broom20Regular,
  Delete20Regular,
  FolderOpen20Regular,
  MoreHorizontal20Regular,
  WindowConsole20Regular,
} from "@fluentui/react-icons";
import { Page } from "../components/Page";
import { CatalogDialog } from "../components/CatalogDialog";
import { Button, Card, Dialog, EmptyState, IconButton, InfoBar, Menu, ProgressRing, SectionTitle, SettingsGroup, SettingsRow, StatusBadge } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { formatBytes, providerLabel } from "../lib/format";
import { lastMeaningfulLine } from "../lib/output";
import type { BoxInfo } from "../lib/types";
import { BOXES_SCOPE, useApp } from "../store";
import { JobBadge, JobLog } from "./OutputPanel";

export function BoxesPage() {
  const envs = useApp((s) => s.envs);
  const runCommand = useApp((s) => s.runCommand);
  const toast = useApp((s) => s.toast);
  const updates = useApp((s) => s.boxUpdates);
  const setUpdates = useApp((s) => s.setBoxUpdates);
  const jobs = useApp(useShallow((s) => s.jobOrder.map((id) => s.jobs[id]).filter((j) => j?.envId === BOXES_SCOPE).slice(-6).reverse()));
  const running = jobs.some((j) => j.status === "running");

  const [boxes, setBoxes] = useState<BoxInfo[] | null>(null);
  const [checking, setChecking] = useState(false);
  const view = useApp((s) => s.view);
  const navigate = useApp((s) => s.navigate);
  const [searching, setSearching] = useState(view.kind === "boxes" && !!view.search);
  const [removing, setRemoving] = useState<BoxInfo | null>(null);
  const [pruning, setPruning] = useState(false);
  const [logJob, setLogJob] = useState<string | null>(null);
  const logJobObj = useApp((s) => (logJob ? s.jobs[logJob] : undefined));

  const load = () =>
    api
      .listBoxes()
      .then((b) => setBoxes(b.sort((x, y) => x.name.localeCompare(y.name) || y.version.localeCompare(x.version, undefined, { numeric: true }))))
      .catch((e) => toast({ tone: "critical", title: "Could not list boxes", body: errorMessage(e) }));
  useEffect(() => void load(), []);
  // Opened from the command palette while already on this page.
  useEffect(() => {
    if (view.kind === "boxes" && view.search) setSearching(true);
  }, [view]);
  // Reload after a box task finishes.
  const lastDone = jobs.find((j) => j.status !== "running")?.id;
  useEffect(() => void load(), [lastDone]);

  const usage = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const e of envs)
      for (const mc of e.machines) {
        if (!mc.vmId || !mc.boxName) continue;
        const k = `${mc.boxName}|${mc.boxVersion ?? ""}|${mc.provider ?? ""}`;
        m.set(k, [...(m.get(k) ?? []), e.name]);
      }
    return m;
  }, [envs]);
  const usedBy = (b: BoxInfo) => usage.get(`${b.name}|${b.version}|${b.provider}`) ?? [];
  const latestOf = (name: string) => boxes?.filter((b) => b.name === name).map((b) => b.version).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  const updateFor = (b: BoxInfo) => updates?.find((u) => u.name === b.name && u.provider === b.provider);
  const oldVersions = boxes?.filter((b) => latestOf(b.name) !== b.version) ?? [];
  const total = boxes?.reduce((s, b) => s + b.size, 0) ?? 0;

  const run = (args: string[], progress: string, verb: string) =>
    void runCommand({ envId: BOXES_SCOPE, envName: "Boxes", cwd: "", args, action: "box", progress, verb });

  const check = async () => {
    setChecking(true);
    try {
      const u = await api.boxOutdated();
      setUpdates(u);
      const n = u.filter((x) => x.status === "outdated").length;
      toast({ tone: n ? "info" : "success", title: n ? `${n} box update${n === 1 ? "" : "s"} available` : "All boxes are up to date" });
    } catch (e) {
      toast({ tone: "critical", title: "Could not check for box updates", body: errorMessage(e) });
    } finally {
      setChecking(false);
    }
  };

  return (
    <Page
      title="Boxes"
      subtitle={boxes ? `${boxes.length} installed · ${formatBytes(total)} on disk` : "Base images your machines are built from"}
      actions={
        <>
          <Button icon={checking ? <ProgressRing size={16} /> : <ArrowSync20Regular />} disabled={checking} onClick={() => void check()}>
            {checking ? "Checking…" : "Check for updates"}
          </Button>
          <Button variant="accent" icon={<Search20Regular />} onClick={() => setSearching(true)}>
            Find a box
          </Button>
        </>
      }
    >
      {jobs.filter((j) => j.status === "running").map((j) => (
        <div key={j.id} className="mb-3">
          <InfoBar
            title={`${j.progress}…`}
            actions={
              <Button size="sm" icon={<WindowConsole20Regular />} onClick={() => setLogJob(j.id)}>
                Output
              </Button>
            }
          >
            <span className="font-mono text-[12px] text-fg2">{lastMeaningfulLine(j.log) || j.label}</span>
          </InfoBar>
        </div>
      ))}

      {oldVersions.length > 0 && (
        <div className="mb-4">
          <InfoBar
            title={`${oldVersions.length} older version${oldVersions.length === 1 ? "" : "s"} use ${formatBytes(oldVersions.reduce((s, b) => s + b.size, 0))}.`}
            actions={
              <Button size="sm" icon={<Broom20Regular />} disabled={running} onClick={() => setPruning(true)}>
                Remove old versions
              </Button>
            }
          />
        </div>
      )}

      {boxes === null ? (
        <div className="flex justify-center py-16">
          <ProgressRing size={28} />
        </div>
      ) : boxes.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Box20Regular />}
            title="No boxes yet"
            actions={
              <Button variant="accent" icon={<Search20Regular />} onClick={() => setSearching(true)}>
                Find a box
              </Button>
            }
          >
            Boxes download automatically the first time a machine starts, or you can find one in the public catalog now.
          </EmptyState>
        </Card>
      ) : (
        <SettingsGroup>
          {boxes.map((b) => {
            const users = usedBy(b);
            const u = updateFor(b);
            const outdated = u?.status === "outdated" && latestOf(b.name) === b.version;
            return (
              <SettingsRow
                key={b.path}
                icon={<Box20Regular />}
                title={
                  <span className="flex items-center gap-2">
                    <span className="selectable">{b.name}</span>
                    <span className="rounded-[4px] border border-card-stroke bg-card-secondary px-1.5 text-[12px] text-fg2">v{b.version}</span>
                  </span>
                }
                description={[providerLabel(b.provider), b.arch, users.length ? `Used by ${users.join(", ")}` : "Not used by any machine"].filter(Boolean).join(" · ")}
              >
                {outdated ? (
                  <StatusBadge tone="accent" label={`${u!.latest} available`} />
                ) : u?.status === "current" && latestOf(b.name) === b.version ? (
                  <StatusBadge tone="success" label="Up to date" />
                ) : null}
                <span className={clsx("w-20 text-right tabular-nums", "text-fg")}>{formatBytes(b.size)}</span>
                {outdated && (
                  <Button size="sm" icon={<ArrowDownload20Regular />} disabled={running} onClick={() => run(["box", "update", "--box", b.name, "--provider", b.provider], `Updating ${b.name}`, "box update")}>
                    Update
                  </Button>
                )}
                <Menu
                  items={[
                    { label: "Show in File Explorer", icon: <FolderOpen20Regular />, onClick: () => void api.openExplorer(b.path) },
                    { label: "Remove", icon: <Delete20Regular />, danger: true, separatorBefore: true, disabled: running, onClick: () => setRemoving(b) },
                  ]}
                  trigger={(open) => <IconButton label="More" size="sm" icon={<MoreHorizontal20Regular />} onClick={open} />}
                />
              </SettingsRow>
            );
          })}
        </SettingsGroup>
      )}

      {jobs.some((j) => j.status !== "running") && (
        <>
          <SectionTitle>Recent box tasks</SectionTitle>
          <SettingsGroup>
            {jobs
              .filter((j) => j.status !== "running")
              .map((j) => (
                <SettingsRow key={j.id} title={<span className="font-mono text-[13px]">{j.label}</span>} description={new Date(j.startedAt).toLocaleString()} onClick={() => setLogJob(j.id)}>
                  <JobBadge status={j.status} />
                </SettingsRow>
              ))}
          </SettingsGroup>
        </>
      )}

      <CatalogDialog
        open={searching}
        onClose={() => setSearching(false)}
        mode="download"
        isInstalled={(tag, provider) => !!boxes?.some((b) => b.name === tag && b.provider === provider)}
        onDownload={(tag, provider) => {
          setSearching(false);
          run(["box", "add", tag, "--provider", provider], `Downloading ${tag}`, "box download");
        }}
        onNewMachine={(tag, provider) =>
          navigate({ kind: "new", box: tag, provider: provider === "virtualbox" ? "virtualbox" : "hyperv" })
        }
      />

      <Dialog
        open={!!removing}
        title={`Remove ${removing?.name} v${removing?.version}?`}
        onClose={() => setRemoving(null)}
        primary={{
          label: "Remove",
          danger: true,
          onClick: () => {
            const b = removing!;
            setRemoving(null);
            run(["box", "remove", b.name, "--provider", b.provider, "--box-version", b.version, "--force"], `Removing ${b.name}`, "box removal");
          },
        }}
      >
        {removing && usedBy(removing).length > 0 ? (
          <p>
            <span className="font-semibold">{usedBy(removing).join(", ")}</span> {usedBy(removing).length === 1 ? "was" : "were"} created from this box. Machines
            made as full copies keep working; linked clones need the box and would break.
          </p>
        ) : (
          <p>This frees {removing && formatBytes(removing.size)}. It downloads again if a machine needs it.</p>
        )}
      </Dialog>

      <Dialog
        open={pruning}
        title="Remove old box versions?"
        onClose={() => setPruning(false)}
        primary={{
          label: "Remove",
          onClick: () => {
            setPruning(false);
            run(["box", "prune", "--force", "--keep-active-boxes"], "Removing old versions", "box cleanup");
          },
        }}
      >
        Keeps the newest version of each box, and any version a machine still uses.
      </Dialog>

      <Dialog open={!!logJobObj} title={logJobObj?.label ?? ""} width={860} closeLabel="Close" onClose={() => setLogJob(null)}>
        <div className="flex h-[440px]">{logJobObj && <JobLog job={logJobObj} />}</div>
      </Dialog>
    </Page>
  );
}
