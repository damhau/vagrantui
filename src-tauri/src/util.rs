use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// Win32 `CREATE_NO_WINDOW`: child console processes never flash a window.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// A `Command` for a console program that must stay invisible.
pub fn hidden_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Single-quoted PowerShell string literal (no variable expansion).
pub fn ps_quote(s: &str) -> String {
    format!("'{}'", s.replace(['\r', '\n'], " ").replace('\'', "''"))
}

/// Turns a byte stream into text without ever splitting a UTF-8 character
/// across two chunks.
#[derive(Default)]
pub struct Utf8Stream {
    pending: Vec<u8>,
}

impl Utf8Stream {
    pub fn push(&mut self, bytes: &[u8]) -> Option<String> {
        self.pending.extend_from_slice(bytes);
        let valid = match std::str::from_utf8(&self.pending) {
            Ok(s) => s.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => self.pending.len(),
        };
        if valid == 0 {
            return None;
        }
        let text = String::from_utf8_lossy(&self.pending[..valid]).into_owned();
        self.pending.drain(..valid);
        Some(text)
    }

    pub fn finish(&mut self) -> Option<String> {
        if self.pending.is_empty() {
            return None;
        }
        let text = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        Some(text)
    }
}

pub fn home_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("USERPROFILE").map(std::path::PathBuf::from)
}

/// First match for `program` on PATH (with PATHEXT), like `where.exe`.
pub fn which(program: &str) -> Option<std::path::PathBuf> {
    let path = std::env::var_os("PATH")?;
    let exts: Vec<String> = std::env::var("PATHEXT")
        .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
        .split(';')
        .map(|e| e.to_lowercase())
        .collect();
    for dir in std::env::split_paths(&path) {
        let candidate = dir.join(program);
        if candidate.extension().is_some() && candidate.is_file() {
            return Some(candidate);
        }
        for ext in &exts {
            let c = dir.join(format!("{program}{ext}"));
            if c.is_file() {
                return Some(c);
            }
        }
    }
    None
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    pub path: String,
    pub exists: bool,
    pub has_vagrantfile: bool,
}

/// Existence checks used to classify leftover VMs (read-only).
#[tauri::command]
pub async fn path_info(paths: Vec<String>) -> Result<Vec<PathInfo>, String> {
    Ok(paths
        .into_iter()
        .take(200)
        .map(|p| {
            let dir = std::path::PathBuf::from(&p);
            PathInfo {
                exists: dir.is_dir(),
                has_vagrantfile: dir.join("Vagrantfile").is_file() || dir.join("vagrantfile").is_file(),
                path: p,
            }
        })
        .collect())
}

/// Opens `vagrant ssh` in Windows Terminal (or a classic console as fallback).
#[tauri::command]
pub async fn open_ssh(
    cwd: String,
    machine: Option<String>,
    title: String,
    terminal: String,
) -> Result<(), String> {
    let mut vagrant_args = vec!["ssh".to_string()];
    if let Some(m) = machine.filter(|m| !m.is_empty()) {
        vagrant_args.push(m);
    }

    if terminal != "cmd" {
        let launched = Command::new("wt.exe")
            .args(["-w", "0", "new-tab", "--title", &title, "-d", &cwd, "vagrant"])
            .args(&vagrant_args)
            .spawn();
        if launched.is_ok() {
            return Ok(());
        }
    }

    // `start` needs an explicit quoted title, so build the command line verbatim.
    let mut cmd = hidden_command("cmd.exe");
    #[cfg(windows)]
    cmd.raw_arg(format!(
        "/C start \"{}\" /D \"{}\" cmd.exe /K vagrant {}",
        title.replace('"', ""),
        cwd.replace('"', ""),
        vagrant_args.join(" ")
    ));
    cmd.spawn().map(|_| ()).map_err(|e| format!("Could not open a terminal: {e}"))
}

#[tauri::command]
pub async fn open_explorer(path: String) -> Result<(), String> {
    Command::new("explorer.exe")
        .arg(path.replace('/', "\\"))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Opens a web page in the default browser. Only https links to the box
/// catalog and the project page are allowed.
#[tauri::command]
pub async fn open_url(url: String) -> Result<(), String> {
    const ALLOWED: &[&str] = &[
        "https://portal.cloud.hashicorp.com/vagrant/",
        "https://vagrantcloud.com/",
        "https://github.com/damhau/vagrantui",
    ];
    let safe_chars = url
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "-._~:/?#[]@!$&'()*+,;=%".contains(c))
        && !url.contains('"');
    if url.len() > 300 || !safe_chars || !ALLOWED.iter().any(|p| url.starts_with(p)) {
        return Err("This link can't be opened".into());
    }
    Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_vscode(path: String) -> Result<(), String> {
    let mut cmd = hidden_command("cmd.exe");
    #[cfg(windows)]
    cmd.raw_arg(format!("/C code \"{}\"", path.replace('"', "")));
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not start VS Code: {e}"))
}

/// Opens the Hyper-V console (VMConnect). Goes through Start-Process so Windows
/// can show the elevation prompt when VMConnect asks for it.
#[tauri::command]
pub async fn open_vm_console(vm_name: String) -> Result<(), String> {
    let script = format!(
        "Start-Process vmconnect.exe -ArgumentList 'localhost',{}",
        ps_quote(&vm_name)
    );
    hidden_command("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the VM console: {e}"))
}
