import { useEffect, useReducer, useRef } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import {
  ArrowClockwise20Regular,
  Broom20Regular,
  Dismiss20Regular,
  Open20Regular,
  PlugDisconnected20Regular,
  WindowConsole20Regular,
} from "@fluentui/react-icons";
import { Button, Card, EmptyState, IconButton, StatusBadge } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { ensureSsh } from "../lib/launch";
import type { MachineStatus } from "../lib/machine";
import type { Environment } from "../lib/types";
import { useApp } from "../store";

type Kind = "ssh" | "powershell";
type State = "connecting" | "connected" | "exited";

interface Session {
  envId: string;
  kind: Kind;
  state: State;
  term: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
  ptyId: string | null;
  /** A session was started at least once. */
  used: boolean;
  title: string;
  listeners: Set<() => void>;
}

/** One live terminal per machine, kept while you move around the app. */
const sessions = new Map<string, Session>();
if (import.meta.env.DEV) (window as unknown as { __terms: unknown }).__terms = sessions;

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Opaque on purpose: the WebGL renderer draws transparency as black. */
const TERM_BG = { light: "#fbfbfb", dark: "#1c1c1c" };

function theme(): ITheme {
  const dark = document.documentElement.dataset.theme === "dark";
  const accent = cssVar("--accent") || (dark ? "#4cc2ff" : "#005fb8");
  return dark
    ? {
        background: TERM_BG.dark,
        foreground: "#e6e6e6",
        cursor: accent,
        cursorAccent: "#1c1c1c",
        selectionBackground: "#4cc2ff55",
        black: "#0c0c0c", red: "#f16c7a", green: "#6ccb5f", yellow: "#f9d65c", blue: "#4cc2ff", magenta: "#c79bff", cyan: "#61d6d6", white: "#cccccc",
        brightBlack: "#767676", brightRed: "#ff99a4", brightGreen: "#9ae58c", brightYellow: "#fce100", brightBlue: "#99ebff", brightMagenta: "#e0c2ff", brightCyan: "#a6f0f0", brightWhite: "#f2f2f2",
      }
    : {
        background: TERM_BG.light,
        foreground: "#1b1b1b",
        cursor: accent,
        cursorAccent: "#ffffff",
        selectionBackground: "#005fb833",
        black: "#1b1b1b", red: "#c42b1c", green: "#0f7b0f", yellow: "#9d5d00", blue: "#005fb8", magenta: "#7a3cf0", cyan: "#00777a", white: "#6b6b6b",
        brightBlack: "#5d5d5d", brightRed: "#d13438", brightGreen: "#107c10", brightYellow: "#b36b00", brightBlue: "#0067c0", brightMagenta: "#8e5cf0", brightCyan: "#038387", brightWhite: "#1b1b1b",
      };
}

function notify(s: Session) {
  s.listeners.forEach((f) => f());
}

function createSession(envId: string): Session {
  const el = document.createElement("div");
  el.className = "absolute inset-0";
  const term = new Terminal({

    fontFamily: "'Cascadia Mono', 'Cascadia Code', Consolas, monospace",
    fontSize: 13,
    lineHeight: 1.15,
    cursorBlink: true,
    cursorStyle: "bar",
    scrollback: 10000,
    theme: theme(),
    allowProposedApi: true,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const s: Session = { envId, kind: "ssh", state: "exited", term, fit, el, ptyId: null, used: false, title: "", listeners: new Set() };

  // Windows Terminal-style clipboard: Ctrl+C copies a selection, Ctrl+V pastes.
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    const key = e.key.toLowerCase();
    if (e.ctrlKey && (key === "c" && (e.shiftKey || term.hasSelection()))) {
      void navigator.clipboard.writeText(term.getSelection());
      term.clearSelection();
      return false;
    }
    if (e.ctrlKey && key === "v") {
      void navigator.clipboard.readText().then((t) => t && term.paste(t));
      return false;
    }
    return true;
  });
  term.onData((d) => {
    if (s.state === "exited") {
      if (d === "\r") void connect(s, s.kind);
      return;
    }
    if (s.ptyId) void api.ptyWrite(s.ptyId, d).catch(() => {});
  });
  term.onResize(({ cols, rows }) => {
    if (s.ptyId) void api.ptyResize(s.ptyId, cols, rows).catch(() => {});
  });
  sessions.set(envId, s);
  return s;
}

const dim = (t: string) => `\x1b[2m${t}\x1b[0m`;

async function connect(s: Session, kind: Kind) {
  const env = useApp.getState().envs.find((e) => e.id === s.envId);
  if (!env) return;
  if (s.ptyId) void api.ptyClose(s.ptyId).catch(() => {});
  s.kind = kind;
  s.used = true;
  s.state = "connecting";
  s.title = kind === "ssh" ? `ssh ${env.name}` : `PowerShell · ${env.path}`;
  if (s.term.buffer.active.cursorX > 0) s.term.write("\r\n");
  notify(s);

  let program: "ssh" | "powershell";
  let args: string[];
  if (kind === "ssh") {
    s.term.write(dim(`Connecting to ${env.name}…\r\n`));
    try {
      const target = await ensureSsh(env);
      program = "ssh";
      args = [target.alias, "-o", "ServerAliveInterval=30"];
    } catch (e) {
      s.term.write(`\x1b[31m${errorMessage(e).replace(/\n/g, "\r\n")}\x1b[0m\r\n`);
      s.term.write(dim("Press Enter to try again.\r\n"));
      s.state = "exited";
      notify(s);
      return;
    }
  } else {
    program = "powershell";
    args = ["-NoLogo"];
  }

  const id = crypto.randomUUID();
  s.ptyId = id;
  try {
    s.fit.fit();
  } catch {
    /* not attached yet */
  }
  try {
    await api.ptyOpen(id, env.path, program, args, s.term.cols, s.term.rows, (ev) => {
      if (s.ptyId !== id) return;
      if (ev.event === "output") {
        if (s.state === "connecting") {
          s.state = "connected";
          notify(s);
        }
        s.term.write(ev.data.text);
      } else {
        s.state = "exited";
        s.ptyId = null;
        s.term.write(dim(`\r\n[${kind === "ssh" ? "Connection closed" : "Session ended"}${ev.data.code ? ` (code ${ev.data.code})` : ""}. Press Enter to reconnect.]\r\n`));
        notify(s);
      }
    });
  } catch (e) {
    s.ptyId = null;
    s.state = "exited";
    s.term.write(`\x1b[31m${errorMessage(e)}\x1b[0m\r\n`);
    notify(s);
  }
}

function close(s: Session) {
  if (s.ptyId) void api.ptyClose(s.ptyId).catch(() => {});
}

export default function TerminalPanel({ env, status }: { env: Environment; status: MachineStatus }) {
  const host = useRef<HTMLDivElement>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const running = status.state === "running";
  let s = sessions.get(env.id);

  // Attach this machine's terminal (creating it, and connecting over SSH when
  // the machine runs, the first time).
  useEffect(() => {
    const session = sessions.get(env.id) ?? createSession(env.id);
    session.listeners.add(rerender);
    const container = host.current!;
    container.appendChild(session.el);
    if (!session.term.element) {
      session.term.open(session.el);
      try {
        session.term.loadAddon(new WebglAddon());
      } catch {
        /* DOM renderer fallback */
      }
    }
    const ro = new ResizeObserver(() => {
      try {
        session.fit.fit();
      } catch {
        /* hidden */
      }
    });
    ro.observe(container);
    session.fit.fit();
    session.term.focus();
    if (!session.used && running) void connect(session, "ssh");
    rerender();

    const mo = new MutationObserver(() => (session.term.options.theme = theme()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    return () => {
      ro.disconnect();
      mo.disconnect();
      session.listeners.delete(rerender);
      session.el.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.id]);

  s = sessions.get(env.id);
  const state = s?.state ?? "exited";
  const fresh = !s || !s.used;

  return (
    <div className="animate-page flex h-full flex-col px-10 pt-5 pb-6">
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-divider pr-2 pl-4">
          <WindowConsole20Regular className="shrink-0 text-fg2" />
          <span className="truncate font-mono text-[13px] font-semibold">{s?.title || `ssh ${env.name}`}</span>
          {state === "connected" ? (
            <StatusBadge tone="success" label="Connected" />
          ) : state === "connecting" ? (
            <StatusBadge tone="accent" label="Connecting" busy />
          ) : (
            !fresh && <StatusBadge tone="neutral" label="Disconnected" />
          )}
          <div className="flex-1" />
          <Button size="sm" variant="subtle" icon={<WindowConsole20Regular />} disabled={!running} onClick={() => s && void connect(s, "ssh")}>
            {s?.kind === "ssh" && state !== "exited" ? "Reconnect" : "SSH"}
          </Button>
          <Button size="sm" variant="subtle" icon={<ArrowClockwise20Regular />} onClick={() => s && void connect(s, "powershell")}>
            PowerShell here
          </Button>
          <IconButton label="Clear" size="sm" icon={<Broom20Regular />} onClick={() => s?.term.clear()} />
          <IconButton
            label="Open in Windows Terminal"
            size="sm"
            icon={<Open20Regular />}
            disabled={!running}
            onClick={() => void api.openSsh(env.path, `ssh ${env.name}`, "wt", env.machines.length > 1 ? env.machines[0].name : undefined)}
          />
          {state !== "exited" && <IconButton label="Disconnect" size="sm" icon={<Dismiss20Regular />} onClick={() => s && close(s)} />}
        </div>
        <div className="relative min-h-0 flex-1 bg-[#fbfbfb] dark:bg-[#1c1c1c]">
          <div ref={host} className="absolute inset-0 m-3 mr-1" />
          {fresh && !running && (
            <div className="absolute inset-0 flex items-center justify-center bg-card">
              <EmptyState
                icon={<PlugDisconnected20Regular />}
                title="The machine isn't running"
                actions={
                  <Button icon={<ArrowClockwise20Regular />} onClick={() => s && void connect(s, "powershell")}>
                    PowerShell in this folder
                  </Button>
                }
              >
                Start it to open an SSH session here, or use a local PowerShell in its folder.
              </EmptyState>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
