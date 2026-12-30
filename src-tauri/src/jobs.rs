//! Runs `vagrant` commands as background jobs and streams their output to the
//! UI over a Tauri channel, chunk by chunk (so `\r` progress bars stay live).

use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::{ChildStdin, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{ipc::Channel, State};

use crate::util::{hidden_command, Utf8Stream};

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum JobEvent {
    Started { pid: u32 },
    Output { stream: &'static str, text: String },
    Exit { code: Option<i32> },
}

struct JobHandle {
    pid: u32,
    stdin: Option<ChildStdin>,
}

#[derive(Clone, Default)]
pub struct Jobs {
    inner: Arc<Mutex<HashMap<String, JobHandle>>>,
}

fn spawn_reader<R: Read + Send + 'static>(
    mut reader: R,
    stream: &'static str,
    channel: Channel<JobEvent>,
    done: mpsc::Sender<()>,
) {
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut utf8 = Utf8Stream::default();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if let Some(text) = utf8.push(&buf[..n]) {
                        let _ = channel.send(JobEvent::Output { stream, text });
                    }
                }
            }
        }
        if let Some(text) = utf8.finish() {
            let _ = channel.send(JobEvent::Output { stream, text });
        }
        let _ = done.send(());
    });
}

#[tauri::command]
pub async fn run_vagrant(
    jobs: State<'_, Jobs>,
    job_id: String,
    cwd: String,
    args: Vec<String>,
    on_event: Channel<JobEvent>,
) -> Result<u32, String> {
    // Global commands (`vagrant box ...`) run from VAGRANT_HOME: a folder
    // that never holds a Vagrantfile Vagrant would otherwise load.
    let cwd = if cwd.is_empty() {
        let dir = std::env::var_os("VAGRANT_HOME")
            .map(std::path::PathBuf::from)
            .or_else(|| crate::util::home_dir().map(|h| h.join(".vagrant.d")))
            .ok_or("No home folder")?;
        let _ = std::fs::create_dir_all(&dir);
        dir.to_string_lossy().into_owned()
    } else {
        cwd
    };
    let mut child = hidden_command("vagrant")
        .args(&args)
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start vagrant: {e}"))?;

    let pid = child.id();
    let (done_tx, done_rx) = mpsc::channel();
    let mut readers = 0;
    if let Some(out) = child.stdout.take() {
        spawn_reader(out, "stdout", on_event.clone(), done_tx.clone());
        readers += 1;
    }
    if let Some(err) = child.stderr.take() {
        spawn_reader(err, "stderr", on_event.clone(), done_tx.clone());
        readers += 1;
    }
    drop(done_tx);

    jobs.inner.lock().unwrap().insert(
        job_id.clone(),
        JobHandle { pid, stdin: child.stdin.take() },
    );
    let _ = on_event.send(JobEvent::Started { pid });

    let registry = jobs.inner.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|s| s.code());
        // Let the readers flush what is left, but never hang on a grandchild
        // process that keeps the pipe open.
        for _ in 0..readers {
            if done_rx.recv_timeout(Duration::from_secs(3)).is_err() {
                break;
            }
        }
        registry.lock().unwrap().remove(&job_id);
        let _ = on_event.send(JobEvent::Exit { code });
    });

    Ok(pid)
}

/// Stops a job and every process it started (vagrant -> ruby -> ...).
#[tauri::command]
pub async fn cancel_job(jobs: State<'_, Jobs>, job_id: String) -> Result<(), String> {
    let pid = jobs.inner.lock().unwrap().get(&job_id).map(|j| j.pid);
    if let Some(pid) = pid {
        hidden_command("taskkill.exe")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Answers an interactive prompt (e.g. "Which switch would you like to use?").
#[tauri::command]
pub async fn write_job_stdin(jobs: State<'_, Jobs>, job_id: String, text: String) -> Result<(), String> {
    let mut map = jobs.inner.lock().unwrap();
    let stdin = map
        .get_mut(&job_id)
        .and_then(|j| j.stdin.as_mut())
        .ok_or("This task is no longer running")?;
    stdin
        .write_all(format!("{text}\n").as_bytes())
        .and_then(|_| stdin.flush())
        .map_err(|e| e.to_string())
}

pub struct Captured {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// Runs vagrant to completion and returns its output (no streaming).
pub fn capture_vagrant(cwd: Option<&str>, args: &[&str]) -> Result<Captured, String> {
    let mut cmd = hidden_command("vagrant");
    cmd.args(args).stdin(Stdio::null());
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let out = cmd.output().map_err(|e| format!("Failed to start vagrant: {e}"))?;
    Ok(Captured {
        code: out.status.code(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

fn capture(cwd: Option<&str>, args: &[&str]) -> Result<(Option<i32>, String), String> {
    let c = capture_vagrant(cwd, args)?;
    Ok((c.code, c.stdout))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineStatus {
    pub machine: String,
    pub state: String,
    pub provider: String,
}

/// Slow path (~2-4 s): asks Vagrant itself. Used for providers other than Hyper-V.
#[tauri::command]
pub async fn vagrant_status(cwd: String) -> Result<Vec<MachineStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, stdout) = capture(Some(&cwd), &["status", "--machine-readable"])?;
        let mut result: Vec<MachineStatus> = Vec::new();
        for line in stdout.lines() {
            let parts: Vec<&str> = line.splitn(4, ',').collect();
            if parts.len() < 4 || parts[1].is_empty() {
                continue;
            }
            let (machine, kind, data) = (parts[1], parts[2], parts[3].trim());
            let entry = match result.iter_mut().position(|m| m.machine == machine) {
                Some(i) => &mut result[i],
                None => {
                    result.push(MachineStatus {
                        machine: machine.to_string(),
                        state: String::new(),
                        provider: String::new(),
                    });
                    result.last_mut().unwrap()
                }
            };
            match kind {
                "state" => entry.state = data.to_string(),
                "provider-name" => entry.provider = data.to_string(),
                _ => {}
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn vagrant_version() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let (_, stdout) = capture(None, &["--version"])?;
        Ok(stdout.trim().trim_start_matches("Vagrant ").to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
