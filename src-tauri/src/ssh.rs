//! SSH for the built-in terminal and VS Code Remote-SSH.
//!
//! `vagrant ssh-config` output is stored in `~/.ssh/vagrantui_config`, which the
//! user's `~/.ssh/config` pulls in with a single `Include` line. After that,
//! `ssh vagrantui-<name>` connects in well under a second, without starting
//! Vagrant (and VS Code's Remote-SSH sees the same host).

use serde::Serialize;
use std::{fs, path::Path};

use crate::jobs::capture_vagrant;
use crate::util::{hidden_command, home_dir};

const INCLUDE_FILE: &str = "vagrantui_config";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTarget {
    pub alias: String,
    pub user: String,
    pub host: String,
    pub port: u16,
}

fn valid_alias(a: &str) -> bool {
    !a.is_empty()
        && a.len() <= 64
        && a.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_' | '.'))
}

fn valid_user(u: &str) -> bool {
    !u.is_empty()
        && u.len() <= 32
        && u.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    let tmp = path.with_extension("vagrantui-tmp");
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Replaces (or adds) the block for `alias` in `~/.ssh/vagrantui_config`.
fn store_host(ssh_dir: &Path, alias: &str, block: &str) -> Result<(), String> {
    let file = ssh_dir.join(INCLUDE_FILE);
    let existing = fs::read_to_string(&file).unwrap_or_default();
    let begin = format!("# >>> vagrantui {alias}");
    let end = format!("# <<< vagrantui {alias}");
    let mut out = String::new();
    let mut skipping = false;
    for line in existing.lines() {
        if line.trim() == begin {
            skipping = true;
            continue;
        }
        if skipping {
            if line.trim() == end {
                skipping = false;
            }
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    if out.is_empty() {
        out.push_str("# Managed by Vagrantui: one block per machine, refreshed on each connection.\n\n");
    }
    out.push_str(&begin);
    out.push('\n');
    out.push_str(block.trim_end());
    out.push('\n');
    out.push_str(&end);
    out.push('\n');
    write_atomic(&file, &out)
}

/// Makes sure `~/.ssh/config` includes our file (one line at the very top, so
/// it applies globally and not inside another `Host` block).
fn ensure_include(ssh_dir: &Path) -> Result<(), String> {
    let config = ssh_dir.join("config");
    let existing = fs::read_to_string(&config).unwrap_or_default();
    let already = existing.lines().any(|l| {
        let mut parts = l.split_whitespace();
        matches!(parts.next(), Some(k) if k.eq_ignore_ascii_case("include"))
            && parts.any(|p| p.trim_matches('"').ends_with(INCLUDE_FILE))
    });
    if already {
        return Ok(());
    }
    if !existing.is_empty() {
        let backup = ssh_dir.join("config.vagrantui-backup");
        if !backup.exists() {
            fs::write(&backup, &existing).map_err(|e| e.to_string())?;
        }
    }
    let content = format!("# Added by Vagrantui\nInclude {INCLUDE_FILE}\n\n{existing}");
    write_atomic(&config, &content)
}

fn field<'a>(block: &'a str, key: &str) -> Option<&'a str> {
    block.lines().find_map(|l| {
        let mut parts = l.trim().splitn(2, char::is_whitespace);
        match (parts.next(), parts.next()) {
            (Some(k), Some(v)) if k.eq_ignore_ascii_case(key) => Some(v.trim()),
            _ => None,
        }
    })
}

/// Asks Vagrant for the connection details (~2-4 s) and stores them.
#[tauri::command]
pub async fn prepare_ssh(cwd: String, machine: Option<String>, alias: String) -> Result<SshTarget, String> {
    if !valid_alias(&alias) {
        return Err(format!("Invalid host alias {alias}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut args = vec!["ssh-config"];
        if let Some(m) = machine.as_deref().filter(|m| !m.is_empty()) {
            args.push(m);
        }
        args.extend(["--host", &alias]);
        let out = capture_vagrant(Some(&cwd), &args)?;
        if out.code != Some(0) || !out.stdout.contains("HostName") {
            let msg = out.stderr.trim();
            return Err(if msg.is_empty() {
                "Vagrant could not report SSH details. Is the machine running?".into()
            } else {
                msg.lines().take(6).collect::<Vec<_>>().join("\n")
            });
        }
        let block = out.stdout.replace("\r\n", "\n");
        let ssh_dir = home_dir().ok_or("No home folder")?.join(".ssh");
        fs::create_dir_all(&ssh_dir).map_err(|e| e.to_string())?;
        store_host(&ssh_dir, &alias, &block)?;
        ensure_include(&ssh_dir)?;
        Ok(SshTarget {
            user: field(&block, "User").unwrap_or("vagrant").to_string(),
            host: field(&block, "HostName").unwrap_or_default().to_string(),
            port: field(&block, "Port").and_then(|p| p.parse().ok()).unwrap_or(22),
            alias,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens VS Code connected to the machine over Remote-SSH, in the user's home.
#[tauri::command]
pub async fn open_vscode_remote(alias: String, user: String) -> Result<(), String> {
    if !valid_alias(&alias) || !valid_user(&user) {
        return Err("Invalid SSH target".into());
    }
    let home = if user == "root" { "/root".to_string() } else { format!("/home/{user}") };
    let mut cmd = hidden_command("cmd.exe");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.raw_arg(format!("/C code --folder-uri \"vscode-remote://ssh-remote+{alias}{home}\""));
    }
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not start VS Code: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_host_block_and_adds_include_once() {
        let dir = std::env::temp_dir().join(format!("vagrantui-ssh-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("config"), "Host github.com\n  User git\n").unwrap();

        store_host(&dir, "vagrantui-a", "Host vagrantui-a\n  HostName 10.0.0.1\n").unwrap();
        store_host(&dir, "vagrantui-b", "Host vagrantui-b\n  HostName 10.0.0.2\n").unwrap();
        store_host(&dir, "vagrantui-a", "Host vagrantui-a\n  HostName 10.0.0.9\n").unwrap();
        ensure_include(&dir).unwrap();
        ensure_include(&dir).unwrap();

        let inc = fs::read_to_string(dir.join(INCLUDE_FILE)).unwrap();
        assert!(inc.contains("10.0.0.9") && !inc.contains("10.0.0.1") && inc.contains("10.0.0.2"));
        assert_eq!(inc.matches("Host vagrantui-a").count(), 1);

        let cfg = fs::read_to_string(dir.join("config")).unwrap();
        assert_eq!(cfg.matches("Include vagrantui_config").count(), 1);
        assert!(cfg.starts_with("# Added by Vagrantui\nInclude"));
        assert!(cfg.ends_with("Host github.com\n  User git\n"));
        assert!(dir.join("config.vagrantui-backup").exists());
        assert_eq!(field("Host x\n  User vagrant\n  Port 2222\n", "port"), Some("2222"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
