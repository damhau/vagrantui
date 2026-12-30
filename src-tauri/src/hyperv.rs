//! Live Hyper-V data through one long-lived, hidden PowerShell process.
//!
//! Starting `powershell.exe` and loading the Hyper-V module costs ~0.5-1 s, so
//! instead of one process per poll we keep a session open and feed it
//! single-line scripts over stdin. Each script is followed by a sentinel line
//! that marks the end of its output.

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;

use crate::util::{hidden_command, ps_quote};

const END: &str = "__VAGRANTUI_END__";
const ERR: &str = "__VAGRANTUI_ERR__";

enum ExecError {
    /// The script itself failed (e.g. Hyper-V not installed). Session is fine.
    Script(String),
    /// The PowerShell process died or stopped answering. Session must restart.
    Transport(String),
}

struct PsProc {
    child: Child,
    stdin: ChildStdin,
    lines: mpsc::Receiver<String>,
}

impl PsProc {
    fn spawn() -> Result<Self, String> {
        let mut child = hidden_command("powershell.exe")
            .args([
                "-NoProfile",
                "-NoLogo",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                "-",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to start PowerShell: {e}"))?;

        let stdout = child.stdout.take().ok_or("PowerShell has no stdout")?;
        let stdin = child.stdin.take().ok_or("PowerShell has no stdin")?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let line = String::from_utf8_lossy(&buf);
                        let line = line.trim_end_matches(['\r', '\n']).trim_start_matches('\u{feff}');
                        if tx.send(line.to_string()).is_err() {
                            break;
                        }
                    }
                }
            }
        });

        let mut p = PsProc { child, stdin, lines: rx };
        p.exec(
            "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; \
             $ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'",
            Duration::from_secs(15),
        )
        .map_err(|e| match e {
            ExecError::Script(m) | ExecError::Transport(m) => m,
        })?;
        Ok(p)
    }

    fn exec(&mut self, script: &str, timeout: Duration) -> Result<String, ExecError> {
        while self.lines.try_recv().is_ok() {}

        let one_line = script.replace(['\r', '\n'], " ");
        let wrapped = format!(
            "try {{ {one_line} }} catch {{ Write-Output ('{ERR}' + $_.Exception.Message) }}; Write-Output '{END}'\n"
        );
        self.stdin
            .write_all(wrapped.as_bytes())
            .and_then(|_| self.stdin.flush())
            .map_err(|e| ExecError::Transport(e.to_string()))?;

        let deadline = Instant::now() + timeout;
        let mut out = String::new();
        let mut script_err = None;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(remaining) {
                Ok(line) if line == END => break,
                Ok(line) => {
                    if let Some(msg) = line.strip_prefix(ERR) {
                        script_err = Some(msg.to_string());
                    } else {
                        out.push_str(&line);
                        out.push('\n');
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    return Err(ExecError::Transport("PowerShell did not answer in time".into()))
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(ExecError::Transport("PowerShell exited".into()))
                }
            }
        }
        match script_err {
            Some(e) => Err(ExecError::Script(e)),
            None => Ok(out),
        }
    }
}

impl Drop for PsProc {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

#[derive(Clone, Default)]
pub struct PsSession {
    inner: Arc<Mutex<Option<PsProc>>>,
}

impl PsSession {
    /// Runs a script, restarting the PowerShell process once if it died.
    pub fn run(&self, script: &str, timeout: Duration) -> Result<String, String> {
        let mut guard = self.inner.lock().map_err(|_| "PowerShell session poisoned")?;
        let mut last_err = String::new();
        for _ in 0..2 {
            if guard.is_none() {
                *guard = Some(PsProc::spawn()?);
            }
            match guard.as_mut().unwrap().exec(script, timeout) {
                Ok(out) => return Ok(out),
                Err(ExecError::Script(e)) => return Err(e),
                Err(ExecError::Transport(e)) => {
                    *guard = None;
                    last_err = e;
                }
            }
        }
        Err(last_err)
    }

    fn run_json<T: DeserializeOwned>(&self, script: &str, timeout: Duration) -> Result<T, String> {
        let out = self.run(script, timeout)?;
        let trimmed = out.trim();
        let json = if trimmed.is_empty() { "[]" } else { trimmed };
        serde_json::from_str(json).map_err(|e| format!("Unexpected PowerShell output: {e}"))
    }
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HyperVVm {
    pub id: String,
    pub name: String,
    pub state: String,
    pub status: String,
    pub cpu: u32,
    pub memory: u64,
    pub memory_demand: u64,
    pub uptime: u64,
    pub ips: Vec<String>,
    pub switch_name: String,
    pub processors: u32,
    pub generation: u32,
    /// Folder holding the VM configuration (Vagrant: `.vagrant\machines\<name>\hyperv`).
    pub path: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VmSwitch {
    pub name: String,
    pub kind: String,
}

/// The power state comes from WMI (always current); the cmdlets' own copy can
/// trail by a couple of seconds. Metrics and IPs still come from Get-VM.
const VMS_SCRIPT: &str = r#"$es = @{ 2 = 'Running'; 3 = 'Off'; 4 = 'Stopping'; 6 = 'Saved'; 9 = 'Paused'; 10 = 'Starting'; 11 = 'Reset'; 32768 = 'Paused'; 32769 = 'Saved'; 32770 = 'Starting'; 32773 = 'Saving'; 32774 = 'Stopping'; 32776 = 'Pausing'; 32777 = 'Resuming' }; $live = @{}; Get-CimInstance -Namespace root\virtualization\v2 -ClassName Msvm_ComputerSystem -Filter "Caption='Virtual Machine'" | ForEach-Object { $live[$_.Name.ToLower()] = $es[[int]$_.EnabledState] }; if ($null -eq $global:vnbAt) { $global:vnb = @{}; $global:vnbAt = [datetime]::MinValue }; ConvertTo-Json -Compress -Depth 4 -InputObject @(Get-VM | ForEach-Object { if ($live.Count -gt 0 -and -not $live.ContainsKey($_.Id.ToString())) { return }; $a = @($_.NetworkAdapters); $st = $live[$_.Id.ToString()]; $ips = @($a | ForEach-Object { $_.IPAddresses } | Where-Object { $_ }); if ($ips.Count -eq 0 -and $st -eq 'Running') { if (([datetime]::Now - $global:vnbAt).TotalSeconds -gt 20) { $global:vnb = @{}; Get-NetNeighbor -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.State -ne 'Unreachable' -and $_.State -ne 'Incomplete' -and $_.LinkLayerAddress } | ForEach-Object { $global:vnb[($_.LinkLayerAddress -replace '-', '').ToUpper()] = $_.IPAddress }; $global:vnbAt = [datetime]::Now }; $mac = [string]($a | Select-Object -First 1).MacAddress; if ($mac -and $global:vnb[$mac.ToUpper()]) { $ips = @($global:vnb[$mac.ToUpper()]) } }; [pscustomobject]@{ id = $_.Id.ToString(); name = $_.VMName; state = $(if ($st) { $st } else { $_.State.ToString() }); status = [string]$_.Status; cpu = [int]$_.CPUUsage; memory = [int64]$_.MemoryAssigned; memoryDemand = [int64]$_.MemoryDemand; uptime = [int64]$_.Uptime.TotalSeconds; ips = $ips; switchName = [string]($a | Select-Object -First 1).SwitchName; processors = [int]$_.ProcessorCount; generation = [int]$_.Generation; path = [string]$_.Path } })"#;

const SWITCHES_SCRIPT: &str = r#"ConvertTo-Json -Compress -InputObject @(Get-VMSwitch | ForEach-Object { [pscustomobject]@{ name = $_.Name; kind = $_.SwitchType.ToString() } })"#;

/// Windows accent palette (Light3, Light2, Light1, Base, Dark1, Dark2, Dark3).
const ACCENT_SCRIPT: &str = r#"$p = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Accent').AccentPalette; ConvertTo-Json -Compress -InputObject @(0..6 | ForEach-Object { '#{0:X2}{1:X2}{2:X2}' -f $p[$_*4], $p[$_*4+1], $p[$_*4+2] })"#;

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn hyperv_vms(ps: State<'_, PsSession>) -> Result<Vec<HyperVVm>, String> {
    let ps = ps.inner().clone();
    blocking(move || ps.run_json(VMS_SCRIPT, Duration::from_secs(20))).await
}

#[tauri::command]
pub async fn hyperv_switches(ps: State<'_, PsSession>) -> Result<Vec<VmSwitch>, String> {
    let ps = ps.inner().clone();
    blocking(move || ps.run_json(SWITCHES_SCRIPT, Duration::from_secs(20))).await
}

#[tauri::command]
pub async fn system_accent(ps: State<'_, PsSession>) -> Result<Vec<String>, String> {
    let ps = ps.inner().clone();
    blocking(move || ps.run_json(ACCENT_SCRIPT, Duration::from_secs(10))).await
}

/* ------------------------------------------------------------------ Details */

/// A second session for operations that change things (checkpoints, settings,
/// removal). They can take a while for VMs with lots of RAM, and must never
/// hold up the status polling done on the main session.
#[derive(Clone, Default)]
pub struct PsOps(pub PsSession);

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VmDisk {
    pub path: String,
    /// Bytes used on the host, the whole differencing chain included.
    pub file_size: u64,
    /// Maximum size the guest sees.
    pub size: u64,
    pub kind: String,
    /// Number of files in the chain (1 = no checkpoint on top).
    pub chain: u32,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VmSnapshot {
    pub id: String,
    pub name: String,
    pub created: i64,
    pub parent_id: String,
    pub kind: String,
    pub state: String,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VmDetails {
    pub checkpoint_type: String,
    pub automatic_checkpoints: bool,
    pub automatic_start_action: String,
    pub automatic_stop_action: String,
    /// Checkpoint the running state derives from ("You are here").
    pub current_snapshot_id: String,
    pub dynamic_memory: bool,
    pub memory_startup: u64,
    pub memory_maximum: u64,
    pub path: String,
    pub version: String,
    pub disks: Vec<VmDisk>,
    pub snapshots: Vec<VmSnapshot>,
}

fn guid(s: &str) -> Result<&str, String> {
    let ok = s.len() == 36
        && s.chars()
            .enumerate()
            .all(|(i, c)| if [8, 13, 18, 23].contains(&i) { c == '-' } else { c.is_ascii_hexdigit() });
    if ok {
        Ok(s)
    } else {
        Err(format!("Invalid id: {s}"))
    }
}

/// Reads straight from WMI (root\virtualization\v2). The Hyper-V cmdlets keep
/// a per-process object cache that only catches up every ~5 s, so a
/// checkpoint taken by the other session would otherwise show up late.
fn details_script(vm_id: &str) -> String {
    format!(
        r#"$ns = 'root\virtualization\v2'; $vs = @(Get-CimInstance -Namespace $ns -ClassName Msvm_VirtualSystemSettingData -Filter "VirtualSystemIdentifier='{vm_id}'"); $a = $vs | Where-Object {{ $_.VirtualSystemType -eq 'Microsoft:Hyper-V:System:Realized' }} | Select-Object -First 1; if (-not $a) {{ throw 'Virtual machine not found' }}; $g = {{ param($p) if ($p -match 'Microsoft:([0-9A-Fa-f-]{{36}})') {{ $Matches[1].ToLower() }} else {{ '' }} }}; $mem = Get-CimAssociatedInstance -InputObject $a -ResultClassName Msvm_MemorySettingData | Select-Object -First 1; $disks = @(Get-CimAssociatedInstance -InputObject $a -ResultClassName Msvm_StorageAllocationSettingData | Where-Object {{ $_.ResourceType -eq 31 -and $_.HostResource }} | ForEach-Object {{ $path = $_.HostResource[0]; $p = $path; $first = $null; $total = [int64]0; $n = 0; while ($p -and $n -lt 64) {{ $h = Get-VHD -Path $p -ErrorAction SilentlyContinue; if (-not $h) {{ break }}; if (-not $first) {{ $first = $h }}; $total += [int64]$h.FileSize; $p = $h.ParentPath; $n++ }}; [pscustomobject]@{{ path = $path; fileSize = $total; size = [int64]$first.Size; kind = [string]$first.VhdType; chain = $n }} }}); $snaps = @($vs | Where-Object {{ $_.VirtualSystemType -like 'Microsoft:Hyper-V:Snapshot:*' }} | ForEach-Object {{ [pscustomobject]@{{ id = (& $g $_.InstanceID); name = [string]$_.ElementName; created = ([DateTimeOffset]$_.CreationTime).ToUnixTimeMilliseconds(); parentId = (& $g $_.Parent); kind = $(if ($_.VirtualSystemType -like '*Recovery') {{ 'Recovery' }} else {{ 'Standard' }}); state = '' }} }}); $ct = @{{ 2 = 'Disabled'; 3 = 'Production'; 4 = 'ProductionOnly'; 5 = 'Standard' }}; $sa = @{{ 2 = 'Nothing'; 3 = 'StartIfRunning'; 4 = 'Start' }}; $sd = @{{ 2 = 'TurnOff'; 3 = 'Save'; 4 = 'ShutDown' }}; ConvertTo-Json -Compress -Depth 4 -InputObject ([pscustomobject]@{{ checkpointType = [string]$ct[[int]$a.UserSnapshotType]; automaticCheckpoints = [bool]$a.AutomaticSnapshotsEnabled; automaticStartAction = [string]$sa[[int]$a.AutomaticStartupAction]; automaticStopAction = [string]$sd[[int]$a.AutomaticShutdownAction]; currentSnapshotId = (& $g $a.Parent); dynamicMemory = [bool]$mem.DynamicMemoryEnabled; memoryStartup = [int64]$mem.VirtualQuantity * 1MB; memoryMaximum = [int64]$mem.Limit * 1MB; path = [string]$a.ConfigurationDataRoot; version = [string]$a.Version; disks = $disks; snapshots = $snaps }})"#
    )
}

#[tauri::command]
pub async fn hyperv_vm_details(ps: State<'_, PsSession>, vm_id: String) -> Result<VmDetails, String> {
    let script = details_script(guid(&vm_id)?);
    let ps = ps.inner().clone();
    blocking(move || {
        let out = ps.run(&script, Duration::from_secs(30))?;
        serde_json::from_str(out.trim()).map_err(|e| format!("Unexpected PowerShell output: {e}"))
    })
    .await
}

async fn run_op(ops: &PsOps, script: String, timeout_secs: u64) -> Result<String, String> {
    let ops = ops.0.clone();
    blocking(move || ops.run(&script, Duration::from_secs(timeout_secs))).await
}

#[tauri::command]
pub async fn hyperv_snapshot_create(ops: State<'_, PsOps>, vm_id: String, name: String) -> Result<(), String> {
    let name: String = name.trim().chars().take(100).collect();
    if name.is_empty() {
        return Err("Give the snapshot a name".into());
    }
    let script = format!(
        "Checkpoint-VM -VM (Get-VM -Id '{}') -SnapshotName {}",
        guid(&vm_id)?,
        ps_quote(&name)
    );
    run_op(&ops, script, 600).await.map(|_| ())
}

#[tauri::command]
pub async fn hyperv_snapshot_restore(ops: State<'_, PsOps>, snapshot_id: String) -> Result<(), String> {
    let script = format!(
        "Restore-VMSnapshot -VMSnapshot (Get-VMSnapshot -Id '{}') -Confirm:$false",
        guid(&snapshot_id)?
    );
    run_op(&ops, script, 600).await.map(|_| ())
}

#[tauri::command]
pub async fn hyperv_snapshot_delete(
    ops: State<'_, PsOps>,
    snapshot_id: String,
    include_children: bool,
) -> Result<(), String> {
    let script = format!(
        "Remove-VMSnapshot -VMSnapshot (Get-VMSnapshot -Id '{}'){} -Confirm:$false",
        guid(&snapshot_id)?,
        if include_children { " -IncludeAllChildSnapshots" } else { "" }
    );
    run_op(&ops, script, 600).await.map(|_| ())
}

#[tauri::command]
pub async fn hyperv_snapshot_rename(ops: State<'_, PsOps>, snapshot_id: String, name: String) -> Result<(), String> {
    let name: String = name.trim().chars().take(100).collect();
    if name.is_empty() {
        return Err("Give the snapshot a name".into());
    }
    let script = format!(
        "Rename-VMSnapshot -VMSnapshot (Get-VMSnapshot -Id '{}') -NewName {}",
        guid(&snapshot_id)?,
        ps_quote(&name)
    );
    run_op(&ops, script, 60).await.map(|_| ())
}

/// Applies settings live (Vagrant re-applies its own values on every start,
/// so the UI also writes them to the Vagrantfile).
#[tauri::command]
pub async fn hyperv_set_vm(
    ops: State<'_, PsOps>,
    vm_id: String,
    start_action: Option<String>,
    stop_action: Option<String>,
    checkpoints: Option<bool>,
) -> Result<(), String> {
    let mut args = String::new();
    if let Some(a) = start_action {
        if !["Nothing", "StartIfRunning", "Start"].contains(&a.as_str()) {
            return Err(format!("Unknown start action {a}"));
        }
        args.push_str(&format!(" -AutomaticStartAction {a}"));
    }
    if let Some(a) = stop_action {
        if !["ShutDown", "TurnOff", "Save"].contains(&a.as_str()) {
            return Err(format!("Unknown stop action {a}"));
        }
        args.push_str(&format!(" -AutomaticStopAction {a}"));
    }
    if let Some(c) = checkpoints {
        args.push_str(if c { " -CheckpointType Standard" } else { " -CheckpointType Disabled" });
    }
    if args.is_empty() {
        return Ok(());
    }
    let script = format!("Set-VM -VM (Get-VM -Id '{}'){args}", guid(&vm_id)?);
    run_op(&ops, script, 60).await.map(|_| ())
}

/// Removes a VM that Vagrant created but no longer tracks. Refuses VMs that
/// don't live in a `.vagrant\machines` folder, and only deletes disk files
/// inside the VM's own folder (never a linked clone's shared box image).
#[tauri::command]
pub async fn hyperv_remove_vm(ops: State<'_, PsOps>, vm_id: String, delete_disks: bool) -> Result<Vec<String>, String> {
    let script = format!(
        r#"$vm = Get-VM -Id '{id}'; if ($vm.Path -notmatch '\\\.vagrant\\machines\\') {{ throw 'Only virtual machines created by Vagrant can be removed here.' }}; if ($vm.State -ne 'Off') {{ Stop-VM -VM $vm -TurnOff -Force }}; $own = @(Get-VMHardDiskDrive -VM $vm | ForEach-Object {{ $p = $_.Path; $n = 0; while ($p -and $n -lt 64) {{ $p; $h = Get-VHD -Path $p -ErrorAction SilentlyContinue; if (-not $h) {{ break }}; $p = $h.ParentPath; $n++ }} }} | Where-Object {{ $_.StartsWith($vm.Path, [StringComparison]::OrdinalIgnoreCase) }}); Remove-VM -VM $vm -Force; if (${delete}) {{ $own | ForEach-Object {{ Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue }} }}; ConvertTo-Json -Compress -InputObject @($own)"#,
        id = guid(&vm_id)?,
        delete = if delete_disks { "true" } else { "false" }
    );
    let out = run_op(&ops, script, 300).await?;
    let trimmed = out.trim();
    Ok(serde_json::from_str(if trimmed.is_empty() { "[]" } else { trimmed }).unwrap_or_default())
}
