import clsx from "clsx";
import type { ReactNode } from "react";
import {
  Add16Regular,
  Add20Regular,
  Box20Regular,
  Broom20Regular,
  Desktop20Regular,
  Home20Regular,
  Settings20Regular,
} from "@fluentui/react-icons";
import { envStatus, STATE_TONE } from "../lib/machine";
import type { Environment } from "../lib/types";
import { useApp, useRoots, useRunningJob, useStatusSources } from "../store";
import { useCleanupCount, useFilteredEnvs } from "../hooks";
import { IconButton, ProgressRing, StatusDot } from "./ui";

export function Sidebar() {
  const view = useApp((s) => s.view);
  const navigate = useApp((s) => s.navigate);
  const roots = useRoots();
  const envs = useFilteredEnvs();
  const multiRoot = roots.length > 1;
  const cleanup = useCleanupCount();

  const groups = multiRoot
    ? roots.map((root) => ({ root, envs: envs.filter((e) => e.root === root) })).filter((g) => g.envs.length)
    : [{ root: "", envs }];

  return (
    <nav className="flex w-[280px] shrink-0 flex-col pb-1">
      <div className="px-1">
        <NavItem
          icon={<Home20Regular />}
          label="Overview"
          selected={view.kind === "overview"}
          onClick={() => navigate({ kind: "overview" })}
        />
      </div>

      <div className="mt-3 mb-0.5 flex h-8 items-center justify-between pr-2 pl-4">
        <span className="text-[12px] font-semibold text-fg2">Machines</span>
        <IconButton label="New machine" icon={<Add16Regular />} size="sm" onClick={() => navigate({ kind: "new" })} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1">
        {groups.map((g) => (
          <div key={g.root || "all"}>
            {multiRoot && (
              <div className="truncate px-4 pt-2 pb-1 text-[11px] text-fg3" title={g.root}>
                {g.root.split(/[\\/]/).pop()}
              </div>
            )}
            {g.envs.map((env) => (
              <EnvNavItem key={env.id} env={env} selected={view.kind === "env" && view.id === env.id} />
            ))}
          </div>
        ))}
        {envs.length === 0 && <p className="px-4 py-2 text-[12px] text-fg3">No machines</p>}
      </div>

      <div className="mx-3 my-1 h-px bg-divider" />
      <div className="px-1">
        <NavItem
          icon={<Add20Regular />}
          label="New machine"
          selected={view.kind === "new"}
          onClick={() => navigate({ kind: "new" })}
        />
        <NavItem
          icon={<Box20Regular />}
          label="Boxes"
          selected={view.kind === "boxes"}
          onClick={() => navigate({ kind: "boxes" })}
        />
        {(cleanup > 0 || view.kind === "cleanup") && (
          <NavItem
            icon={<Broom20Regular />}
            label="Cleanup"
            selected={view.kind === "cleanup"}
            onClick={() => navigate({ kind: "cleanup" })}
            trailing={
              cleanup > 0 ? (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-caution px-1 text-[10px] font-semibold text-solid">
                  {cleanup}
                </span>
              ) : undefined
            }
          />
        )}
        <NavItem
          icon={<Settings20Regular />}
          label="Settings"
          selected={view.kind === "settings"}
          onClick={() => navigate({ kind: "settings" })}
        />
      </div>
    </nav>
  );
}

function EnvNavItem({ env, selected }: { env: Environment; selected: boolean }) {
  const navigate = useApp((s) => s.navigate);
  const src = useStatusSources();
  const status = envStatus(env, src);
  const job = useRunningJob(env.id);
  return (
    <NavItem
      icon={<Desktop20Regular />}
      label={env.name}
      selected={selected}
      onClick={() => navigate({ kind: "env", id: env.id })}
      trailing={
        job || status.state === "transition" ? (
          <ProgressRing size={14} />
        ) : (
          <StatusDot tone={STATE_TONE[status.state]} pulse={status.state === "running"} />
        )
      }
    />
  );
}

function NavItem({
  icon,
  label,
  selected,
  onClick,
  trailing,
}: {
  icon: ReactNode;
  label: string;
  selected: boolean;
  onClick: () => void;
  trailing?: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        "group relative my-[2px] flex h-9 w-full items-center gap-3.5 rounded-[4px] pr-3 pl-3 text-left text-[14px] outline-none",
        "transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-fg",
        selected ? "bg-subtle-hover" : "hover:bg-subtle-hover active:bg-subtle-pressed",
      )}
    >
      <span
        className={clsx(
          "absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent transition-transform duration-200 ease-fluent",
          selected ? "scale-y-100" : "scale-y-0",
        )}
      />
      <span className="flex size-5 shrink-0 items-center justify-center text-fg group-active:text-fg2 [&>svg]:size-5">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate group-active:text-fg2">{label}</span>
      {trailing && <span className="flex shrink-0 items-center">{trailing}</span>}
    </button>
  );
}
