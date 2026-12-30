# Vagrantui

A fast, native-feeling Windows 11 app for [Vagrant](https://www.vagrantup.com/), built for the Hyper-V provider.
Point it at a folder that holds one sub-folder per machine and manage them all from one window.

Built with Tauri 2 (Rust) and React, styled after Windows 11 (Fluent design, Mica, your accent color).

## Features

- **Live status without waiting for Vagrant**: CPU, memory, uptime and IP are read straight from Hyper-V every
  couple of seconds, so the overview updates instantly.
- **Every Vagrant action** (up, halt, reload, provision, suspend, resume, destroy, validate) with live output,
  answers to prompts, and a task history that survives restarts.
- **Configure tab**: change box, hostname, processors, memory, dynamic memory, network switch, synced folder,
  nested virtualization and Hyper-V start/stop behavior with a form. Each change edits just the one line in the
  Vagrantfile (comments and formatting are kept), and you review a diff before saving.
- **Snapshots**: take, restore, rename and delete Hyper-V checkpoints, shown as a timeline with "Now".
- **Built-in terminal**: SSH into the machine, or a PowerShell in its folder, inside the app. Reconnecting
  takes well under a second.
- **VS Code over SSH** in one click (Remote-SSH extension), using the same SSH details.
- **Editor** (Monaco) for every file in the machine's folder, with Vagrantfile autocompletion, hover docs,
  snippets and a side-by-side diff; files edited elsewhere reload automatically.
- **Command palette** (Ctrl+Shift+P): every machine and action by keyboard.
- **Bulk actions**: select machines on the overview to start, stop, restart or snapshot them together.
- **Boxes**: search the public box catalog (provider filter, most downloaded or recently updated, stale boxes
  flagged) and download or start a new machine from a result; installed boxes with size and usage, update
  check, update, remove, prune old versions.
- **Cleanup**: finds Hyper-V VMs Vagrant created but no machine uses any more, and machines whose VM was deleted.
- **Notification-area icon** with every machine and quick actions; notifications when a long task finishes;
  optional start with Windows; automatic updates from GitHub Releases.

## Requirements

- Windows 10 or 11 (Mica needs Windows 11), WebView2 Runtime (built into Windows 11)
- Vagrant on PATH, Hyper-V, and your account in the **Hyper-V Administrators** group
- OpenSSH Client (an optional Windows feature, installed by default on Windows 11) for the terminal

## Develop

```powershell
npm install
npm run tauri dev
```

`cargo test` (in `src-tauri`) runs the Rust tests; `npm run typecheck` checks the UI.

## Release

The in-app updater only installs builds signed with the updater key. The key pair lives outside the repository:
`%USERPROFILE%\.tauri\vagrantui.key` (private, keep it safe) and `vagrantui.key.pub` (its public half is in
`src-tauri/tauri.conf.json`).

**From GitHub (recommended):** CI (`.github/workflows/ci.yml`) checks every push. To release, add the private key as the `TAURI_SIGNING_PRIVATE_KEY` repository secret once,
bump the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`, then push a tag:

```powershell
git tag v0.2.0
git push origin v0.2.0
```

`.github/workflows/release.yml` builds and publishes the release: the installer, the portable `.exe`, and the
signatures plus `latest.json` used by the in-app updater.

**Locally:** `npm run release` builds the installer, its `.sig` and `latest.json` in
`src-tauri\target\release\bundle\nsis`; upload all three to a GitHub release named `v<version>`.

The portable app is the single file `src-tauri\target\release\vagrantui.exe`. Settings are stored in
`%APPDATA%\dev.vagrantui.app`.

### Code signing

Builds are not Authenticode-signed, so Windows SmartScreen warns on first run ("More info → Run anyway").
To remove the warning you need a code-signing certificate, for example Azure Trusted Signing (about
US$10/month; check that it is offered to individuals in your country) or an OV/EV certificate from a
certificate authority, configured through `bundle.windows.signCommand` in `tauri.conf.json`.
