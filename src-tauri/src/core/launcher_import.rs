use crate::core::auth::normalize_profile_uuid;
use crate::core::error::{AppError, AppResult};
use crate::core::paths::{is_symlink_or_reparse, safe_id, Paths};
use crate::core::progress::Progress;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExternalInstanceInfo {
    pub id: String,
    pub launcher: String, // "prism" | "freesm" | "modrinth" | "tlauncher" | "legacy"
    pub launcher_label: String,
    pub name: String,
    pub game_dir: String,
    pub mc_version: String,
    pub loader: String,
    pub loader_version: Option<String>,
    pub mod_count: usize,
    pub world_count: usize,
    pub resourcepack_count: usize,
    pub has_config: bool,
    pub has_shaderpacks: bool,
    pub has_options: bool,
    pub has_servers_dat: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExternalOfflineProfile {
    pub launcher: String,
    pub launcher_label: String,
    pub name: String,
    pub uuid: String,
    pub active: bool,
    pub source_file: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DetectedLauncherRoot {
    pub launcher: String,
    pub label: String,
    pub path: String,
    pub instance_count: usize,
    pub profile_count: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExternalDiscoveryResult {
    pub launchers: Vec<DetectedLauncherRoot>,
    pub instances: Vec<ExternalInstanceInfo>,
    pub profiles: Vec<ExternalOfflineProfile>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportExternalOptions {
    pub game_dir: String,
    pub name: String,
    pub mc_version: String,
    pub loader: String,
    #[serde(default)]
    pub loader_version: Option<String>,
    #[serde(default = "default_true")]
    pub include_mods: bool,
    #[serde(default = "default_true")]
    pub include_worlds: bool,
    #[serde(default = "default_true")]
    pub include_resourcepacks: bool,
    #[serde(default = "default_true")]
    pub include_shaderpacks: bool,
    #[serde(default = "default_true")]
    pub include_config: bool,
    #[serde(default = "default_true")]
    pub include_options: bool,
    #[serde(default = "default_true")]
    pub include_servers_dat: bool,
    #[serde(default)]
    pub source_label: String,
}

fn default_true() -> bool {
    true
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExternalImportSummary {
    pub files_copied: usize,
    pub bytes_copied: u64,
    pub mod_count: usize,
    pub world_count: usize,
}

fn launcher_label(id: &str) -> &'static str {
    match id {
        "prism" => "Prism Launcher",
        "freesm" => "Freesm Launcher",
        "modrinth" => "Modrinth App",
        "tlauncher" => "TLauncher",
        "legacy" => "Legacy Launcher",
        _ => "Другой лаунчер",
    }
}

fn count_matching_files(dir: &Path, exts: &[&str]) -> usize {
    if !dir.is_dir() || is_symlink_or_reparse(dir) {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| {
            let p = e.path();
            if is_symlink_or_reparse(&p) {
                return false;
            }
            if exts.is_empty() {
                return p.is_file() || p.is_dir();
            }
            let lower = e.file_name().to_string_lossy().to_ascii_lowercase();
            exts.iter().any(|ext| lower.ends_with(ext))
        })
        .count()
}

fn count_worlds(saves_dir: &Path) -> usize {
    if !saves_dir.is_dir() || is_symlink_or_reparse(saves_dir) {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(saves_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| {
            let p = e.path();
            !is_symlink_or_reparse(&p) && p.is_dir() && p.join("level.dat").is_file()
        })
        .count()
}

fn inspect_game_dir(
    launcher: &str,
    name: String,
    game_dir: PathBuf,
    mc_version: String,
    loader: String,
    loader_version: Option<String>,
) -> Option<ExternalInstanceInfo> {
    if !game_dir.is_dir() || is_symlink_or_reparse(&game_dir) {
        return None;
    }
    let mod_count = count_matching_files(&game_dir.join("mods"), &[".jar", ".jar.disabled"]);
    let world_count = count_worlds(&game_dir.join("saves"));
    let resourcepack_count = count_matching_files(&game_dir.join("resourcepacks"), &[".zip", ""]);
    let has_config = game_dir.join("config").is_dir();
    let has_shaderpacks = game_dir.join("shaderpacks").is_dir()
        && count_matching_files(&game_dir.join("shaderpacks"), &[".zip"]) > 0;
    let has_options = game_dir.join("options.txt").is_file();
    let has_servers_dat = game_dir.join("servers.dat").is_file();
    let id = format!(
        "{launcher}:{}",
        game_dir
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("inst")
            .chars()
            .take(40)
            .collect::<String>()
    );
    Some(ExternalInstanceInfo {
        id: format!("{id}:{}", mod_count + world_count * 100),
        launcher: launcher.to_string(),
        launcher_label: launcher_label(launcher).to_string(),
        name: name.trim().chars().take(60).collect(),
        game_dir: game_dir.to_string_lossy().into_owned(),
        mc_version,
        loader,
        loader_version,
        mod_count,
        world_count,
        resourcepack_count,
        has_config,
        has_shaderpacks,
        has_options,
        has_servers_dat,
    })
}

fn parse_ini_name(cfg_path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(cfg_path).ok()?;
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("name=") {
            let val = rest.trim();
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn parse_mmc_pack(path: &Path) -> (String, String, Option<String>) {
    let Ok(text) = std::fs::read_to_string(path) else {
        return (String::new(), "vanilla".into(), None);
    };
    let Ok(val) = serde_json::from_str::<Value>(&text) else {
        return (String::new(), "vanilla".into(), None);
    };
    let mut mc = String::new();
    let mut loader = "vanilla".to_string();
    let mut loader_ver: Option<String> = None;
    if let Some(comps) = val.get("components").and_then(|v| v.as_array()) {
        for c in comps {
            let uid = c.get("uid").and_then(|v| v.as_str()).unwrap_or("");
            let ver = c
                .get("version")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            match uid {
                "net.minecraft" => {
                    if let Some(v) = ver {
                        mc = v;
                    }
                }
                "net.fabricmc.fabric-loader" => {
                    loader = "fabric".into();
                    loader_ver = ver;
                }
                "org.quiltmc.quilt-loader" => {
                    loader = "quilt".into();
                    loader_ver = ver;
                }
                "net.neoforged" => {
                    loader = "neoforge".into();
                    loader_ver = ver;
                }
                "net.minecraftforge" => {
                    loader = "forge".into();
                    loader_ver = ver;
                }
                _ => {}
            }
        }
    }
    (mc, loader, loader_ver)
}

fn parse_prism_accounts(launcher: &str, accounts_path: &Path) -> Vec<ExternalOfflineProfile> {
    let Ok(text) = std::fs::read_to_string(accounts_path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&text) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let Some(arr) = val.get("accounts").and_then(|v| v.as_array()) else {
        return out;
    };
    for acc in arr {
        let typ = acc.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if !typ.eq_ignore_ascii_case("Offline") {
            continue;
        }
        let Some(profile) = acc.get("profile") else {
            continue;
        };
        let Some(name) = profile.get("name").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(raw_uuid) = profile.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        let Ok(uuid) = normalize_profile_uuid(raw_uuid) else {
            continue;
        };
        let active = acc.get("active").and_then(|v| v.as_bool()).unwrap_or(false);
        out.push(ExternalOfflineProfile {
            launcher: launcher.to_string(),
            launcher_label: launcher_label(launcher).to_string(),
            name: name.to_string(),
            uuid,
            active,
            source_file: accounts_path.to_string_lossy().into_owned(),
        });
    }
    out
}

fn scan_prism_like(launcher: &str, root: &Path) -> (Vec<ExternalInstanceInfo>, Vec<ExternalOfflineProfile>) {
    let mut instances = Vec::new();
    let inst_root = root.join("instances");
    if inst_root.is_dir() && !is_symlink_or_reparse(&inst_root) {
        if let Ok(entries) = std::fs::read_dir(&inst_root) {
            for entry in entries.flatten() {
                let dir = entry.path();
                if !dir.is_dir() || is_symlink_or_reparse(&dir) {
                    continue;
                }
                let folder_name = entry.file_name().to_string_lossy().to_string();
                if folder_name.starts_with('.') || folder_name.starts_with('_') {
                    continue;
                }
                let game_dir = if dir.join(".minecraft").is_dir() {
                    dir.join(".minecraft")
                } else if dir.join("minecraft").is_dir() {
                    dir.join("minecraft")
                } else {
                    continue;
                };
                let name = parse_ini_name(&dir.join("instance.cfg")).unwrap_or(folder_name);
                let (mc, loader, loader_ver) = parse_mmc_pack(&dir.join("mmc-pack.json"));
                if let Some(info) = inspect_game_dir(launcher, name, game_dir, mc, loader, loader_ver) {
                    instances.push(info);
                }
            }
        }
    }
    let profiles = parse_prism_accounts(launcher, &root.join("accounts.json"));
    (instances, profiles)
}

fn detect_version_from_json(json_path: &Path) -> Option<(String, String, Option<String>)> {
    let text = std::fs::read_to_string(json_path).ok()?;
    let val = serde_json::from_str::<Value>(&text).ok()?;
    let id = val.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
    let inherits = val.get("inheritsFrom").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
    let lower = id.to_ascii_lowercase();
    if let Some(base) = inherits {
        if lower.contains("neoforge") {
            let lv = id.strip_prefix("neoforge-").map(|s| s.to_string());
            return Some((base.to_string(), "neoforge".into(), lv));
        }
        if lower.contains("fabric") {
            let lv = id
                .strip_prefix("fabric-loader-")
                .and_then(|s| s.strip_suffix(&format!("-{base}")))
                .map(|s| s.to_string());
            return Some((base.to_string(), "fabric".into(), lv));
        }
        if lower.contains("quilt") {
            let lv = id
                .strip_prefix("quilt-loader-")
                .and_then(|s| s.strip_suffix(&format!("-{base}")))
                .map(|s| s.to_string());
            return Some((base.to_string(), "quilt".into(), lv));
        }
        if lower.contains("forge") {
            let lv = id
                .split("-forge-")
                .nth(1)
                .map(|s| s.to_string());
            return Some((base.to_string(), "forge".into(), lv));
        }
        return Some((base.to_string(), "vanilla".into(), None));
    }
    if lower.starts_with("forge ") {
        let mc = id[6..].trim();
        return Some((mc.to_string(), "forge".into(), None));
    }
    if lower.starts_with("fabric ") {
        let mc = id[7..].trim();
        return Some((mc.to_string(), "fabric".into(), None));
    }
    if id.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        return Some((id.to_string(), "vanilla".into(), None));
    }
    None
}

fn scan_version_hints_from_log(game_dir: &Path) -> (String, String, Option<String>) {
    let log_path = game_dir.join("logs").join("latest.log");
    let Ok(text) = std::fs::read_to_string(&log_path) else {
        return (String::new(), "vanilla".into(), None);
    };
    let head: String = text.lines().take(35).collect::<Vec<_>>().join("\n");
    let mut loader = "vanilla".to_string();
    let mut loader_ver: Option<String> = None;
    let mut mc = String::new();
    for line in head.lines() {
        let l = line.to_ascii_lowercase();
        if let Some(pos) = l.find("loading minecraft ") {
            let rest = &line[pos + 18..];
            let mut parts = rest.split_whitespace();
            if let Some(v) = parts.next() {
                mc = v.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-').to_string();
            }
            if l.contains("fabric loader") {
                loader = "fabric".into();
                if let Some(vp) = l.find("fabric loader ") {
                    loader_ver = line[vp + 14..].split_whitespace().next().map(|s| s.to_string());
                }
            } else if l.contains("quilt loader") {
                loader = "quilt".into();
            }
        } else if l.contains("modlauncher") && l.contains("neoforge") {
            loader = "neoforge".into();
        } else if l.contains("modlauncher") && l.contains("forge") {
            loader = "forge".into();
        }
    }
    (mc, loader, loader_ver)
}

fn scan_modrinth_app(root: &Path) -> Vec<ExternalInstanceInfo> {
    let profiles_dir = if root.join("profiles").is_dir() {
        root.join("profiles")
    } else if root.is_dir() && root.file_name().and_then(|s| s.to_str()) == Some("profiles") {
        root.to_path_buf()
    } else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(&profiles_dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() || is_symlink_or_reparse(&dir) {
            continue;
        }
        let folder = entry.file_name().to_string_lossy().to_string();
        let (mut name, mut mc, mut loader, mut loader_ver) = (folder.clone(), String::new(), "vanilla".to_string(), None);
        if let Ok(text) = std::fs::read_to_string(dir.join("profile.json")) {
            if let Ok(val) = serde_json::from_str::<Value>(&text) {
                if let Some(n) = val.get("name").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                    name = n.trim().to_string();
                }
                if let Some(g) = val.get("game_version").and_then(|v| v.as_str()) {
                    mc = g.trim().to_string();
                }
                if let Some(l) = val.get("loader").and_then(|v| v.as_str()) {
                    loader = l.trim().to_ascii_lowercase();
                }
                if let Some(lv) = val.get("loader_version").and_then(|v| v.as_str()) {
                    loader_ver = Some(lv.trim().to_string());
                }
            }
        }
        if mc.is_empty() {
            let (lmc, lload, lver) = scan_version_hints_from_log(&dir);
            if !lmc.is_empty() {
                mc = lmc;
                loader = lload;
                loader_ver = lver;
            }
        }
        if let Some(info) = inspect_game_dir("modrinth", name, dir, mc, loader, loader_ver) {
            out.push(info);
        }
    }
    out
}

fn scan_tlauncher_or_legacy(launcher: &str, game_dir: &Path) -> Vec<ExternalInstanceInfo> {
    if !game_dir.is_dir() || is_symlink_or_reparse(game_dir) {
        return Vec::new();
    }
    let mut out = Vec::new();
    let versions_dir = game_dir.join("versions");
    let mut best_mc = String::new();
    let mut best_loader = "vanilla".to_string();
    let mut best_lv: Option<String> = None;

    if versions_dir.is_dir() && !is_symlink_or_reparse(&versions_dir) {
        if let Ok(entries) = std::fs::read_dir(&versions_dir) {
            for entry in entries.flatten() {
                let vdir = entry.path();
                if !vdir.is_dir() || is_symlink_or_reparse(&vdir) {
                    continue;
                }
                let vname = entry.file_name().to_string_lossy().to_string();
                let json_path = vdir.join(format!("{vname}.json"));
                let parsed = detect_version_from_json(&json_path);
                let (vmc, vloader, vlv) = parsed.clone().unwrap_or_else(|| (String::new(), "vanilla".into(), None));
                if best_mc.is_empty() && !vmc.is_empty() {
                    best_mc = vmc.clone();
                    best_loader = vloader.clone();
                    best_lv = vlv.clone();
                }
                // Separate per-version instance folders (TLauncher / Legacy Launcher option)
                if vdir.join("mods").is_dir() || vdir.join("saves").is_dir() {
                    if let Some(info) = inspect_game_dir(launcher, vname.clone(), vdir, vmc, vloader, vlv) {
                        out.push(info);
                    }
                }
            }
        }
    }

    // Root game directory (.minecraft / legacy game/) if it has mods, worlds, or packs
    if game_dir.join("mods").is_dir() || game_dir.join("saves").is_dir() || game_dir.join("resourcepacks").is_dir() {
        let label = format!("{} (.minecraft)", launcher_label(launcher));
        if best_mc.is_empty() {
            let (lmc, lload, lver) = scan_version_hints_from_log(game_dir);
            best_mc = lmc;
            best_loader = lload;
            best_lv = lver;
        }
        if let Some(info) = inspect_game_dir(launcher, label, game_dir.to_path_buf(), best_mc, best_loader, best_lv) {
            out.insert(0, info);
        }
    }
    out
}

pub fn discover_external_launchers() -> ExternalDiscoveryResult {
    let mut launchers = Vec::new();
    let mut instances = Vec::new();
    let mut profiles = Vec::new();
    let mut seen_dirs: HashSet<PathBuf> = HashSet::new();

    let Some(data_dir) = dirs::data_dir() else {
        return ExternalDiscoveryResult { launchers, instances, profiles };
    };

    // 1. Prism Launcher
    let prism_dir = data_dir.join("PrismLauncher");
    if prism_dir.is_dir() {
        let (inst, prof) = scan_prism_like("prism", &prism_dir);
        launchers.push(DetectedLauncherRoot {
            launcher: "prism".into(),
            label: "Prism Launcher".into(),
            path: prism_dir.to_string_lossy().into_owned(),
            instance_count: inst.len(),
            profile_count: prof.len(),
        });
        for i in inst {
            if seen_dirs.insert(PathBuf::from(&i.game_dir)) {
                instances.push(i);
            }
        }
        profiles.extend(prof);
    }

    // 2. Freesm Launcher
    for candidate in [data_dir.join("FreesmLauncher"), data_dir.join("freesmlauncher")] {
        if candidate.is_dir() && seen_dirs.insert(candidate.clone()) {
            let (inst, prof) = scan_prism_like("freesm", &candidate);
            launchers.push(DetectedLauncherRoot {
                launcher: "freesm".into(),
                label: "Freesm Launcher".into(),
                path: candidate.to_string_lossy().into_owned(),
                instance_count: inst.len(),
                profile_count: prof.len(),
            });
            for i in inst {
                if seen_dirs.insert(PathBuf::from(&i.game_dir)) {
                    instances.push(i);
                }
            }
            profiles.extend(prof);
        }
    }

    // 3. Modrinth App
    for candidate in [data_dir.join("ModrinthApp"), data_dir.join("com.modrinth.theseus")] {
        if candidate.is_dir() {
            let inst = scan_modrinth_app(&candidate);
            if !inst.is_empty() || candidate.join("profiles").is_dir() {
                launchers.push(DetectedLauncherRoot {
                    launcher: "modrinth".into(),
                    label: "Modrinth App".into(),
                    path: candidate.to_string_lossy().into_owned(),
                    instance_count: inst.len(),
                    profile_count: 0,
                });
                for i in inst {
                    if seen_dirs.insert(PathBuf::from(&i.game_dir)) {
                        instances.push(i);
                    }
                }
            }
        }
    }

    // 4. Legacy Launcher
    let legacy_game = data_dir.join(".tlauncher").join("legacy").join("Minecraft").join("game");
    if legacy_game.is_dir() {
        let inst = scan_tlauncher_or_legacy("legacy", &legacy_game);
        launchers.push(DetectedLauncherRoot {
            launcher: "legacy".into(),
            label: "Legacy Launcher".into(),
            path: legacy_game.to_string_lossy().into_owned(),
            instance_count: inst.len(),
            profile_count: 0,
        });
        for i in inst {
            if seen_dirs.insert(PathBuf::from(&i.game_dir)) {
                instances.push(i);
            }
        }
    }

    // 5. TLauncher (.minecraft)
    let dot_mc = data_dir.join(".minecraft");
    if dot_mc.is_dir() {
        let inst = scan_tlauncher_or_legacy("tlauncher", &dot_mc);
        if !inst.is_empty() {
            launchers.push(DetectedLauncherRoot {
                launcher: "tlauncher".into(),
                label: "TLauncher / .minecraft".into(),
                path: dot_mc.to_string_lossy().into_owned(),
                instance_count: inst.len(),
                profile_count: 0,
            });
            for i in inst {
                if seen_dirs.insert(PathBuf::from(&i.game_dir)) {
                    instances.push(i);
                }
            }
        }
    }

    ExternalDiscoveryResult { launchers, instances, profiles }
}

pub fn scan_custom_external_folder(path: &Path) -> AppResult<ExternalDiscoveryResult> {
    if !path.is_dir() {
        return Err(AppError::msg("Указанная папка не найдена"));
    }
    let mut instances = Vec::new();
    let mut profiles = Vec::new();

    if path.join("instances").is_dir() {
        let label = if path.join("accounts.json").is_file() {
            let low = path.to_string_lossy().to_ascii_lowercase();
            if low.contains("freesm") { "freesm" } else { "prism" }
        } else {
            "prism"
        };
        let (inst, prof) = scan_prism_like(label, path);
        instances.extend(inst);
        profiles.extend(prof);
    } else if path.join("profiles").is_dir() {
        instances.extend(scan_modrinth_app(path));
    } else if path.join("mmc-pack.json").is_file() {
        let game_dir = if path.join(".minecraft").is_dir() {
            path.join(".minecraft")
        } else if path.join("minecraft").is_dir() {
            path.join("minecraft")
        } else {
            path.to_path_buf()
        };
        let name = parse_ini_name(&path.join("instance.cfg")).unwrap_or_else(|| {
            path.file_name().and_then(|s| s.to_str()).unwrap_or("Сборка").to_string()
        });
        let (mc, loader, lv) = parse_mmc_pack(&path.join("mmc-pack.json"));
        if let Some(info) = inspect_game_dir("prism", name, game_dir, mc, loader, lv) {
            instances.push(info);
        }
    } else if path.join("mods").is_dir() || path.join("saves").is_dir() || path.join("versions").is_dir() {
        instances.extend(scan_tlauncher_or_legacy("tlauncher", path));
    }

    let launchers = vec![DetectedLauncherRoot {
        launcher: "custom".into(),
        label: "Выбранная папка".into(),
        path: path.to_string_lossy().into_owned(),
        instance_count: instances.len(),
        profile_count: profiles.len(),
    }];
    Ok(ExternalDiscoveryResult { launchers, instances, profiles })
}

fn copy_tree_safe(
    src: &Path,
    dst: &Path,
    files_copied: &mut usize,
    bytes_copied: &mut u64,
    max_total_bytes: u64,
) -> AppResult<()> {
    if !src.is_dir() || is_symlink_or_reparse(src) {
        return Ok(());
    }
    std::fs::create_dir_all(dst)?;
    let mut stack = vec![(src.to_path_buf(), dst.to_path_buf())];
    while let Some((from_dir, to_dir)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&from_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if is_symlink_or_reparse(&p) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let lower = name.to_ascii_lowercase();
            if matches!(lower.as_str(), "session.lock" | ".helios" | "natives" | "crash-reports")
                || lower.ends_with(".part")
                || lower.ends_with(".tmp")
            {
                continue;
            }
            let dest = to_dir.join(&name);
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_dir() {
                std::fs::create_dir_all(&dest)?;
                stack.push((p, dest));
            } else if ft.is_file() {
                *files_copied += 1;
                if *files_copied > 40_000 {
                    return Err(AppError::msg("В переносимой сборке слишком много файлов (лимит 40 000)"));
                }
                let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
                *bytes_copied = bytes_copied.saturating_add(len);
                if *bytes_copied > max_total_bytes {
                    return Err(AppError::msg("Размер переносимой сборки превышает лимит 4 ГБ"));
                }
                std::fs::copy(&p, &dest)?;
            }
        }
    }
    Ok(())
}

pub async fn copy_external_instance(
    paths: &Paths,
    instance_id: &str,
    opts: &ImportExternalOptions,
    progress: &Progress,
) -> AppResult<ExternalImportSummary> {
    let src_root = PathBuf::from(opts.game_dir.trim());
    if !src_root.is_dir() || is_symlink_or_reparse(&src_root) {
        return Err(AppError::msg("Исходная папка сборки не найдена"));
    }
    let _ = safe_id(&opts.mc_version)?;
    let dst_root = paths.instance_dir(instance_id);
    let opts_c = opts.clone();
    let progress_c = progress.clone();
    progress.stage("import", &format!("Копируем файлы «{}»…", opts.name), 0);

    let summary = tokio::task::spawn_blocking(move || -> AppResult<ExternalImportSummary> {
        std::fs::create_dir_all(&dst_root)?;
        let mut files_copied = 0usize;
        let mut bytes_copied = 0u64;
        const MAX_BYTES: u64 = 4 * 1024 * 1024 * 1024;

        let dirs: &[(bool, &str)] = &[
            (opts_c.include_mods, "mods"),
            (opts_c.include_config, "config"),
            (opts_c.include_resourcepacks, "resourcepacks"),
            (opts_c.include_shaderpacks, "shaderpacks"),
            (opts_c.include_worlds, "saves"),
        ];
        for (enabled, rel) in dirs {
            if !*enabled {
                continue;
            }
            let src = src_root.join(rel);
            if src.is_dir() {
                progress_c.stage("import", &format!("Копируем {rel}/…"), 0);
                copy_tree_safe(&src, &dst_root.join(rel), &mut files_copied, &mut bytes_copied, MAX_BYTES)?;
            }
        }
        if opts_c.include_options {
            let src = src_root.join("options.txt");
            if src.is_file() && !is_symlink_or_reparse(&src) {
                bytes_copied = bytes_copied.saturating_add(std::fs::copy(&src, dst_root.join("options.txt"))?);
                files_copied += 1;
            }
        }
        if opts_c.include_servers_dat {
            let src = src_root.join("servers.dat");
            if src.is_file() && !is_symlink_or_reparse(&src) {
                bytes_copied = bytes_copied.saturating_add(std::fs::copy(&src, dst_root.join("servers.dat"))?);
                files_copied += 1;
            }
        }
        Ok(ExternalImportSummary {
            files_copied,
            bytes_copied,
            mod_count: count_matching_files(&dst_root.join("mods"), &[".jar", ".jar.disabled"]),
            world_count: count_worlds(&dst_root.join("saves")),
        })
    })
    .await
    .map_err(|e| AppError::msg(format!("Ошибка переноса файлов: {e}")))??;

    progress.done("Сборка перенесена");
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_prism_offline_accounts_and_mmc_pack() {
        let dir = std::env::temp_dir().join(format!("helios-prism-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let acc = dir.join("accounts.json");
        std::fs::write(
            &acc,
            r#"{
              "accounts": [
                { "type": "MSA", "profile": { "name": "Real", "id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" } },
                { "active": true, "type": "Offline", "profile": { "name": "Mixa", "id": "1122334455664777888899aabbccddee" } }
              ],
              "formatVersion": 3
            }"#,
        )
        .unwrap();
        let profiles = parse_prism_accounts("prism", &acc);
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].name, "Mixa");
        assert_eq!(profiles[0].uuid, "1122334455664777888899aabbccddee");
        assert!(profiles[0].active);

        let pack = dir.join("mmc-pack.json");
        std::fs::write(
            &pack,
            r#"{ "components": [
                { "uid": "net.minecraft", "version": "1.20.1" },
                { "uid": "net.minecraftforge", "version": "47.3.0" }
            ]}"#,
        )
        .unwrap();
        let (mc, loader, lv) = parse_mmc_pack(&pack);
        assert_eq!(mc, "1.20.1");
        assert_eq!(loader, "forge");
        assert_eq!(lv.as_deref(), Some("47.3.0"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
