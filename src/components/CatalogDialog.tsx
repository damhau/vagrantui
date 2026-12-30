import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Add16Regular,
  ArrowDownload16Regular,
  Box20Regular,
  Checkmark16Regular,
  Open16Regular,
  Search16Regular,
} from "@fluentui/react-icons";
import { api, errorMessage } from "../lib/api";
import { providerLabel } from "../lib/format";
import type { CatalogBox } from "../lib/types";
import { Button, Dialog, IconButton, InfoBar, ProgressRing, Select, TextField } from "./ui";

const PROVIDERS = ["hyperv", "virtualbox", "vmware_desktop", "libvirt", "parallels", "docker"];
const NAME_RE = /^[\w.-]+\/[\w.-]+$/;
const PAGE = 20;

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

/** The catalog takes ~3 s per search: keep answers for the session. */
const cache = new Map<string, CatalogBox[]>();

async function search(query: string, provider: string, sort: "downloads" | "updated", page: number) {
  const key = JSON.stringify([query.trim().toLowerCase(), provider, sort, page]);
  const hit = cache.get(key);
  if (hit) return hit;
  const result = await api.catalogSearch(query, provider, sort, page);
  if (cache.size > 200) cache.clear();
  cache.set(key, result);
  return result;
}

function updatedLabel(iso: string | null): { text: string; stale: boolean } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const years = (Date.now() - d.getTime()) / (365.25 * 86400_000);
  return years >= 2
    ? { text: `not updated since ${d.getFullYear()}`, stale: true }
    : { text: `updated ${d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}`, stale: false };
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Provider to search for first. */
  provider?: string;
  /** The provider is decided elsewhere (the New machine form). */
  lockProvider?: boolean;
  isInstalled: (tag: string, provider: string) => boolean;
  /** "download" on the Boxes page, "pick" to fill in a form. */
  mode: "download" | "pick";
  onDownload?: (tag: string, provider: string) => void;
  onNewMachine?: (tag: string, provider: string) => void;
  onPick?: (tag: string) => void;
}

export function CatalogDialog(props: Props) {
  if (!props.open) return null;
  return <CatalogBody {...props} />;
}

function CatalogBody({ onClose, provider: initialProvider = "hyperv", lockProvider, isInstalled, mode, onDownload, onNewMachine, onPick }: Props) {
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState(PROVIDERS.includes(initialProvider) ? initialProvider : "hyperv");
  const [sort, setSort] = useState<"downloads" | "updated">("downloads");
  const [results, setResults] = useState<CatalogBox[] | null>(null);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const listRef = useRef<HTMLDivElement>(null);

  const load = async (p: number) => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const page = await search(query, provider, sort, p);
      if (id !== request.current) return;
      setResults((prev) => {
        if (p === 1 || !prev) return page;
        const seen = new Set(prev.map((b) => b.tag));
        return [...prev, ...page.filter((b) => !seen.has(b.tag))];
      });
      setPage(p);
      if (p === 1 && listRef.current) listRef.current.scrollTop = 0;
      setMore(page.length === PAGE);
    } catch (e) {
      if (id === request.current) setError(errorMessage(e));
    } finally {
      if (id === request.current) setLoading(false);
    }
  };

  // Search as you type (debounced); provider and sort apply immediately.
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void load(1), query ? 300 : 0);
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, provider, sort]);

  const exact = query.trim();
  const showExact = NAME_RE.test(exact) && !results?.some((b) => b.tag.toLowerCase() === exact.toLowerCase());

  const actions = (tag: string) => {
    const installed = isInstalled(tag, provider);
    if (mode === "pick") {
      return (
        <Button size="sm" onClick={() => onPick?.(tag)}>
          Use
        </Button>
      );
    }
    return (
      <>
        <Button size="sm" variant="subtle" icon={<Add16Regular />} onClick={() => onNewMachine?.(tag, provider)}>
          New machine
        </Button>
        {installed ? (
          <span className="flex h-7 w-[104px] items-center justify-center gap-1.5 text-[13px] text-success">
            <Checkmark16Regular /> Installed
          </span>
        ) : (
          <Button size="sm" className="w-[104px]" icon={<ArrowDownload16Regular />} onClick={() => onDownload?.(tag, provider)}>
            Download
          </Button>
        )}
      </>
    );
  };

  const rows = useMemo(() => results ?? [], [results]);

  return (
    <Dialog open title="Find a box" width={820} closeLabel="Close" onClose={onClose}>
      <div className="flex gap-2">
        <TextField
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              window.clearTimeout(timer.current);
              void load(1);
            }
          }}
          placeholder="Search the public catalog: ubuntu, debian, rocky, windows…"
          spellCheck={false}
          leading={loading ? <ProgressRing size={16} /> : <Search16Regular />}
          className="min-w-0 flex-1"
        />
        {!lockProvider && (
          <Select value={provider} onChange={(e) => setProvider(e.target.value)} className="w-40" aria-label="Provider">
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {providerLabel(p)}
              </option>
            ))}
          </Select>
        )}
        <Select value={sort} onChange={(e) => setSort(e.target.value as "downloads" | "updated")} className="w-48" aria-label="Sort">
          <option value="downloads">Most downloaded</option>
          <option value="updated">Recently updated</option>
        </Select>
      </div>
      <p className="mt-2 text-[12px] text-fg2">
        {providerLabel(provider)} boxes from the public Vagrant catalog (portal.cloud.hashicorp.com). Anyone can publish there:
        prefer well-known publishers such as bento, generic, gusztavvargadr or the distribution itself.
      </p>

      <div ref={listRef} className="mt-3 h-[420px] overflow-y-auto rounded-lg border border-card-stroke bg-card">
        {error && (
          <div className="p-3">
            <InfoBar tone="critical" title="Search failed" actions={<Button size="sm" onClick={() => void load(page)}>Retry</Button>}>
              {error}
            </InfoBar>
          </div>
        )}

        {showExact && (
          <Row
            title={exact}
            subtitle="Not found by the search; use this exact name"
            meta={null}
            actions={actions(exact)}
          />
        )}

        {results === null && loading ? (
          <div className="flex h-full items-center justify-center">
            <ProgressRing size={28} />
          </div>
        ) : rows.length === 0 && !error && !showExact ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-[14px] text-fg2">
            <Box20Regular className="mb-2 size-8 text-fg3" />
            No {providerLabel(provider)} box matches “{exact}”.
          </div>
        ) : (
          rows.map((b) => {
            const upd = updatedLabel(b.updatedAt);
            const archs = [...new Set(b.providers.filter((p) => p.name === provider).map((p) => p.architecture).filter(Boolean))];
            return (
              <Row
                key={b.tag}
                title={
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="selectable truncate">{b.tag}</span>
                    {b.version && (
                      <span className="shrink-0 rounded-[4px] border border-card-stroke bg-card-secondary px-1.5 text-[11px] font-normal text-fg2">
                        v{b.version}
                      </span>
                    )}
                  </span>
                }
                subtitle={b.description || "No description"}
                meta={
                  <>
                    {compact.format(b.downloads)} downloads
                    {upd && (
                      <>
                        {" · "}
                        <span className={clsx(upd.stale && "text-caution")}>{upd.text}</span>
                      </>
                    )}
                    {archs.length > 0 && ` · ${archs.join(", ")}`}
                  </>
                }
                actions={
                  <>
                    <IconButton
                      label="Open in the catalog"
                      size="sm"
                      icon={<Open16Regular />}
                      onClick={() => void api.openUrl(`https://portal.cloud.hashicorp.com/vagrant/discover/${b.tag}`).catch(() => {})}
                    />
                    {actions(b.tag)}
                  </>
                }
              />
            );
          })
        )}

        {results !== null && more && (
          <div className="flex justify-center p-3">
            <Button size="sm" disabled={loading} icon={loading ? <ProgressRing size={14} /> : undefined} onClick={() => void load(page + 1)}>
              Show more
            </Button>
          </div>
        )}
        {results !== null && loading && page === 1 && rows.length > 0 && (
          <div className="pointer-events-none sticky bottom-2 flex justify-center">
            <span className="rounded-full border border-flyout-stroke bg-flyout px-3 py-1 shadow-flyout">
              <ProgressRing size={14} />
            </span>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function Row({ title, subtitle, meta, actions }: { title: React.ReactNode; subtitle: React.ReactNode; meta: React.ReactNode; actions: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-divider px-4 py-2.5 last:border-b-0">
      <Box20Regular className="shrink-0 text-fg2" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-semibold">{title}</div>
        <div className="truncate text-[12px] text-fg2">{subtitle}</div>
        {meta && <div className="truncate text-[11px] text-fg3">{meta}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </div>
  );
}
