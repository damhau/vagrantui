//! Notification-area icon with every machine and quick actions. The UI pushes
//! the machine list whenever states change; clicks come back as events.

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Wry,
};

const TRAY_ID: &str = "main";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayMachine {
    pub id: String,
    pub name: String,
    /// Human readable state, e.g. "Running".
    pub label: String,
    pub running: bool,
    pub can_start: bool,
    pub busy: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrayAction {
    action: String,
    env_id: Option<String>,
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn build_menu(app: &AppHandle, machines: &[TrayMachine]) -> tauri::Result<Menu<Wry>> {
    let mut menu = MenuBuilder::new(app).item(&MenuItemBuilder::with_id("open", "Open Vagrantui").build(app)?);
    if !machines.is_empty() {
        menu = menu.separator();
    }
    for m in machines {
        let mut sub = SubmenuBuilder::with_id(app, format!("m:{}", m.id), format!("{}  —  {}", m.name, m.label));
        let item = |id: &str, label: &str, enabled: bool| {
            MenuItemBuilder::with_id(format!("act:{id}:{}", m.id), label).enabled(enabled).build(app)
        };
        if m.running {
            sub = sub
                .item(&item("halt", "Stop", !m.busy)?)
                .item(&item("reload", "Restart", !m.busy)?)
                .item(&item("ssh", "SSH in terminal", true)?)
                .item(&item("code", "Open in VS Code (SSH)", true)?);
        } else {
            sub = sub.item(&item("up", "Start", m.can_start && !m.busy)?);
        }
        sub = sub.separator().item(&item("show", "Show details", true)?);
        menu = menu.item(&sub.build()?);
    }
    let any_running = machines.iter().any(|m| m.running && !m.busy);
    let any_stopped = machines.iter().any(|m| !m.running && m.can_start && !m.busy);
    menu.separator()
        .item(&MenuItemBuilder::with_id("all:up", "Start all").enabled(any_stopped).build(app)?)
        .item(&MenuItemBuilder::with_id("all:halt", "Stop all").enabled(any_running).build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("quit", "Quit Vagrantui").build(app)?)
        .build()
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Vagrantui")
        .menu(&build_menu(app, &[])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "open" => show_main(app),
                "quit" => app.exit(0),
                _ => {
                    let (action, env_id) = if let Some(rest) = id.strip_prefix("act:") {
                        let (a, env) = rest.split_once(':').unwrap_or((rest, ""));
                        (a.to_string(), Some(env.to_string()))
                    } else if let Some(a) = id.strip_prefix("all:") {
                        (format!("all-{a}"), None)
                    } else {
                        return;
                    };
                    if action == "show" {
                        show_main(app);
                    }
                    let _ = app.emit("tray-action", TrayAction { action, env_id });
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[tauri::command]
pub async fn update_tray(app: AppHandle, machines: Vec<TrayMachine>) -> Result<(), String> {
    let tray = app.tray_by_id(TRAY_ID).ok_or("No tray icon")?;
    let menu = build_menu(&app, &machines).map_err(|e| e.to_string())?;
    tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    let running = machines.iter().filter(|m| m.running).count();
    let tip = match running {
        0 => "Vagrantui — no machine running".to_string(),
        1 => "Vagrantui — 1 machine running".to_string(),
        n => format!("Vagrantui — {n} machines running"),
    };
    tray.set_tooltip(Some(tip)).map_err(|e| e.to_string())
}
