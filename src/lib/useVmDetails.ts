import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "./api";
import type { VmDetails } from "./types";

interface Entry {
  data?: VmDetails;
  error?: string;
  at: number;
  inflight?: Promise<void>;
}

const cache = new Map<string, Entry>();
const subs = new Map<string, Set<() => void>>();

function emit(vmId: string) {
  subs.get(vmId)?.forEach((f) => f());
}

/** Re-reads disks, snapshots and settings of a VM (shared by every view). */
export function refreshVmDetails(vmId: string): Promise<void> {
  const key = vmId.toLowerCase();
  const e = cache.get(key) ?? { at: 0 };
  if (e.inflight) return e.inflight;
  e.inflight = api
    .hypervVmDetails(vmId)
    .then((data) => {
      cache.set(key, { data, at: Date.now() });
    })
    .catch((err) => {
      cache.set(key, { data: e.data, error: errorMessage(err), at: Date.now() });
    })
    .finally(() => emit(key));
  cache.set(key, e);
  return e.inflight;
}

export function useVmDetails(vmId: string | null | undefined, refreshMs = 15000) {
  const key = vmId?.toLowerCase();
  const [, force] = useState(0);
  useEffect(() => {
    if (!key) return;
    const fn = () => force((n) => n + 1);
    if (!subs.has(key)) subs.set(key, new Set());
    subs.get(key)!.add(fn);
    const e = cache.get(key);
    if (!e || Date.now() - e.at > 3000) void refreshVmDetails(key);
    const id = refreshMs ? window.setInterval(() => document.visibilityState === "visible" && void refreshVmDetails(key), refreshMs) : 0;
    return () => {
      subs.get(key)?.delete(fn);
      window.clearInterval(id);
    };
  }, [key, refreshMs]);
  const refresh = useCallback(() => (key ? refreshVmDetails(key) : Promise.resolve()), [key]);
  const e = key ? cache.get(key) : undefined;
  return { details: e?.data, error: e?.error, loading: !!e?.inflight && !e?.data, refresh };
}
