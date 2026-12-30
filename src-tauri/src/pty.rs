//! Interactive terminals (ConPTY) for the Terminal tab: `ssh` into a machine
//! or a local PowerShell in its folder. Output streams to xterm.js over a
//! Tauri channel; keystrokes and resizes come back as commands.

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{ipc::Channel, State};

use crate::util::{which, Utf8Stream};

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum PtyEvent {
    Output { text: String },
    Exit { code: Option<u32> },
}

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Clone, Default)]
pub struct Ptys {
    inner: Arc<Mutex<HashMap<String, PtySession>>>,
}

fn resolve(program: &str) -> Result<String, String> {
    let exe = match program {
        "ssh" => "ssh",
        "vagrant" => "vagrant",
        "powershell" => {
            if which("pwsh").is_some() {
                "pwsh"
            } else {
                "powershell"
            }
        }
        "cmd" => "cmd",
        other => return Err(format!("{other} can't be started here")),
    };
    which(exe)
        .map(|p| p.to_string_lossy().into_owned())
        .ok_or_else(|| match exe {
            "ssh" => "ssh.exe was not found. Install the OpenSSH Client from Settings > System > Optional features.".into(),
            _ => format!("{exe} was not found on PATH"),
        })
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.clamp(2, 500), cols: cols.clamp(10, 1000), pixel_width: 0, pixel_height: 0 }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pty_open(
    ptys: State<'_, Ptys>,
    id: String,
    cwd: String,
    program: String,
    args: Vec<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> Result<(), String> {
    let exe = resolve(&program)?;
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;

    let mut cmd = CommandBuilder::new(&exe);
    cmd.args(&args);
    cmd.cwd(&cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("Could not start {program}: {e}"))?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();

    if let Some(old) = ptys.inner.lock().unwrap().insert(id.clone(), PtySession { master: pair.master, writer, killer }) {
        let mut k = old.killer;
        let _ = k.kill();
    }

    let (done_tx, done_rx) = mpsc::channel::<()>();
    let out = on_event.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 16384];
        let mut utf8 = Utf8Stream::default();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if let Some(text) = utf8.push(&buf[..n]) {
                        let _ = out.send(PtyEvent::Output { text });
                    }
                }
            }
        }
        if let Some(text) = utf8.finish() {
            let _ = out.send(PtyEvent::Output { text });
        }
        let _ = done_tx.send(());
    });

    let registry = ptys.inner.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().map(|s| s.exit_code());
        // Closing the pseudo console flushes and ends the reader.
        {
            let mut map = registry.lock().unwrap();
            if map.get(&id).is_some() {
                map.remove(&id);
            }
        }
        let _ = done_rx.recv_timeout(Duration::from_secs(2));
        let _ = on_event.send(PtyEvent::Exit { code });
    });
    Ok(())
}

#[tauri::command]
pub async fn pty_write(ptys: State<'_, Ptys>, id: String, data: String) -> Result<(), String> {
    let mut map = ptys.inner.lock().unwrap();
    let s = map.get_mut(&id).ok_or("This terminal has closed")?;
    s.writer.write_all(data.as_bytes()).and_then(|_| s.writer.flush()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pty_resize(ptys: State<'_, Ptys>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let map = ptys.inner.lock().unwrap();
    if let Some(s) = map.get(&id) {
        s.master.resize(size(cols, rows)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn pty_close(ptys: State<'_, Ptys>, id: String) -> Result<(), String> {
    if let Some(s) = ptys.inner.lock().unwrap().get_mut(&id) {
        let _ = s.killer.kill();
    }
    Ok(())
}
