use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Folders whose sub-folders each hold one Vagrant environment.
    pub roots: Vec<String>,
    pub poll_interval_ms: u64,
    /// "system" | "light" | "dark"
    pub theme: String,
    /// "builtin" (Terminal tab) | "wt" (Windows Terminal) | "cmd"
    pub terminal: String,
    pub use_system_accent: bool,
    /// The close button hides the window to the notification area.
    pub close_to_tray: bool,
    /// Windows notification when a task finishes while the app isn't in front.
    pub notifications: bool,
    pub check_updates: bool,
    /// One-time hint shown the first time the window goes to the tray.
    pub tray_hint_shown: bool,
}

impl Default for Settings {
    fn default() -> Self {
        let mut roots = Vec::new();
        if let Some(home) = std::env::var_os("USERPROFILE") {
            let candidate = PathBuf::from(home).join("vagrant");
            if candidate.is_dir() {
                roots.push(candidate.to_string_lossy().into_owned());
            }
        }
        Self {
            roots,
            poll_interval_ms: 2000,
            theme: "system".into(),
            terminal: "builtin".into(),
            use_system_accent: true,
            close_to_tray: true,
            notifications: true,
            check_updates: true,
            tray_hint_shown: false,
        }
    }
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    settings_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn get_settings(app: AppHandle) -> Result<Settings, String> {
    Ok(load(&app))
}

#[tauri::command]
pub async fn save_settings(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    let path = settings_path(&app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(settings)
}
