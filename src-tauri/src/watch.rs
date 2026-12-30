//! Watches the workspace folders so edits made outside the app (another
//! editor, `git pull`, a `vagrant up` in a terminal) show up immediately.

use notify_debouncer_mini::{
    new_debouncer,
    notify::{RecommendedWatcher, RecursiveMode},
    DebounceEventResult, DebouncedEventBatch, Debouncer,
};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct FsWatch(Mutex<Option<Debouncer<RecommendedWatcher>>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FsChanged {
    /// Environment folders (lower-cased, like environment ids) that changed.
    envs: Vec<String>,
    /// Changed files outside `.vagrant` (capped).
    paths: Vec<String>,
    /// Events were lost: re-read everything.
    rescan: bool,
}

/// Machine state files Vagrant writes; everything else under `.vagrant`
/// (disk images, logs) is noise.
const VAGRANT_STATE_FILES: &[&str] = &["id", "box_meta", "index_uuid", "action_provision"];

fn classify(path: &Path, roots: &[PathBuf]) -> Option<(String, Option<String>)> {
    let lower = path.to_string_lossy().to_lowercase();
    if lower.contains("\\.git\\") || lower.contains("\\node_modules\\") || lower.ends_with("vagrantui-tmp") {
        return None;
    }
    let in_vagrant_dir = lower.contains("\\.vagrant\\") || lower.ends_with("\\.vagrant");
    if in_vagrant_dir {
        let name = path.file_name()?.to_string_lossy().to_lowercase();
        if !VAGRANT_STATE_FILES.contains(&name.as_str()) {
            return None;
        }
    }
    for root in roots {
        let root_lower = root.to_string_lossy().to_lowercase();
        let Some(rest) = lower.strip_prefix(&root_lower) else { continue };
        let rest = rest.trim_start_matches('\\');
        let first = rest.split('\\').next().unwrap_or("");
        let env = if first.is_empty() || !rest.contains('\\') && first.eq_ignore_ascii_case("vagrantfile") {
            root_lower.clone()
        } else {
            format!("{root_lower}\\{first}")
        };
        let file = (!in_vagrant_dir).then(|| path.to_string_lossy().into_owned());
        return Some((env, file));
    }
    None
}

#[tauri::command]
pub fn watch_roots(app: AppHandle, state: State<'_, FsWatch>, roots: Vec<String>) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    *guard = None; // stop the previous watcher
    let roots: Vec<PathBuf> = roots
        .iter()
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .map(|p| PathBuf::from(p.to_string_lossy().trim_end_matches('\\')))
        .collect();
    if roots.is_empty() {
        return Ok(());
    }

    let handler_roots = roots.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(350), move |res: DebounceEventResult| {
        let payload = match res {
            Ok(DebouncedEventBatch::Events(events)) => {
                let mut envs = BTreeSet::new();
                let mut paths = BTreeSet::new();
                for ev in events {
                    if let Some((env, file)) = classify(&ev.path, &handler_roots) {
                        envs.insert(env);
                        if let Some(f) = file {
                            if paths.len() < 100 {
                                paths.insert(f);
                            }
                        }
                    }
                }
                if envs.is_empty() {
                    return;
                }
                FsChanged { envs: envs.into_iter().collect(), paths: paths.into_iter().collect(), rescan: false }
            }
            Ok(_) | Err(_) => FsChanged { envs: vec![], paths: vec![], rescan: true },
        };
        let _ = app.emit("fs-changed", payload);
    })
    .map_err(|e| e.to_string())?;

    for root in &roots {
        debouncer
            .watcher()
            .watch(root, RecursiveMode::Recursive)
            .map_err(|e| format!("Can't watch {}: {e}", root.display()))?;
    }
    *guard = Some(debouncer);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_paths() {
        let roots = vec![PathBuf::from(r"C:\Users\me\vagrant")];
        let c = |p: &str| classify(Path::new(p), &roots);
        assert_eq!(
            c(r"C:\Users\me\vagrant\web\Vagrantfile"),
            Some((r"c:\users\me\vagrant\web".into(), Some(r"C:\Users\me\vagrant\web\Vagrantfile".into())))
        );
        assert_eq!(
            c(r"C:\Users\me\vagrant\web\.vagrant\machines\default\hyperv\id"),
            Some((r"c:\users\me\vagrant\web".into(), None))
        );
        assert_eq!(c(r"C:\Users\me\vagrant\web\.vagrant\machines\default\hyperv\Virtual Hard Disks\a.vhdx"), None);
        assert_eq!(c(r"C:\Users\me\vagrant\web\node_modules\x\index.js"), None);
        assert_eq!(c(r"C:\elsewhere\file.txt"), None);
        assert_eq!(c(r"C:\Users\me\vagrant\Vagrantfile"), Some((r"c:\users\me\vagrant".into(), Some(r"C:\Users\me\vagrant\Vagrantfile".into()))));
    }
}
