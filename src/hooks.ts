import { useMemo } from "react";
import { envStatus } from "./lib/machine";
import { computeLeftovers, useApp } from "./store";

/** Environments matching the title-bar search. */
export function useFilteredEnvs() {
  const envs = useApp((s) => s.envs);
  const search = useApp((s) => s.search);
  return useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return envs;
    return envs.filter((e) =>
      [e.name, e.config.boxName, e.config.hostname, e.config.vmName, e.path]
        .filter(Boolean)
        .some((v) => v!.toLowerCase().includes(q)),
    );
  }, [envs, search]);
}

/** Hyper-V VMs Vagrant created but no workspace machine tracks any more. */
export function useLeftovers() {
  const vms = useApp((s) => s.vms);
  const envs = useApp((s) => s.envs);
  const pathInfo = useApp((s) => s.pathInfo);
  const settings = useApp((s) => s.settings);
  return useMemo(() => computeLeftovers({ vms, envs, pathInfo, settings }), [vms, envs, pathInfo, settings]);
}

/** Machines whose Hyper-V VM was deleted outside Vagrant. */
export function useMissingEnvs() {
  const envs = useApp((s) => s.envs);
  const vms = useApp((s) => s.vms);
  const vmsLoaded = useApp((s) => s.vmsLoaded);
  const vagrantStates = useApp((s) => s.vagrantStates);
  return useMemo(
    () => envs.filter((e) => envStatus(e, { vms, vmsLoaded, vagrantStates }).state === "missing"),
    [envs, vms, vmsLoaded, vagrantStates],
  );
}

/** Number of items on the Cleanup page (leftover VMs + missing VMs). */
export function useCleanupCount() {
  const leftovers = useLeftovers();
  const missing = useMissingEnvs();
  return leftovers.filter((l) => l.reason !== "outside").length + missing.length;
}
