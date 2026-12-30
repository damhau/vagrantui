//! Task history that survives restarts: one small JSON record plus one plain
//! text log per task, under `%APPDATA%\dev.vagrantui.app\history`.

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

const KEEP: usize = 300;
const MAX_LOG_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobRecord {
    pub id: String,
    pub env_id: String,
    pub env_name: String,
    pub cwd: String,
    pub action: String,
    pub label: String,
    #[serde(default)]
    pub progress: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub status: String,
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub exit_code: Option<i32>,
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("history");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn valid_id(id: &str) -> Result<&str, String> {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        Ok(id)
    } else {
        Err(format!("Invalid task id {id}"))
    }
}

fn read_records(d: &Path) -> Vec<JobRecord> {
    let mut out: Vec<JobRecord> = fs::read_dir(d)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|x| x == "json"))
                .filter_map(|p| fs::read_to_string(p).ok())
                .filter_map(|s| serde_json::from_str(&s).ok())
                .collect()
        })
        .unwrap_or_default();
    out.sort_by_key(|r| r.started_at);
    out
}

fn remove(d: &Path, id: &str) {
    let _ = fs::remove_file(d.join(format!("{id}.json")));
    let _ = fs::remove_file(d.join(format!("{id}.log")));
}

#[tauri::command]
pub async fn history_save(app: AppHandle, record: JobRecord, log: String) -> Result<(), String> {
    let d = dir(&app)?;
    let id = valid_id(&record.id)?.to_string();
    // Keep the end of very long logs: that's where errors are.
    let log = if log.len() > MAX_LOG_BYTES {
        let mut start = log.len() - MAX_LOG_BYTES;
        while !log.is_char_boundary(start) {
            start += 1;
        }
        format!("[… earlier output trimmed …]\n{}", &log[start..])
    } else {
        log
    };
    fs::write(d.join(format!("{id}.log")), log).map_err(|e| e.to_string())?;
    let json = serde_json::to_string(&record).map_err(|e| e.to_string())?;
    fs::write(d.join(format!("{id}.json")), json).map_err(|e| e.to_string())?;

    let records = read_records(&d);
    if records.len() > KEEP {
        for r in &records[..records.len() - KEEP] {
            remove(&d, &r.id);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn history_list(app: AppHandle) -> Result<Vec<JobRecord>, String> {
    Ok(read_records(&dir(&app)?))
}

#[tauri::command]
pub async fn history_log(app: AppHandle, id: String) -> Result<String, String> {
    let d = dir(&app)?;
    fs::read_to_string(d.join(format!("{}.log", valid_id(&id)?))).map_err(|_| "This log is no longer available".into())
}

#[tauri::command]
pub async fn history_delete(app: AppHandle, ids: Vec<String>) -> Result<(), String> {
    let d = dir(&app)?;
    for id in &ids {
        remove(&d, valid_id(id)?);
    }
    Ok(())
}
