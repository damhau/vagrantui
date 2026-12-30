import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { CommandPalette } from "./components/CommandPalette";
import { Sidebar } from "./components/Sidebar";
import { TitleBar, inTerminal, isEditable } from "./components/TitleBar";
import { Toasts } from "./components/Toasts";
import { api, isTauri } from "./lib/api";
import { primaryAction, type ActionId } from "./lib/actions";
import { openSsh, openVsCodeRemote } from "./lib/launch";
import { envStatus, STATE_LABEL } from "./lib/machine";
import type { FsChanged, TrayMachine } from "./lib/types";
import { checkForUpdate } from "./lib/updates";
import { BoxesPage } from "./pages/BoxesPage";
import { CleanupPage } from "./pages/CleanupPage";
import { EnvironmentPage } from "./pages/EnvironmentPage";
import { NewMachinePage } from "./pages/NewMachinePage";
import { OverviewPage } from "./pages/OverviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { useApp } from "./store";

const ACCENT_VARS = ["--accent-l3", "--accent-l2", "--accent-l1", "--accent-base", "--accent-d1", "--accent-d2", "--accent-d3"];

export function App() {
  const init = useApp((s) => s.init);
  const settings = useApp((s) => s.settings);
  const view = useApp((s) => s.view);
  const envs = useApp((s) => s.envs);
  const rescan = useApp((s) => s.rescan);
  const pollHyperV = useApp((s) => s.pollHyperV);
  const busy = useApp((s) => s.jobOrder.some((id) => s.jobs[id]?.status === "running"));

  useEffect(() => {
    void init();
    void import("./pages/FilesPanel"); // warm the editor chunk in the background
  }, [init]);

  // Theme: data-theme drives our tokens; the window theme drives Mica.
  const theme = settings?.theme ?? "system";
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && mq.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    mq.addEventListener("change", apply);
    if (isTauri) void getCurrentWindow().setTheme(theme === "system" ? null : theme);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  // Windows accent colour, refreshed whenever the window regains focus.
  const useAccent = settings?.useSystemAccent ?? false;
  useEffect(() => {
    const root = document.documentElement;
    if (!isTauri || !useAccent) {
      ACCENT_VARS.forEach((v) => root.style.removeProperty(v));
      return;
    }
    const load = () =>
      api
        .systemAccent()
        .then((palette) => palette.forEach((c, i) => ACCENT_VARS[i] && root.style.setProperty(ACCENT_VARS[i], c)))
        .catch(() => {});
    void load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [useAccent]);

  // Live status: poll Hyper-V (faster while a task runs). While the window is
  // hidden in the tray, keep a slow pace so the tray menu stays accurate.
  const interval = settings?.pollIntervalMs ?? 2000;
  const lastPoll = useRef(0);
  useEffect(() => {
    if (!isTauri || !settings) return;
    const tick = () => {
      const hidden = document.visibilityState !== "visible";
      if (hidden && Date.now() - lastPoll.current < 10_000) return;
      lastPoll.current = Date.now();
      void pollHyperV();
    };
    const id = window.setInterval(tick, busy ? Math.min(1000, interval) : interval);
    return () => window.clearInterval(id);
  }, [interval, busy, !!settings, pollHyperV]);

  useEffect(() => {
    const onFocus = () => void rescan();
    const onKey = (e: KeyboardEvent) => {
      if (inTerminal(e.target)) return;
      if (e.key === "F5" || (e.ctrlKey && e.key === "r")) {
        e.preventDefault(); // no accidental WebView reloads
        void rescan();
        void pollHyperV();
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      if (import.meta.env.PROD && !isEditable(e.target) && !inTerminal(e.target)) e.preventDefault();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKey);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, [rescan, pollHyperV]);

  // Changes made outside the app (editor, git, vagrant in a terminal).
  useEffect(() => {
    if (!isTauri) return;
    const un = listen<FsChanged>("fs-changed", (e) => useApp.getState().onFsChanged(e.payload));
    return () => void un.then((f) => f());
  }, []);

  useTray();
  useCloseToTray();

  // Look for a new version a little after start-up.
  const checkUpdates = settings?.checkUpdates;
  useEffect(() => {
    if (!isTauri || !checkUpdates || import.meta.env.DEV) return;
    const id = window.setTimeout(() => void checkForUpdate({ silent: true }), 8000);
    return () => window.clearTimeout(id);
  }, [checkUpdates]);

  const env = view.kind === "env" ? envs.find((e) => e.id === view.id) : undefined;

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="min-w-0 flex-1 overflow-hidden rounded-tl-lg border-t border-l border-layer-stroke bg-layer">
          {view.kind === "overview" && <OverviewPage />}
          {view.kind === "env" && (env ? <EnvironmentPage key={env.id} env={env} /> : <OverviewPage />)}
          {view.kind === "new" && <NewMachinePage key={view.box ?? ""} />}
          {view.kind === "boxes" && <BoxesPage />}
          {view.kind === "cleanup" && <CleanupPage />}
          {view.kind === "settings" && <SettingsPage />}
        </main>
      </div>
      <Toasts />
      <CommandPalette />
    </div>
  );
}

/** Keeps the tray menu in sync with machine states and handles its clicks. */
function useTray() {
  const envs = useApp((s) => s.envs);
  const vms = useApp((s) => s.vms);
  const vmsLoaded = useApp((s) => s.vmsLoaded);
  const vagrantStates = useApp((s) => s.vagrantStates);
  const runningJobs = useApp((s) => s.jobOrder.filter((id) => s.jobs[id]?.status === "running").map((id) => s.jobs[id].envId).join("|"));
  const last = useRef("");

  useEffect(() => {
    if (!isTauri) return;
    const busyEnvs = new Set(runningJobs.split("|"));
    const machines: TrayMachine[] = envs.map((env) => {
      const st = envStatus(env, { vms, vmsLoaded, vagrantStates });
      const busy = busyEnvs.has(env.id) || st.state === "transition";
      return {
        id: env.id,
        name: env.name,
        label: busy ? "Working…" : STATE_LABEL[st.state],
        running: st.state === "running",
        canStart: primaryAction(st.state) !== null && st.state !== "running",
        busy,
      };
    });
    const sig = JSON.stringify(machines);
    if (sig === last.current) return;
    last.current = sig;
    void api.updateTray(machines).catch(() => {});
  }, [envs, vms, vmsLoaded, vagrantStates, runningJobs]);

  useEffect(() => {
    if (!isTauri) return;
    const un = listen<{ action: string; envId: string | null }>("tray-action", ({ payload }) => {
      const s = useApp.getState();
      const statusOf = (id: string) => {
        const env = s.envs.find((e) => e.id === id);
        return env ? { env, st: envStatus(env, s) } : null;
      };
      if (payload.action === "all-up" || payload.action === "all-halt") {
        for (const env of s.envs) {
          const st = envStatus(env, s);
          if (payload.action === "all-halt" && st.state === "running") void s.runAction(env, "halt");
          if (payload.action === "all-up" && (st.state === "off" || st.state === "saved" || st.state === "paused"))
            void s.runAction(env, primaryAction(st.state) ?? "up");
        }
        return;
      }
      const target = payload.envId ? statusOf(payload.envId) : null;
      if (!target) return;
      const { env, st } = target;
      switch (payload.action) {
        case "show":
          s.navigate({ kind: "env", id: env.id });
          break;
        case "ssh":
          if ((s.settings?.terminal ?? "builtin") === "builtin") void getCurrentWindow().show().then(() => getCurrentWindow().setFocus());
          void openSsh(env);
          break;
        case "code":
          void openVsCodeRemote(env);
          break;
        case "up":
          void s.runAction(env, (primaryAction(st.state) ?? "up") as ActionId);
          break;
        case "halt":
        case "reload":
          void s.runAction(env, payload.action);
          break;
      }
    });
    return () => void un.then((f) => f());
  }, []);
}

/** The close button hides to the notification area (configurable). */
function useCloseToTray() {
  useEffect(() => {
    if (!isTauri) return;
    const win = getCurrentWindow();
    const un = win.onCloseRequested(async (e) => {
      const s = useApp.getState();
      if (!s.settings?.closeToTray) return;
      e.preventDefault();
      await win.hide();
      if (!s.settings.trayHintShown) {
        try {
          sendNotification({
            title: "Vagrantui is still running",
            body: "Your machines keep running. Open Vagrantui from the notification area, or quit it there.",
          });
        } catch {
          /* ignore */
        }
        void s.updateSettings({ trayHintShown: true });
      }
    });
    return () => void un.then((f) => f());
  }, []);
}
