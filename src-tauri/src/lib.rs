mod catalog;
mod files;
mod history;
mod hyperv;
mod jobs;
mod pty;
mod scan;
mod settings;
mod ssh;
mod tray;
mod util;
mod watch;

use std::time::Duration;
use tauri_plugin_autostart::MacosLauncher;

/// Argument passed when Windows starts the app at sign-in: stay in the tray.
const MINIMIZED_ARG: &str = "--minimized";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // HTTPS (box catalog, updater) uses rustls; pick its crypto backend once,
    // before any client is built, or reqwest panics on first use. ring is the
    // provider tauri-plugin-updater uses too; rustls only deprecates it for
    // lacking post-quantum key exchange.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    let ps = hyperv::PsSession::default();
    let ops = hyperv::PsOps::default();

    // Warm up the PowerShell sessions (and the Hyper-V module) while the UI
    // loads, so the first status poll and the first checkpoint answer fast.
    {
        let (ps, ops) = (ps.clone(), ops.clone());
        std::thread::spawn(move || {
            let _ = ps.run("Import-Module Hyper-V", Duration::from_secs(30));
            let _ = ops.0.run("Import-Module Hyper-V", Duration::from_secs(30));
        });
    }

    tauri::Builder::default()
        // Must come first: a second launch just brings this window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| tray::show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![MINIMIZED_ARG])))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(ps)
        .manage(ops)
        .manage(jobs::Jobs::default())
        .manage(pty::Ptys::default())
        .manage(watch::FsWatch::default())
        .setup(|app| {
            tray::create(app.handle())?;
            if !std::env::args().any(|a| a == MINIMIZED_ARG) {
                tray::show_main(app.handle());
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::save_settings,
            scan::scan_environments,
            scan::list_boxes,
            scan::box_outdated,
            catalog::catalog_search,
            hyperv::hyperv_vms,
            hyperv::hyperv_switches,
            hyperv::system_accent,
            hyperv::hyperv_vm_details,
            hyperv::hyperv_snapshot_create,
            hyperv::hyperv_snapshot_restore,
            hyperv::hyperv_snapshot_delete,
            hyperv::hyperv_snapshot_rename,
            hyperv::hyperv_set_vm,
            hyperv::hyperv_remove_vm,
            jobs::run_vagrant,
            jobs::cancel_job,
            jobs::write_job_stdin,
            jobs::vagrant_status,
            jobs::vagrant_version,
            history::history_save,
            history::history_list,
            history::history_log,
            history::history_delete,
            files::list_files,
            files::read_text_file,
            files::write_text_file,
            files::create_environment,
            ssh::prepare_ssh,
            ssh::open_vscode_remote,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            watch::watch_roots,
            tray::update_tray,
            util::open_ssh,
            util::open_explorer,
            util::open_vscode,
            util::open_url,
            util::open_vm_console,
            util::path_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Vagrantui");
}
