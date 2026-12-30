import clsx from "clsx";
import { useMemo, useState } from "react";
import {
  ArrowCounterclockwise20Regular,
  Camera20Regular,
  Delete20Regular,
  History20Regular,
  LocationArrow20Regular,
  MoreHorizontal20Regular,
  Rename20Regular,
} from "@fluentui/react-icons";
import { Button, Card, Checkbox, Dialog, EmptyState, IconButton, InfoBar, Menu, ProgressRing, TextField } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { isHyperV } from "../lib/launch";
import type { MachineStatus } from "../lib/machine";
import type { Environment, VmSnapshot } from "../lib/types";
import { useVmDetails } from "../lib/useVmDetails";
import { writeField } from "../lib/vagrantEdit";
import { useApp } from "../store";

type Row = { kind: "snap"; snap: VmSnapshot; depth: number; hasChildren: boolean } | { kind: "now"; depth: number };

function buildTree(snaps: VmSnapshot[], currentId: string): Row[] {
  const byParent = new Map<string, VmSnapshot[]>();
  const ids = new Set(snaps.map((s) => s.id));
  for (const s of snaps) {
    const p = ids.has(s.parentId) ? s.parentId : "";
    byParent.set(p, [...(byParent.get(p) ?? []), s]);
  }
  for (const list of byParent.values()) list.sort((a, b) => a.created - b.created);
  const rows: Row[] = [];
  const walk = (parent: string, depth: number) => {
    for (const s of byParent.get(parent) ?? []) {
      const children = byParent.get(s.id) ?? [];
      rows.push({ kind: "snap", snap: s, depth, hasChildren: children.length > 0 });
      if (s.id === currentId) rows.push({ kind: "now", depth: depth + 1 });
      walk(s.id, depth + 1);
    }
  };
  walk("", 0);
  if (!currentId || !ids.has(currentId)) rows.push({ kind: "now", depth: 0 });
  return rows;
}

const defaultName = () => `Snapshot ${new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
const when = (ms: number) => new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export default function SnapshotsPanel({ env, status }: { env: Environment; status: MachineStatus }) {
  const toast = useApp((s) => s.toast);
  const pollHyperV = useApp((s) => s.pollHyperV);
  const vmId = env.machines[0]?.vmId ?? null;
  const { details, error, refresh } = useVmDetails(isHyperV(env) && status.vm ? vmId : null, 10000);

  const [busy, setBusy] = useState<string | null>(null);
  const [take, setTake] = useState<string | null>(null);
  const [restore, setRestore] = useState<{ snap: VmSnapshot; saveFirst: boolean } | null>(null);
  const [del, setDel] = useState<{ snap: VmSnapshot; children: boolean; hasChildren: boolean } | null>(null);
  const [rename, setRename] = useState<{ snap: VmSnapshot; name: string } | null>(null);

  const rows = useMemo(() => (details ? buildTree(details.snapshots, details.currentSnapshotId) : []), [details]);

  const op = async (label: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(label);
    try {
      await fn();
      if (success) toast({ tone: "success", title: success });
    } catch (e) {
      toast({ tone: "critical", title: `Could not ${label.toLowerCase()}`, body: errorMessage(e) });
    } finally {
      setBusy(null);
      await refresh();
      void pollHyperV();
    }
  };

  if (!isHyperV(env)) {
    return (
      <Wrap>
        <Card>
          <EmptyState icon={<Camera20Regular />} title="Snapshots are available for Hyper-V machines">
            For other providers, run vagrant snapshot from the Terminal tab.
          </EmptyState>
        </Card>
      </Wrap>
    );
  }
  if (!vmId || !status.vm) {
    return (
      <Wrap>
        <Card>
          <EmptyState icon={<Camera20Regular />} title="No virtual machine yet">
            Start the machine once; you can then save its state and come back to it at any time.
          </EmptyState>
        </Card>
      </Wrap>
    );
  }

  const disabled = details?.checkpointType === "Disabled";
  const snapCount = details?.snapshots.length ?? 0;

  return (
    <Wrap>
      <div className="mb-4 flex items-center justify-between gap-4">
        <div className="text-[14px] text-fg2">
          {details ? (
            <>
              {snapCount === 0 ? "No snapshots yet." : `${snapCount} snapshot${snapCount === 1 ? "" : "s"}.`} Save the machine's
              state before risky changes and roll back in a second.
            </>
          ) : (
            "Loading snapshots…"
          )}
        </div>
        <Button variant="accent" icon={busy === "Take snapshot" ? <ProgressRing size={16} className="text-current" /> : <Camera20Regular />} disabled={!!busy || disabled} onClick={() => setTake(defaultName())}>
          Take snapshot
        </Button>
      </div>

      {disabled && (
        <div className="mb-4">
          <InfoBar
            tone="caution"
            title="Snapshots are turned off for this VM."
            actions={
              <Button
                size="sm"
                onClick={() =>
                  void op(
                    "Turn on snapshots",
                    async () => {
                      await api.hypervSetVm(vmId, { checkpoints: true });
                      // Vagrant re-applies its setting on every start: keep the Vagrantfile in line.
                      const text = await api.readTextFile(env.vagrantfile);
                      const next = writeField(text, "checkpoints", true, "hyperv");
                      if (next !== text && /enable_checkpoints\s*=\s*false/.test(text)) await api.writeTextFile(env.vagrantfile, next);
                    },
                    "Snapshots turned on",
                  )
                }
              >
                Turn on
              </Button>
            }
          >
            The Vagrantfile or Hyper-V settings disable checkpoints.
          </InfoBar>
        </div>
      )}
      {error && !details && (
        <div className="mb-4">
          <InfoBar tone="critical" title="Could not read snapshots">
            {error}
          </InfoBar>
        </div>
      )}

      {details && (
        <Card className="overflow-hidden">
          {rows.map((r, i) =>
            r.kind === "now" ? (
              <div key="now" className={clsx("flex h-12 items-center gap-3 pr-4", i > 0 && "border-t border-divider")} style={{ paddingLeft: 16 + r.depth * 24 }}>
                <span className="flex size-7 items-center justify-center rounded-full bg-accent text-on-accent [&>svg]:size-4">
                  <LocationArrow20Regular />
                </span>
                <span className="text-[14px] font-semibold">Now</span>
                <span className="text-[12px] text-fg2">
                  Current state{status.state === "running" ? " · running" : ""}
                </span>
              </div>
            ) : (
              <div
                key={r.snap.id}
                className={clsx("group flex min-h-[60px] items-center gap-3 py-2 pr-3 transition-colors hover:bg-card-hover", i > 0 && "border-t border-divider")}
                style={{ paddingLeft: 16 + r.depth * 24 }}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-card-stroke bg-card-secondary text-fg2 [&>svg]:size-4">
                  <History20Regular />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px]">{r.snap.name}</div>
                  <div className="truncate text-[12px] text-fg2">
                    {when(r.snap.created)}
                    {r.snap.kind !== "Standard" && ` · ${r.snap.kind}`}
                    {r.snap.state === "Saved" ? " · includes memory" : ""}
                  </div>
                </div>
                <Button
                  size="sm"
                  icon={busy === `restore:${r.snap.id}` ? <ProgressRing size={14} className="text-current" /> : <ArrowCounterclockwise20Regular />}
                  disabled={!!busy}
                  onClick={() => setRestore({ snap: r.snap, saveFirst: true })}
                >
                  Restore
                </Button>
                <Menu
                  items={[
                    { label: "Rename", icon: <Rename20Regular />, disabled: !!busy, onClick: () => setRename({ snap: r.snap, name: r.snap.name }) },
                    {
                      label: "Delete",
                      icon: <Delete20Regular />,
                      danger: true,
                      disabled: !!busy,
                      onClick: () => setDel({ snap: r.snap, children: false, hasChildren: r.hasChildren }),
                    },
                  ]}
                  trigger={(open) => <IconButton label="More" size="sm" icon={<MoreHorizontal20Regular />} onClick={open} />}
                />
              </div>
            ),
          )}
        </Card>
      )}

      <Dialog
        open={take !== null}
        title="Take a snapshot"
        busy={busy === "Take snapshot"}
        onClose={() => setTake(null)}
        primary={{
          label: "Take snapshot",
          disabled: !take?.trim(),
          onClick: () => {
            const name = take!.trim();
            void op("Take snapshot", () => api.snapshotCreate(vmId, name), `Snapshot "${name}" taken`).then(() => setTake(null));
          },
        }}
      >
        <TextField
          autoFocus
          value={take ?? ""}
          onChange={(e) => setTake(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && take?.trim()) {
              const name = take.trim();
              void op("Take snapshot", () => api.snapshotCreate(vmId, name), `Snapshot "${name}" taken`).then(() => setTake(null));
            }
          }}
          className="w-full"
        />
        <p className="mt-3 text-[13px] text-fg2">
          {status.state === "running"
            ? "The machine keeps running. Its memory is saved too, so restoring brings it back exactly as it is now."
            : "Saves the disks and settings of the machine."}
        </p>
      </Dialog>

      <Dialog
        open={!!restore}
        title={`Restore "${restore?.snap.name}"?`}
        busy={!!busy}
        onClose={() => setRestore(null)}
        primary={{
          label: "Restore",
          onClick: () => {
            const r = restore!;
            void op(
              "Restore the snapshot",
              async () => {
                setBusy(`restore:${r.snap.id}`);
                if (r.saveFirst) await api.snapshotCreate(vmId, `Before restoring "${r.snap.name}" (${when(Date.now())})`);
                await api.snapshotRestore(r.snap.id);
              },
              `${env.name} restored to "${r.snap.name}"`,
            ).then(() => setRestore(null));
          },
        }}
      >
        <p>
          The machine goes back to how it was on {restore && when(restore.snap.created)}. Changes made since then are lost unless you keep
          them in a snapshot.
        </p>
        <div className="mt-4">
          <Checkbox
            checked={!!restore?.saveFirst}
            onChange={(v) => setRestore((r) => (r ? { ...r, saveFirst: v } : r))}
            label="Take a snapshot of the current state first"
          />
        </div>
      </Dialog>

      <Dialog
        open={!!del}
        title={`Delete "${del?.snap.name}"?`}
        busy={!!busy}
        onClose={() => setDel(null)}
        primary={{
          label: "Delete",
          danger: true,
          onClick: () => {
            const d = del!;
            void op("Delete the snapshot", () => api.snapshotDelete(d.snap.id, d.children), "Snapshot deleted").then(() => setDel(null));
          },
        }}
      >
        <p>The machine's current state isn't affected: Hyper-V merges the snapshot's data into what comes after it.</p>
        {del?.hasChildren && (
          <div className="mt-4">
            <Checkbox
              checked={del.children}
              onChange={(v) => setDel((d) => (d ? { ...d, children: v } : d))}
              label="Also delete the snapshots taken after it"
            />
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!rename}
        title="Rename snapshot"
        busy={!!busy}
        onClose={() => setRename(null)}
        primary={{
          label: "Rename",
          disabled: !rename?.name.trim(),
          onClick: () => {
            const r = rename!;
            void op("Rename the snapshot", () => api.snapshotRename(r.snap.id, r.name.trim())).then(() => setRename(null));
          },
        }}
      >
        <TextField autoFocus value={rename?.name ?? ""} onChange={(e) => setRename((r) => (r ? { ...r, name: e.target.value } : r))} className="w-full" />
      </Dialog>
    </Wrap>
  );
}

function Wrap({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full overflow-y-auto [scrollbar-gutter:stable]">
      <div className="animate-page px-10 pt-5 pb-12">{children}</div>
    </div>
  );
}
