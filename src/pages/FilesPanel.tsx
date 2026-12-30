import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowClockwise20Regular,
  ArrowUndo20Regular,
  BranchCompare20Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Document20Regular,
  DocumentCheckmark20Regular,
  Folder20Regular,
  FolderOpen20Regular,
  Save20Regular,
  Wrench20Regular,
} from "@fluentui/react-icons";
import { Button, Card, EmptyState, IconButton, InfoBar } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import type { MachineStatus } from "../lib/machine";
import { applyMonacoTheme, languageFor, monaco, setupMonaco } from "../lib/monaco";
import type { Environment, FileEntry } from "../lib/types";
import { setFileDirty } from "../lib/editorState";
import { useApp } from "../store";

/** Content last read from / written to disk, per path. Survives tab switches. */
const onDisk = new Map<string, string>();

const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;
/** Windows paths are case-insensitive (and Monaco lowercases drive letters). */
const k = (p: string) => p.toLowerCase();

export default function FilesPanel({ env, status }: { env: Environment; status: MachineStatus }) {
  const runAction = useApp((s) => s.runAction);
  const rescan = useApp((s) => s.rescan);
  const toast = useApp((s) => s.toast);

  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [active, setActive] = useState(env.vagrantfile);
  const [dirty, setDirty] = useState<Set<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [savedHint, setSavedHint] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [compare, setCompare] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const diffHost = useRef<HTMLDivElement>(null);
  const lastFs = useApp((s) => s.lastFsChange);

  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const statusRef = useRef(status);
  statusRef.current = status;

  const loadFiles = useCallback(
    () =>
      api
        .listFiles(env.path)
        .then(setFiles)
        .catch((e) => setError(errorMessage(e))),
    [env.path],
  );
  useEffect(() => void loadFiles(), [loadFiles]);

  const markDirty = useCallback((path: string, isDirty: boolean) => {
    setFileDirty(path, isDirty);
    setDirty((prev) => {
      if (prev.has(path) === isDirty) return prev;
      const next = new Set(prev);
      if (isDirty) next.add(path);
      else next.delete(path);
      return next;
    });
  }, []);

  const save = useCallback(async () => {
    const model = editor.current?.getModel();
    if (!model) return;
    const path = activeRef.current;
    const content = model.getValue();
    try {
      await api.writeTextFile(path, content);
      onDisk.set(k(path), content);
      markDirty(k(path), false);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1800);
      if (path.toLowerCase() === env.vagrantfile.toLowerCase()) {
        void rescan();
        if (statusRef.current.state === "running") setSavedHint(true);
      }
    } catch (e) {
      toast({ tone: "critical", title: `Could not save ${basename(path)}`, body: errorMessage(e) });
    }
  }, [env.vagrantfile, markDirty, rescan, toast]);
  const saveRef = useRef(save);
  saveRef.current = save;

  // One editor instance; models are cached per file so undo history survives.
  useEffect(() => {
    setupMonaco();
    const ed = monaco.editor.create(host.current!, {
      model: null,
      automaticLayout: true,
      fontFamily: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
      fontLigatures: true,
      fontSize: 13,
      lineHeight: 20,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      cursorBlinking: "smooth",
      cursorSmoothCaretAnimation: "on",
      padding: { top: 12, bottom: 12 },
      renderLineHighlight: "line",
      tabSize: 2,
      insertSpaces: true,
      bracketPairColorization: { enabled: true },
      stickyScroll: { enabled: false },
      overviewRulerBorder: false,
      hideCursorInOverviewRuler: true,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      fixedOverflowWidgets: true,
    });
    editor.current = ed;
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void saveRef.current());
    const sub = ed.onDidChangeModelContent(() => {
      const m = ed.getModel();
      if (m) markDirty(k(activeRef.current), m.getValue() !== onDisk.get(k(activeRef.current)));
    });

    // Restore dirty markers for files edited before the tab was left.
    for (const m of monaco.editor.getModels()) {
      const p = k(m.uri.fsPath);
      if (onDisk.has(p) && m.getValue() !== onDisk.get(p)) markDirty(p, true);
    }

    const observer = new MutationObserver(() => applyMonacoTheme());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    return () => {
      sub.dispose();
      observer.disconnect();
      ed.dispose();
      editor.current = null;
    };
  }, [markDirty]);

  // Open the selected file (re-reading it from disk unless it has unsaved edits).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const uri = monaco.Uri.file(active);
      let model = monaco.editor.getModel(uri);
      const hasEdits = !!model && onDisk.has(k(active)) && model.getValue() !== onDisk.get(k(active));
      if (!hasEdits) {
        try {
          const content = await api.readTextFile(active);
          if (cancelled) return;
          onDisk.set(k(active), content);
          if (!model) model = monaco.editor.createModel(content, languageFor(basename(active)), uri);
          else if (model.getValue() !== content) model.setValue(content);
        } catch (e) {
          if (!cancelled) {
            setError(errorMessage(e));
            editor.current?.setModel(null);
          }
          return;
        }
      }
      setError(null);
      editor.current?.setModel(model);
      editor.current?.focus();
    })();
    return () => {
      cancelled = true;
    };
  }, [active]);

  // Side-by-side comparison with the version on disk.
  useEffect(() => {
    if (!compare || !diffHost.current) return;
    const modified = monaco.editor.getModels().find((m) => k(m.uri.fsPath) === k(active));
    if (!modified) return;
    const original = monaco.editor.createModel(onDisk.get(k(active)) ?? "", modified.getLanguageId());
    const diff = monaco.editor.createDiffEditor(diffHost.current, {
      automaticLayout: true,
      fontFamily: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
      fontSize: 13,
      lineHeight: 20,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderSideBySide: true,
      originalEditable: false,
      renderOverviewRuler: false,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
    });
    diff.setModel({ original, modified });
    diff.getModifiedEditor().addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void saveRef.current());
    return () => {
      diff.dispose();
      original.dispose();
    };
  }, [compare, active]);

  // Files changed outside the app: refresh the list, reload clean files,
  // and ask before touching a file with unsaved edits.
  useEffect(() => {
    if (!lastFs) return;
    if (lastFs.rescan || lastFs.envs.includes(env.id)) void loadFiles();
    for (const p of lastFs.paths) {
      const key = k(p);
      const model = monaco.editor.getModels().find((m) => k(m.uri.fsPath) === key);
      if (!model || !onDisk.has(key)) continue;
      void api
        .readTextFile(p)
        .then((content) => {
          const before = onDisk.get(key);
          if (content === before) return; // our own save
          const hadEdits = model.getValue() !== before;
          if (hadEdits) {
            if (key === k(activeRef.current)) setConflict(content);
            return;
          }
          onDisk.set(key, content);
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: content }], () => null);
          markDirty(key, false);
        })
        .catch(() => {});
    }
  }, [lastFs, env.id, loadFiles, markDirty]);

  useEffect(() => {
    setConflict(null);
    setCompare(false);
  }, [active]);

  // Ctrl+S also works when focus is in the file list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "s") {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const revert = () => {
    const m = editor.current?.getModel();
    const content = onDisk.get(k(active));
    if (m && content !== undefined) m.setValue(content);
  };

  const isDirty = dirty.has(k(active));
  const isVagrantfile = active.toLowerCase() === env.vagrantfile.toLowerCase();
  const activeRel = files?.find((f) => f.path === active)?.rel ?? basename(active);

  // Hide children of collapsed folders.
  const visible: FileEntry[] = [];
  const hidden: string[] = [];
  for (const f of files ?? []) {
    if (hidden.some((h) => f.rel.startsWith(`${h}/`))) continue;
    visible.push(f);
    if (f.isDir && collapsed.has(f.rel)) hidden.push(f.rel);
  }

  return (
    <div className="animate-page flex h-full gap-4 px-10 pt-5 pb-6">
      <Card className="flex w-60 shrink-0 flex-col overflow-hidden">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-divider pr-1.5 pl-4">
          <span className="text-[12px] font-semibold text-fg2">Files</span>
          <IconButton label="Refresh" size="sm" icon={<ArrowClockwise20Regular />} onClick={() => void loadFiles()} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {visible.map((f) => {
            const selected = f.path === active;
            const isCollapsed = collapsed.has(f.rel);
            return (
              <button
                key={f.path}
                onClick={() => {
                  if (f.isDir) {
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(f.rel)) next.delete(f.rel);
                      else next.add(f.rel);
                      return next;
                    });
                  } else {
                    setActive(f.path);
                  }
                }}
                className={clsx(
                  "relative flex h-8 w-full items-center gap-2 rounded-[4px] pr-2 text-left text-[13px] transition-colors",
                  selected ? "bg-subtle-hover" : "hover:bg-subtle-hover active:bg-subtle-pressed",
                )}
                style={{ paddingLeft: 8 + f.depth * 14 }}
                title={f.rel}
              >
                {selected && <span className="absolute top-1/2 left-0 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent" />}
                {f.isDir ? (
                  <>
                    {isCollapsed ? <ChevronRight16Regular className="shrink-0 text-fg2" /> : <ChevronDown16Regular className="shrink-0 text-fg2" />}
                    {isCollapsed ? <Folder20Regular className="size-4 shrink-0 text-caution" /> : <FolderOpen20Regular className="size-4 shrink-0 text-caution" />}
                  </>
                ) : f.name.toLowerCase() === "vagrantfile" ? (
                  <Wrench20Regular className="ml-6 size-4 shrink-0 text-accent" />
                ) : (
                  <Document20Regular className={clsx("size-4 shrink-0 text-fg2", f.depth === 0 && "ml-6")} />
                )}
                <span className={clsx("min-w-0 flex-1 truncate", selected && "font-semibold")}>{f.name}</span>
                {dirty.has(k(f.path)) && <span className="size-2 shrink-0 rounded-full bg-accent" title="Unsaved changes" />}
              </button>
            );
          })}
        </div>
      </Card>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {conflict !== null && (
          <InfoBar
            tone="caution"
            title={`${basename(active)} changed on disk.`}
            actions={
              <>
                <Button
                  size="sm"
                  onClick={() => {
                    const m = editor.current?.getModel();
                    onDisk.set(k(active), conflict);
                    if (m) m.pushEditOperations([], [{ range: m.getFullModelRange(), text: conflict }], () => null);
                    markDirty(k(active), false);
                    setConflict(null);
                  }}
                >
                  Load the new version
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    onDisk.set(k(active), conflict);
                    markDirty(k(active), true);
                    setConflict(null);
                  }}
                >
                  Keep my edits
                </Button>
              </>
            }
          >
            Another program saved it while you had unsaved edits.
          </InfoBar>
        )}
        {savedHint && (
          <InfoBar
            title="Vagrantfile saved."
            onClose={() => setSavedHint(false)}
            actions={
              <>
                <Button size="sm" variant="accent" onClick={() => { setSavedHint(false); void runAction(env, "reload", { focusOutput: true }); }}>
                  Restart
                </Button>
                <Button size="sm" onClick={() => { setSavedHint(false); void runAction(env, "reloadProvision", { focusOutput: true }); }}>
                  Restart and provision
                </Button>
              </>
            }
          >
            Restart the machine to apply your changes.
          </InfoBar>
        )}

        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-divider pr-2 pl-4">
            <span className="truncate font-mono text-[13px]">{activeRel}</span>
            {isDirty && <span className="size-2 shrink-0 rounded-full bg-accent" title="Unsaved changes" />}
            {justSaved && <span className="animate-pop text-[12px] text-success">Saved</span>}
            <div className="flex-1" />
            {isVagrantfile && (
              <Button size="sm" variant="subtle" icon={<DocumentCheckmark20Regular />} onClick={() => void runAction(env, "validate")}>
                Validate
              </Button>
            )}
            {(isDirty || compare) && (
              <Button
                size="sm"
                variant="subtle"
                icon={<BranchCompare20Regular />}
                className={clsx(compare && "bg-subtle-hover")}
                onClick={() => setCompare((c) => !c)}
              >
                {compare ? "Hide changes" : "Show changes"}
              </Button>
            )}
            {isDirty && (
              <Button size="sm" variant="subtle" icon={<ArrowUndo20Regular />} onClick={revert}>
                Revert
              </Button>
            )}
            <Button size="sm" variant="accent" icon={<Save20Regular />} disabled={!isDirty} onClick={() => void save()}>
              Save
            </Button>
          </div>
          <div className="monaco-host relative min-h-0 flex-1">
            <div ref={host} className={clsx("absolute inset-0", compare && "invisible")} />
            {compare && <div ref={diffHost} className="absolute inset-0" />}
            {error && (
              <div className="absolute inset-0 flex items-center justify-center bg-card">
                <EmptyState icon={<Document20Regular />} title="Can't open this file">
                  {error}
                </EmptyState>
              </div>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
