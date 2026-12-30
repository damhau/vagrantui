import { useState } from "react";
import {
  Broom20Regular,
  CheckmarkCircle20Regular,
  Delete20Regular,
  Desktop20Regular,
  FolderAdd20Regular,
  FolderOpen20Regular,
  QuestionCircle20Regular,
} from "@fluentui/react-icons";
import { Page } from "../components/Page";
import { Button, Card, Checkbox, Dialog, EmptyState, SectionTitle, SettingsGroup, SettingsRow, StatusBadge } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { formatBytes } from "../lib/format";
import { useVmDetails } from "../lib/useVmDetails";
import { useLeftovers, useMissingEnvs } from "../hooks";
import { CLEANUP_SCOPE, useApp, useRoots, useRunningJob, type Leftover } from "../store";

export function CleanupPage() {
  const leftovers = useLeftovers();
  const missing = useMissingEnvs();
  const runCommand = useApp((s) => s.runCommand);
  const updateSettings = useApp((s) => s.updateSettings);
  const roots = useRoots();
  const pollHyperV = useApp((s) => s.pollHyperV);
  const toast = useApp((s) => s.toast);
  const pruneJob = useRunningJob(CLEANUP_SCOPE);
  const [removing, setRemoving] = useState<{ l: Leftover; disks: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const stray = leftovers.filter((l) => l.reason !== "outside");
  const outside = leftovers.filter((l) => l.reason === "outside");
  const clean = stray.length === 0 && missing.length === 0;

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      const files = await api.hypervRemoveVm(removing.l.vm.id, removing.disks);
      toast({
        tone: "success",
        title: `${removing.l.vm.name} removed`,
        body: removing.disks && files.length ? `${files.length} disk file${files.length === 1 ? "" : "s"} deleted.` : undefined,
      });
      setRemoving(null);
      await pollHyperV();
    } catch (e) {
      toast({ tone: "critical", title: "Could not remove the VM", body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title="Cleanup"
      subtitle="Virtual machines and records Vagrant left behind"
      actions={
        <Button
          icon={<Broom20Regular />}
          disabled={!!pruneJob}
          onClick={() =>
            void runCommand({ envId: CLEANUP_SCOPE, envName: "Vagrant", cwd: "", args: ["global-status", "--prune"], action: "prune", progress: "Pruning Vagrant's machine index", verb: "index cleanup" })
          }
        >
          {pruneJob ? "Pruning…" : "Prune Vagrant's index"}
        </Button>
      }
    >
      {clean && outside.length === 0 && (
        <Card>
          <EmptyState icon={<CheckmarkCircle20Regular />} title="Nothing to clean up">
            Every Vagrant-created VM in Hyper-V belongs to a machine in your workspace folders.
          </EmptyState>
        </Card>
      )}

      {stray.length > 0 && (
        <>
          <SectionTitle>Virtual machines no machine uses</SectionTitle>
          <SettingsGroup>
            {stray.map((l) => (
              <LeftoverRow key={l.vm.id} l={l} onRemove={() => setRemoving({ l, disks: true })} />
            ))}
          </SettingsGroup>
        </>
      )}

      {missing.length > 0 && (
        <>
          <SectionTitle>Machines whose VM was deleted</SectionTitle>
          <SettingsGroup>
            {missing.map((env) => (
              <SettingsRow
                key={env.id}
                icon={<QuestionCircle20Regular />}
                title={env.name}
                description="Vagrant still has its old VM id; Hyper-V no longer knows it. Forgetting it marks the machine as not created."
              >
                <Button size="sm" onClick={() => runForget(env.path, env.name)}>
                  Forget old VM
                </Button>
              </SettingsRow>
            ))}
          </SettingsGroup>
        </>
      )}

      {outside.length > 0 && (
        <>
          <SectionTitle>Vagrant machines in other folders</SectionTitle>
          <SettingsGroup>
            {outside.map((l) => {
              const parent = l.dir.replace(/\\[^\\]+$/, "");
              return (
                <SettingsRow key={l.vm.id} icon={<Desktop20Regular />} title={l.vm.name} description={l.dir}>
                  <Button size="sm" variant="subtle" icon={<FolderOpen20Regular />} onClick={() => void api.openExplorer(l.dir)}>
                    Open
                  </Button>
                  <Button size="sm" icon={<FolderAdd20Regular />} onClick={() => void updateSettings({ roots: [...roots, parent] })}>
                    Add {parent.split("\\").pop()} to workspace
                  </Button>
                </SettingsRow>
              );
            })}
          </SettingsGroup>
        </>
      )}

      <Dialog
        open={!!removing}
        title={`Remove ${removing?.l.vm.name}?`}
        busy={busy}
        onClose={() => setRemoving(null)}
        primary={{ label: "Remove", danger: true, onClick: () => void remove() }}
      >
        <p>
          {removing?.l.vm.state === "Running" ? "The VM is running and will be turned off. " : ""}It is removed from Hyper-V.
        </p>
        <div className="mt-4">
          <Checkbox
            checked={!!removing?.disks}
            onChange={(v) => setRemoving((r) => (r ? { ...r, disks: v } : r))}
            label="Also delete its disk files"
            description="Only files inside the VM's own folder; a shared box image is never touched."
          />
        </div>
      </Dialog>
    </Page>
  );
}

/** `vagrant status` notices the VM is gone and drops the stale id. */
function runForget(cwd: string, name: string) {
  const s = useApp.getState();
  const env = s.envs.find((e) => e.path === cwd);
  if (!env) return;
  void s.runCommand({ envId: env.id, envName: name, cwd, args: ["status"], action: "status", progress: "Checking", verb: "status check" });
}

function LeftoverRow({ l, onRemove }: { l: Leftover; onRemove: () => void }) {
  const { details } = useVmDetails(l.vm.id, 0);
  const size = details?.disks.reduce((s, d) => s + d.fileSize, 0);
  return (
    <SettingsRow
      icon={<Desktop20Regular />}
      title={
        <span className="flex items-center gap-2">
          {l.vm.name}
          <StatusBadge tone={l.vm.state === "Running" ? "success" : "neutral"} label={l.vm.state === "Running" ? "Running" : l.vm.state === "Off" ? "Stopped" : l.vm.state} />
        </span>
      }
      description={l.reason === "gone" ? `Its folder is gone: ${l.dir}` : `${l.dir} now uses another VM`}
    >
      {size ? <span className="tabular-nums text-fg">{formatBytes(size)}</span> : null}
      <Button size="sm" variant="danger" icon={<Delete20Regular />} onClick={onRemove}>
        Remove
      </Button>
    </SettingsRow>
  );
}
