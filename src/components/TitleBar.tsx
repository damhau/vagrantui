import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Search16Regular } from "@fluentui/react-icons";
import { isTauri } from "../lib/api";
import { useApp } from "../store";
import { Kbd, TextField } from "./ui";

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const [active, setActive] = useState(true);
  const search = useApp((s) => s.search);
  const setSearch = useApp((s) => s.setSearch);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onFocus = () => setActive(true);
    const onBlur = () => setActive(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    const onKey = (e: KeyboardEvent) => {
      if (inTerminal(e.target)) return; // the shell owns every key
      const palette = (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "p") || (e.ctrlKey && !e.shiftKey && e.key === "p") || e.key === "F1";
      if (palette) {
        e.preventDefault();
        useApp.getState().setPaletteOpen(true);
        return;
      }
      if ((e.ctrlKey && (e.key === "k" || e.key === "f")) || (e.key === "/" && !isEditable(e.target))) {
        if (isEditable(e.target) && e.key !== "k") return;
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);

    let unlisten: (() => void) | undefined;
    if (isTauri) {
      const w = getCurrentWindow();
      void w.isMaximized().then(setMaximized);
      void w
        .onResized(() => void w.isMaximized().then(setMaximized))
        .then((u) => (unlisten = u));
    }
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKey);
      unlisten?.();
    };
  }, []);

  const win = isTauri ? getCurrentWindow() : null;

  return (
    <header data-tauri-drag-region className="relative flex h-12 shrink-0 items-center">
      <div data-tauri-drag-region className="flex w-[280px] shrink-0 items-center gap-3 pl-4">
        <img src="/logo.svg" alt="" className="size-[18px]" draggable={false} data-tauri-drag-region />
        <span
          data-tauri-drag-region
          className={clsx("text-[12px] leading-4 transition-colors", active ? "text-fg" : "text-fg3")}
        >
          Vagrantui
        </span>
      </div>

      <div data-tauri-drag-region className="flex min-w-0 flex-1 justify-center px-4">
        <TextField
          ref={inputRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setSearch("");
              e.currentTarget.blur();
            }
          }}
          placeholder="Search machines"
          spellCheck={false}
          className="w-full max-w-[420px]"
          leading={<Search16Regular />}
        />
        <button
          onClick={() => useApp.getState().setPaletteOpen(true)}
          title="All commands (Ctrl+Shift+P)"
          className="ml-2 flex h-8 shrink-0 items-center gap-2 rounded-[4px] px-2 text-[12px] text-fg2 transition-colors hover:bg-subtle-hover hover:text-fg"
        >
          Commands
          <Kbd>Ctrl+Shift+P</Kbd>
        </button>
      </div>

      {win ? (
        <div className={clsx("flex h-full shrink-0 self-start", !active && "text-fg3")}>
          <CaptionButton glyph={""} label="Minimize" onClick={() => void win.minimize()} />
          <CaptionButton
            glyph={maximized ? "" : ""}
            label={maximized ? "Restore" : "Maximize"}
            onClick={() => void win.toggleMaximize()}
          />
          <CaptionButton glyph={""} label="Close" close onClick={() => void win.close()} />
        </div>
      ) : (
        <div className="w-[138px]" />
      )}
    </header>
  );
}

function CaptionButton({ glyph, label, onClick, close }: { glyph: string; label: string; onClick: () => void; close?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className={clsx(
        "flex h-full w-[46px] items-center justify-center text-current transition-colors duration-75 outline-none",
        close
          ? "hover:bg-[#c42b1c] hover:text-white active:bg-[#c42b1c]/90"
          : "hover:bg-subtle-hover active:bg-subtle-pressed",
      )}
    >
      <span className="caption-glyph">{glyph}</span>
    </button>
  );
}

/** Focus is inside the built-in terminal (xterm.js). */
export function inTerminal(target: EventTarget | null): boolean {
  return !!(target as HTMLElement | null)?.closest?.(".xterm");
}

export function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.isContentEditable ||
    !!el.closest?.(".monaco-editor")
  );
}
