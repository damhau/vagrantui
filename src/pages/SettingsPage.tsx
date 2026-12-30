import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { disable as disableAutostart, enable as enableAutostart, isEnabled as autostartEnabled } from "@tauri-apps/plugin-autostart";
import {
  Alert20Regular,
  ArrowDownload20Regular,
  ArrowSync20Regular,
  Color20Regular,
  Delete20Regular,
  DarkTheme20Regular,
  FolderAdd20Regular,
  Folder20Regular,
  Info20Regular,
  PanelLeftContract20Regular,
  Power20Regular,
  Server20Regular,
  Timer20Regular,
  WindowConsole20Regular,
} from "@fluentui/react-icons";
import { Page } from "../components/Page";
import { Button, IconButton, ProgressRing, SectionTitle, Select, SettingsGroup, SettingsRow, Toggle } from "../components/ui";
import { api, errorMessage, isTauri } from "../lib/api";
import type { Settings, ThemeSetting } from "../lib/types";
import { checkForUpdate, getUpdateState, installUpdate, onUpdateState, type UpdateState } from "../lib/updates";
import { useApp } from "../store";

export function SettingsPage() {
  const settings = useApp((s) => s.settings);
  const update = useApp((s) => s.updateSettings);
  const toast = useApp((s) => s.toast);
  const envs = useApp((s) => s.envs);
  const vmsLoaded = useApp((s) => s.vmsLoaded);
  const hypervError = useApp((s) => s.hypervError);
  const vmCount = useApp((s) => Object.keys(s.vms).length);
  const [version, setVersion] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState("");
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [upd, setUpd] = useState<UpdateState>(getUpdateState());

  useEffect(() => {
    void api.vagrantVersion().then(setVersion).catch(() => setVersion("not found"));
    if (!isTauri) return;
    void getVersion().then(setAppVersion);
    void autostartEnabled().then(setAutostart).catch(() => setAutostart(false));
    return onUpdateState(setUpd);
  }, []);

  if (!settings) return null;

  const addRoot = async () => {
    const dir = await openDialog({ directory: true, title: "Add a folder that holds Vagrant machines" });
    if (typeof dir === "string" && !settings.roots.includes(dir)) await update({ roots: [...settings.roots, dir] });
  };

  const setStartup = async (on: boolean) => {
    try {
      if (on) await enableAutostart();
      else await disableAutostart();
      setAutostart(await autostartEnabled());
    } catch (e) {
      toast({ tone: "critical", title: "Could not change the startup setting", body: errorMessage(e) });
    }
  };

  const updateDescription =
    upd.kind === "checking"
      ? "Checking…"
      : upd.kind === "none"
        ? "You have the latest version"
        : upd.kind === "available"
          ? `Version ${upd.version} is ready to install`
          : upd.kind === "downloading"
            ? `Downloading${upd.percent !== null ? ` ${upd.percent}%` : "…"}`
            : upd.kind === "error"
              ? `Could not check: ${upd.message}`
              : "Updates come from GitHub releases";

  return (
    <Page title="Settings">
      <SectionTitle
        trailing={
          <Button size="sm" icon={<FolderAdd20Regular />} onClick={() => void addRoot()}>
            Add folder
          </Button>
        }
      >
        Workspace folders
      </SectionTitle>
      <SettingsGroup>
        {settings.roots.length === 0 && (
          <SettingsRow icon={<Folder20Regular />} title="No folder yet" description="Add the folder that contains one sub-folder per machine." />
        )}
        {settings.roots.map((root) => (
          <SettingsRow
            key={root}
            icon={<Folder20Regular />}
            title={<span className="selectable">{root}</span>}
            description={`${envs.filter((e) => e.root === root).length} machines · changes on disk show up instantly`}
          >
            <IconButton label="Remove folder" icon={<Delete20Regular />} onClick={() => void update({ roots: settings.roots.filter((r) => r !== root) })} />
          </SettingsRow>
        ))}
      </SettingsGroup>

      <SectionTitle>Appearance</SectionTitle>
      <SettingsGroup>
        <SettingsRow icon={<DarkTheme20Regular />} title="App theme" description="Mica follows the theme you pick">
          <Select value={settings.theme} onChange={(e) => void update({ theme: e.target.value as ThemeSetting })} className="w-56">
            <option value="system">Use system setting</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </Select>
        </SettingsRow>
        <SettingsRow icon={<Color20Regular />} title="Windows accent color" description="Use the accent color from Personalization">
          <Toggle checked={settings.useSystemAccent} onChange={(v) => void update({ useSystemAccent: v })} label={settings.useSystemAccent ? "On" : "Off"} />
        </SettingsRow>
      </SettingsGroup>

      <SectionTitle>Behavior</SectionTitle>
      <SettingsGroup>
        <SettingsRow icon={<WindowConsole20Regular />} title="Terminal for SSH" description="Where the SSH button opens a session">
          <Select value={settings.terminal} onChange={(e) => void update({ terminal: e.target.value as Settings["terminal"] })} className="w-56">
            <option value="builtin">Terminal tab in Vagrantui</option>
            <option value="wt">Windows Terminal</option>
            <option value="cmd">Command Prompt</option>
          </Select>
        </SettingsRow>
        <SettingsRow icon={<PanelLeftContract20Regular />} title="Keep running in the notification area" description="The close button hides the window; quit from the tray icon">
          <Toggle checked={settings.closeToTray} onChange={(v) => void update({ closeToTray: v })} label={settings.closeToTray ? "On" : "Off"} />
        </SettingsRow>
        <SettingsRow icon={<Power20Regular />} title="Start with Windows" description="Opens in the notification area when you sign in">
          {autostart === null ? (
            <ProgressRing size={16} />
          ) : (
            <Toggle checked={autostart} onChange={(v) => void setStartup(v)} label={autostart ? "On" : "Off"} />
          )}
        </SettingsRow>
        <SettingsRow icon={<Alert20Regular />} title="Notifications" description="Tell me when a task finishes while Vagrantui is in the background">
          <Toggle checked={settings.notifications} onChange={(v) => void update({ notifications: v })} label={settings.notifications ? "On" : "Off"} />
        </SettingsRow>
        <SettingsRow icon={<Timer20Regular />} title="Status refresh" description="How often live Hyper-V data is read">
          <Select value={settings.pollIntervalMs} onChange={(e) => void update({ pollIntervalMs: Number(e.target.value) })} className="w-56">
            <option value={1000}>Every second</option>
            <option value={2000}>Every 2 seconds</option>
            <option value={5000}>Every 5 seconds</option>
            <option value={10000}>Every 10 seconds</option>
          </Select>
        </SettingsRow>
      </SettingsGroup>

      <SectionTitle>Updates</SectionTitle>
      <SettingsGroup>
        <SettingsRow icon={<ArrowDownload20Regular />} title="Vagrantui updates" description={updateDescription}>
          {upd.kind === "available" ? (
            <Button variant="accent" onClick={() => void installUpdate()}>
              Install and restart
            </Button>
          ) : (
            <Button
              icon={upd.kind === "checking" || upd.kind === "downloading" ? <ProgressRing size={16} /> : undefined}
              disabled={upd.kind === "checking" || upd.kind === "downloading"}
              onClick={() => void checkForUpdate()}
            >
              Check now
            </Button>
          )}
        </SettingsRow>
        <SettingsRow icon={<ArrowSync20Regular />} title="Check automatically" description="A quick check a few seconds after start">
          <Toggle checked={settings.checkUpdates} onChange={(v) => void update({ checkUpdates: v })} label={settings.checkUpdates ? "On" : "Off"} />
        </SettingsRow>
      </SettingsGroup>

      <SectionTitle>About</SectionTitle>
      <SettingsGroup>
        <SettingsRow icon={<Info20Regular />} title="Vagrantui" description="A fast Windows 11 UI for Vagrant">
          {appVersion || "…"}
        </SettingsRow>
        <SettingsRow icon={<ArrowSync20Regular />} title="Vagrant">
          {version ?? "…"}
        </SettingsRow>
        <SettingsRow icon={<Server20Regular />} title="Hyper-V" description={hypervError ?? (vmsLoaded ? `${vmCount} virtual machines on this PC` : "Connecting…")}>
          {hypervError ? "Unavailable" : vmsLoaded ? "Connected" : "…"}
        </SettingsRow>
      </SettingsGroup>
    </Page>
  );
}
