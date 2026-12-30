//! File access for the built-in editor. Every path must live inside one of the
//! workspace folders configured in Settings.

use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::AppHandle;

const SKIP_DIRS: &[&str] = &[".vagrant", ".git", "node_modules", "__pycache__"];
const MAX_ENTRIES: usize = 500;
const MAX_DEPTH: u32 = 4;
const MAX_EDIT_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub is_dir: bool,
    pub depth: u32,
}

fn canonical_target(path: &Path) -> Result<PathBuf, String> {
    if path.exists() {
        return path.canonicalize().map_err(|e| e.to_string());
    }
    let parent = path.parent().ok_or("Invalid path")?;
    let name = path.file_name().ok_or("Invalid path")?;
    Ok(parent.canonicalize().map_err(|e| e.to_string())?.join(name))
}

pub fn ensure_in_roots(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    let target = canonical_target(&p)?;
    let inside = crate::settings::load(app).roots.iter().any(|r| {
        PathBuf::from(r)
            .canonicalize()
            .map(|root| target.starts_with(root))
            .unwrap_or(false)
    });
    if inside {
        Ok(p)
    } else {
        Err(format!("{path} is outside your workspace folders"))
    }
}

fn walk(base: &Path, dir: &Path, depth: u32, out: &mut Vec<FileEntry>) {
    if depth > MAX_DEPTH || out.len() >= MAX_ENTRIES {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut entries: Vec<(PathBuf, fs::Metadata)> = rd
        .filter_map(|e| e.ok())
        .filter_map(|e| e.metadata().ok().map(|m| (e.path(), m)))
        .collect();
    // Vagrantfile first, then folders, then files, alphabetically.
    entries.sort_by_key(|(p, m)| {
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
        (name != "vagrantfile", !m.is_dir(), name)
    });
    for (path, meta) in entries {
        if out.len() >= MAX_ENTRIES {
            return;
        }
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if meta.is_dir() && SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let rel = path
            .strip_prefix(base)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        out.push(FileEntry {
            path: path.to_string_lossy().into_owned(),
            rel,
            name,
            size: meta.len(),
            is_dir: meta.is_dir(),
            depth,
        });
        if meta.is_dir() {
            walk(base, &path, depth + 1, out);
        }
    }
}

#[tauri::command]
pub async fn list_files(app: AppHandle, dir: String) -> Result<Vec<FileEntry>, String> {
    let base = ensure_in_roots(&app, &dir)?;
    let mut out = Vec::new();
    walk(&base, &base, 0, &mut out);
    Ok(out)
}

#[tauri::command]
pub async fn read_text_file(app: AppHandle, path: String) -> Result<String, String> {
    let p = ensure_in_roots(&app, &path)?;
    let meta = fs::metadata(&p).map_err(|e| e.to_string())?;
    if meta.len() > MAX_EDIT_BYTES {
        return Err("This file is too large to edit here".into());
    }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    if bytes.iter().take(8000).any(|b| *b == 0) {
        return Err("This looks like a binary file".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
pub async fn write_text_file(app: AppHandle, path: String, content: String) -> Result<(), String> {
    let p = ensure_in_roots(&app, &path)?;
    // Write next to the target, then swap, so a crash never leaves half a file.
    let tmp = p.with_extension(format!(
        "{}vagrantui-tmp",
        p.extension().map(|e| format!("{}.", e.to_string_lossy())).unwrap_or_default()
    ));
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn valid_folder_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        && !name.starts_with('.')
}

/// Creates `<root>/<name>/Vagrantfile` and returns the new folder.
#[tauri::command]
pub async fn create_environment(
    app: AppHandle,
    root: String,
    name: String,
    vagrantfile: String,
) -> Result<String, String> {
    if !valid_folder_name(&name) {
        return Err("Use letters, digits, '-', '_' or '.' for the name".into());
    }
    let root_path = ensure_in_roots(&app, &root)?;
    let dir = root_path.join(&name);
    if dir.join("Vagrantfile").exists() {
        return Err(format!("{} already contains a Vagrantfile", dir.display()));
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join("Vagrantfile"), vagrantfile).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}
