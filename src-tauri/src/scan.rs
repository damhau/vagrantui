//! Discovers Vagrant environments on disk and extracts what the UI needs from
//! each Vagrantfile and `.vagrant` metadata folder. Pure filesystem work: no
//! `vagrant` process is spawned, so a scan takes milliseconds.

use regex::Regex;
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
    time::UNIX_EPOCH,
};

#[derive(Debug, Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NetworkDef {
    pub kind: String,
    pub options: String,
}

#[derive(Debug, Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VagrantConfig {
    pub box_name: Option<String>,
    pub box_version: Option<String>,
    pub hostname: Option<String>,
    pub provider: Option<String>,
    pub vm_name: Option<String>,
    pub cpus: Option<u32>,
    pub memory_mb: Option<u64>,
    pub networks: Vec<NetworkDef>,
    pub provisioners: Vec<String>,
    pub machines: Vec<String>,
    pub triggers: u32,
    pub synced_folder_disabled: bool,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    pub name: String,
    pub provider: Option<String>,
    /// Provider-specific VM id (for Hyper-V: the VM GUID). `None` = not created.
    pub vm_id: Option<String>,
    pub box_name: Option<String>,
    pub box_version: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    pub id: String,
    pub name: String,
    pub path: String,
    pub root: String,
    pub vagrantfile: String,
    pub modified_ms: u64,
    pub config: VagrantConfig,
    pub machines: Vec<Machine>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BoxInfo {
    pub name: String,
    pub version: String,
    pub provider: String,
    pub arch: Option<String>,
    pub path: String,
    /// Bytes on disk.
    pub size: u64,
}

macro_rules! re {
    ($name:ident, $pattern:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).unwrap());
    };
}

re!(RE_BOX, r#"\.vm\.box\s*=\s*["']([^"']+)["']"#);
re!(RE_BOX_VERSION, r#"\.vm\.box_version\s*=\s*["']([^"']+)["']"#);
re!(RE_HOSTNAME, r#"\.vm\.hostname\s*=\s*["']([^"']+)["']"#);
re!(RE_PROVIDER, r#"\.vm\.provider\s+[:"']?([A-Za-z_]+)"#);
re!(
    RE_PROVIDER_BLOCK,
    r#"\.vm\.provider\s+[:"']?([A-Za-z_]+)["']?[^\n]*?\bdo\s*\|\s*(\w+)"#
);
re!(
    RE_NETWORK,
    r#"(?m)\.vm\.network\s+[:"']([A-Za-z_]+)["']?\s*,?\s*(.*)$"#
);
re!(
    RE_PROVISION,
    r#"\.vm\.provision\s+[:"']([A-Za-z_\-]+)["']?(?:\s*,\s*type:\s*[:"']([A-Za-z_]+))?"#
);
re!(RE_DEFINE, r#"\.vm\.define\s+[:"']([^"'\s,]+)"#);
re!(RE_TRIGGER, r#"\.trigger\.(?:before|after)\b"#);
re!(
    RE_SYNCED_DISABLED,
    r#"\.vm\.synced_folder\s+["']\.["']\s*,\s*["']/vagrant["'][^\n]*disabled:\s*true"#
);
re!(RE_QUOTES, r#"["']"#);

fn cap1(re: &Regex, text: &str) -> Option<String> {
    re.captures(text).map(|c| c[1].trim().to_string())
}

/// Lightweight, regex-based reading of the common Vagrantfile settings.
/// Full-line comments are ignored; everything else is best effort.
pub fn parse_vagrantfile(source: &str) -> VagrantConfig {
    let text: String = source
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n");

    let mut cfg = VagrantConfig {
        box_name: cap1(&RE_BOX, &text),
        box_version: cap1(&RE_BOX_VERSION, &text),
        hostname: cap1(&RE_HOSTNAME, &text),
        provider: cap1(&RE_PROVIDER, &text),
        triggers: RE_TRIGGER.find_iter(&text).count() as u32,
        synced_folder_disabled: RE_SYNCED_DISABLED.is_match(&text),
        ..Default::default()
    };

    // Provider block variables (`config.vm.provider "hyperv" do |h|`) tell us which
    // `h.cpus = ...` lines belong to the provider and not, say, to a trigger.
    if let Some(c) = RE_PROVIDER_BLOCK.captures(&text) {
        let provider = c[1].to_string();
        let var = regex::escape(&c[2]);
        let attr = Regex::new(&format!(
            r#"\b{var}\.(cpus|memory|vmname|name)\s*=\s*["']?([^"'\s#]+)"#
        ))
        .unwrap();
        for a in attr.captures_iter(&text) {
            let value = a[2].to_string();
            match &a[1] {
                "cpus" => cfg.cpus = cfg.cpus.or(value.parse().ok()),
                "memory" => cfg.memory_mb = cfg.memory_mb.or(value.parse().ok()),
                "vmname" => cfg.vm_name = cfg.vm_name.clone().or(Some(value)),
                "name" if provider != "hyperv" => {
                    cfg.vm_name = cfg.vm_name.clone().or(Some(value))
                }
                _ => {}
            }
        }
    }

    for c in RE_NETWORK.captures_iter(&text) {
        let options = RE_QUOTES.replace_all(c[2].trim(), "").trim().to_string();
        cfg.networks.push(NetworkDef { kind: c[1].to_string(), options });
    }

    for c in RE_PROVISION.captures_iter(&text) {
        let kind = c.get(2).map_or(&c[1], |m| m.as_str()).to_string();
        if !cfg.provisioners.contains(&kind) {
            cfg.provisioners.push(kind);
        }
    }

    for c in RE_DEFINE.captures_iter(&text) {
        let name = c[1].to_string();
        if !cfg.machines.contains(&name) {
            cfg.machines.push(name);
        }
    }

    cfg
}

fn read_trimmed(path: &Path) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Reads `.vagrant/machines/<name>/<provider>/` for each machine.
fn read_machines(env_dir: &Path, cfg: &VagrantConfig) -> Vec<Machine> {
    let names: Vec<String> = if cfg.machines.is_empty() {
        vec!["default".to_string()]
    } else {
        cfg.machines.clone()
    };

    names
        .into_iter()
        .map(|name| {
            let machine_dir = env_dir.join(".vagrant").join("machines").join(&name);
            let mut provider_dirs: Vec<PathBuf> = fs::read_dir(&machine_dir)
                .map(|rd| {
                    rd.filter_map(|e| e.ok())
                        .map(|e| e.path())
                        .filter(|p| p.is_dir())
                        .collect()
                })
                .unwrap_or_default();
            // Prefer the provider folder that actually holds a created VM.
            provider_dirs.sort_by_key(|p| !p.join("id").is_file());

            let dir = provider_dirs.first();
            let provider = dir
                .and_then(|d| d.file_name())
                .map(|n| n.to_string_lossy().into_owned())
                .or_else(|| cfg.provider.clone());
            let vm_id = dir.and_then(|d| read_trimmed(&d.join("id")));
            let meta: Option<serde_json::Value> = dir
                .and_then(|d| fs::read_to_string(d.join("box_meta")).ok())
                .and_then(|s| serde_json::from_str(&s).ok());
            let meta_str = |key: &str| {
                meta.as_ref()
                    .and_then(|m| m.get(key))
                    .and_then(|v| v.as_str())
                    .map(String::from)
            };

            Machine {
                name,
                provider,
                vm_id,
                box_name: meta_str("name"),
                box_version: meta_str("version"),
            }
        })
        .collect()
}

fn find_vagrantfile(dir: &Path) -> Option<PathBuf> {
    ["Vagrantfile", "vagrantfile"]
        .iter()
        .map(|n| dir.join(n))
        .find(|p| p.is_file())
}

fn load_environment(dir: &Path, root: &str) -> Option<Environment> {
    let vagrantfile = find_vagrantfile(dir)?;
    let source = fs::read_to_string(&vagrantfile).unwrap_or_default();
    let config = parse_vagrantfile(&source);
    let machines = read_machines(dir, &config);
    let modified_ms = fs::metadata(&vagrantfile)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    let path = dir.to_string_lossy().into_owned();
    Some(Environment {
        id: path.to_lowercase(),
        name: dir
            .file_name()
            .map_or_else(|| path.clone(), |n| n.to_string_lossy().into_owned()),
        path,
        root: root.to_string(),
        vagrantfile: vagrantfile.to_string_lossy().into_owned(),
        modified_ms,
        config,
        machines,
    })
}

#[tauri::command]
pub async fn scan_environments(roots: Vec<String>) -> Result<Vec<Environment>, String> {
    let mut envs = Vec::new();
    for root in &roots {
        let root_path = PathBuf::from(root);
        // A root can itself be an environment.
        if let Some(env) = load_environment(&root_path, root) {
            envs.push(env);
        }
        let Ok(entries) = fs::read_dir(&root_path) else {
            continue;
        };
        let mut dirs: Vec<PathBuf> = entries
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        dirs.sort_by_key(|p| p.to_string_lossy().to_lowercase());
        envs.extend(dirs.iter().filter_map(|d| load_environment(d, root)));
    }
    envs.dedup_by(|a, b| a.id == b.id);
    Ok(envs)
}

fn vagrant_home() -> Option<PathBuf> {
    std::env::var_os("VAGRANT_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".vagrant.d")))
}

fn subdirs(p: &Path) -> Vec<PathBuf> {
    fs::read_dir(p)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default()
}

fn file_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn dir_size(p: &Path, depth: u32) -> u64 {
    if depth > 6 {
        return 0;
    }
    fs::read_dir(p)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| e.metadata().ok().map(|m| (e.path(), m)))
                .map(|(path, m)| if m.is_dir() { dir_size(&path, depth + 1) } else { m.len() })
                .sum()
        })
        .unwrap_or(0)
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BoxUpdate {
    pub name: String,
    pub provider: String,
    pub current: Option<String>,
    pub latest: Option<String>,
    /// "current" | "outdated" | "unknown"
    pub status: String,
}

re!(RE_BOX_CURRENT, r"^\* '([^']+)' for '([^']+)'(?: \(v([^)]+)\))? is up to date");
re!(RE_BOX_OUTDATED, r"^\* '([^']+)' for '([^']+)' is outdated! Current: (\S+?)\.? Latest: (\S+?)\.?$");
re!(RE_BOX_OTHER, r"^\* '([^']+)' for '([^']+)'");

pub fn parse_outdated(out: &str) -> Vec<BoxUpdate> {
    out.lines()
        .map(str::trim)
        .filter_map(|l| {
            if let Some(c) = RE_BOX_OUTDATED.captures(l) {
                Some(BoxUpdate {
                    name: c[1].into(),
                    provider: c[2].into(),
                    current: Some(c[3].into()),
                    latest: Some(c[4].into()),
                    status: "outdated".into(),
                })
            } else if let Some(c) = RE_BOX_CURRENT.captures(l) {
                Some(BoxUpdate {
                    name: c[1].into(),
                    provider: c[2].into(),
                    current: c.get(3).map(|m| m.as_str().to_string()),
                    latest: c.get(3).map(|m| m.as_str().to_string()),
                    status: "current".into(),
                })
            } else {
                RE_BOX_OTHER.captures(l).map(|c| BoxUpdate {
                    name: c[1].into(),
                    provider: c[2].into(),
                    current: None,
                    latest: None,
                    status: "unknown".into(),
                })
            }
        })
        .collect()
}

/// Asks the box catalog which installed boxes have a newer version (~10 s).
#[tauri::command]
pub async fn box_outdated() -> Result<Vec<BoxUpdate>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = crate::jobs::capture_vagrant(None, &["box", "outdated", "--global"])?;
        let parsed = parse_outdated(&out.stdout);
        if parsed.is_empty() && out.code != Some(0) {
            return Err(out.stderr.trim().lines().next().unwrap_or("vagrant box outdated failed").to_string());
        }
        Ok(parsed)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lists installed boxes straight from `~/.vagrant.d/boxes` (much faster than
/// `vagrant box list`). Layout: `<name>/<version>/[<arch>/]<provider>/metadata.json`.
#[tauri::command]
pub async fn list_boxes() -> Result<Vec<BoxInfo>, String> {
    let Some(home) = vagrant_home() else {
        return Ok(vec![]);
    };
    let mut boxes = Vec::new();
    for name_dir in subdirs(&home.join("boxes")) {
        let name = file_name(&name_dir).replace("-VAGRANTSLASH-", "/");
        for version_dir in subdirs(&name_dir) {
            let version = file_name(&version_dir);
            for child in subdirs(&version_dir) {
                if child.join("metadata.json").is_file() {
                    boxes.push(BoxInfo {
                        name: name.clone(),
                        version: version.clone(),
                        provider: file_name(&child),
                        arch: None,
                        size: dir_size(&child, 0),
                        path: child.to_string_lossy().into_owned(),
                    });
                } else {
                    for provider_dir in subdirs(&child) {
                        boxes.push(BoxInfo {
                            name: name.clone(),
                            version: version.clone(),
                            provider: file_name(&provider_dir),
                            arch: Some(file_name(&child)),
                            size: dir_size(&provider_dir, 0),
                            path: provider_dir.to_string_lossy().into_owned(),
                        });
                    }
                }
            }
        }
    }
    Ok(boxes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hyperv_vagrantfile() {
        let src = r#"
Vagrant.configure("2") do |config|
  config.vm.box = "generic/ubuntu2204"
  config.vm.hostname = "damwan"
  config.vm.network "public_network", bridge: "Default Switch"
  config.vm.synced_folder ".", "/vagrant", disabled: true
  # config.vm.box = "commented/out"

  config.vm.provider "hyperv" do |h|
    h.vmname = "damwan"
    h.cpus = 16
    h.memory = 24000
    h.maxmemory = nil
  end

  config.trigger.after :up, :reload do |t|
    t.name = "Block private networks"
  end

  config.vm.provision "shell", inline: <<~'SHELL'
    echo hi
  SHELL
end
"#;
        let c = parse_vagrantfile(src);
        assert_eq!(c.box_name.as_deref(), Some("generic/ubuntu2204"));
        assert_eq!(c.hostname.as_deref(), Some("damwan"));
        assert_eq!(c.provider.as_deref(), Some("hyperv"));
        assert_eq!(c.vm_name.as_deref(), Some("damwan"));
        assert_eq!(c.cpus, Some(16));
        assert_eq!(c.memory_mb, Some(24000));
        assert_eq!(c.networks.len(), 1);
        assert_eq!(c.networks[0].kind, "public_network");
        assert_eq!(c.networks[0].options, "bridge: Default Switch");
        assert_eq!(c.provisioners, vec!["shell"]);
        assert_eq!(c.triggers, 1);
        assert!(c.synced_folder_disabled);
        assert!(c.machines.is_empty());
    }

    #[test]
    fn parses_box_outdated() {
        let out = "* 'generic/ubuntu2204' for 'hyperv' (v4.3.12) is up to date\n\
                   * 'bento/ubuntu-24.04' for 'hyperv' is outdated! Current: 202404.23.0. Latest: 202502.21.0\n\
                   * 'local/box' for 'hyperv' wasn't added from a catalog, no version information\n";
        let u = parse_outdated(out);
        assert_eq!(u.len(), 3);
        assert_eq!(u[0].status, "current");
        assert_eq!(u[0].current.as_deref(), Some("4.3.12"));
        assert_eq!(u[1].status, "outdated");
        assert_eq!(u[1].current.as_deref(), Some("202404.23.0"));
        assert_eq!(u[1].latest.as_deref(), Some("202502.21.0"));
        assert_eq!(u[2].status, "unknown");
    }

    #[test]
    fn parses_multi_machine() {
        let src = r#"
Vagrant.configure("2") do |config|
  config.vm.define "web" do |web|
    web.vm.box = "bento/ubuntu-24.04"
  end
  config.vm.define :db do |db|
    db.vm.provision "setup", type: "ansible"
  end
  config.vm.provider :virtualbox do |vb|
    vb.name = "cluster"
    vb.memory = "2048"
  end
end
"#;
        let c = parse_vagrantfile(src);
        assert_eq!(c.machines, vec!["web", "db"]);
        assert_eq!(c.provider.as_deref(), Some("virtualbox"));
        assert_eq!(c.vm_name.as_deref(), Some("cluster"));
        assert_eq!(c.memory_mb, Some(2048));
        assert_eq!(c.provisioners, vec!["ansible"]);
    }
}
