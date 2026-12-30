use crate::core::curseforge::{self, BulkCfFileMeta, BulkCfModMeta};
use crate::core::error::{AppError, AppResult};
use crate::core::http::{download_verified, HashKind};
use crate::core::models::Instance;
use crate::core::modrinth::{self, InstalledMod, ModpackMeta};
use crate::core::paths::{atomic_write_bytes, safe_id, sanitize_filename, Paths};
use crate::core::progress::Progress;
use chrono::Utc;
use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const MAX_MANIFEST_BYTES: u64 = 8 * 1024 * 1024;
const MAX_OVERRIDE_ENTRIES: usize = 25_000;
const MAX_OVERRIDE_FILE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_OVERRIDE_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct CfManifest {
    #[serde(default)]
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    author: String,
    #[serde(default = "default_overrides")]
    overrides: String,
    minecraft: CfMinecraftSection,
    #[serde(default)]
    files: Vec<CfManifestFile>,
}

fn default_overrides() -> String {
    "overrides".to_string()
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct CfMinecraftSection {
    version: String,
    #[serde(default)]
    mod_loaders: Vec<CfModLoader>,
}

#[derive(Deserialize, Clone, Debug)]
struct CfModLoader {
    id: String,
    #[serde(default)]
    primary: bool,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CfManifestFile {
    #[serde(rename = "projectID")]
    pub project_id: u64,
    #[serde(rename = "fileID")]
    pub file_id: u64,
    #[serde(default = "default_true")]
    pub required: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug)]
pub struct CfModpackPlan {
    pub name: String,
    pub version: String,
    pub author: String,
    pub mc_version: String,
    pub loader: String,
    pub loader_version: Option<String>,
    pub overrides_dir: String,
    pub files: Vec<CfManifestFile>,
    pub archive_path: PathBuf,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ManualModDownload {
    pub project_id: String,
    pub file_id: String,
    pub title: String,
    pub filename: String,
    pub url: String,
    pub folder: String,
    pub reason: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CfModpackInstallReport {
    pub name: String,
    pub installed_count: usize,
    pub overrides_count: usize,
    pub used_api_key: bool,
    pub manual_mods: Vec<ManualModDownload>,
}

pub fn is_curseforge_modpack(archive_path: &Path) -> bool {
    let Ok(f) = std::fs::File::open(archive_path) else {
        return false;
    };
    let Ok(mut zip) = zip::ZipArchive::new(f) else {
        return false;
    };
    let has_cf = zip.by_name("manifest.json").is_ok();
    has_cf
}

pub fn parse_loader_string(raw: &str, mc_version: &str) -> (String, Option<String>) {
    let s = raw.trim();
    let lower = s.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("neoforge-") {
        let mut ver = s[s.len() - rest.len()..].trim().to_string();
        if mc_version == "1.20.1" && ver.starts_with("47.1.") {
            ver = format!("1.20.1-{ver}");
        }
        return ("neoforge".into(), safe_id(&ver).ok());
    }
    if let Some(rest) = lower.strip_prefix("forge-") {
        let raw_v = s[s.len() - rest.len()..].trim();
        let norm = raw_v
            .strip_prefix(&format!("{mc_version}-"))
            .unwrap_or(raw_v);
        return ("forge".into(), safe_id(norm).ok());
    }
    if let Some(rest) = lower.strip_prefix("fabric-") {
        let raw_v = s[s.len() - rest.len()..].trim();
        return ("fabric".into(), safe_id(raw_v).ok());
    }
    if let Some(rest) = lower.strip_prefix("quilt-") {
        let raw_v = s[s.len() - rest.len()..].trim();
        return ("quilt".into(), safe_id(raw_v).ok());
    }
    ("vanilla".into(), None)
}

pub fn resolve_local_cf_zip(archive_path: &Path) -> AppResult<CfModpackPlan> {
    if !archive_path.is_file() {
        return Err(AppError::msg("Файл модпака CurseForge не найден"));
    }
    let meta = std::fs::metadata(archive_path)?;
    if meta.len() > 2 * 1024 * 1024 * 1024 {
        return Err(AppError::msg("Архив модпака превышает лимит 2 ГБ"));
    }
    let file = std::fs::File::open(archive_path)?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|e| AppError::msg(format!("Некорректный ZIP-архив модпака: {e}")))?;
    let entry = zip
        .by_name("manifest.json")
        .map_err(|_| AppError::msg("В архиве не найден manifest.json (это не модпак CurseForge)"))?;
    let mut raw = Vec::new();
    entry.take(MAX_MANIFEST_BYTES + 1).read_to_end(&mut raw)?;
    if raw.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(AppError::msg("Файл manifest.json слишком большой"));
    }
    let manifest: CfManifest = serde_json::from_slice(&raw)
        .map_err(|e| AppError::msg(format!("Не удалось разобрать manifest.json: {e}")))?;

    let mc_version = safe_id(&manifest.minecraft.version)?;
    let primary_loader = manifest
        .minecraft
        .mod_loaders
        .iter()
        .find(|m| m.primary)
        .or_else(|| manifest.minecraft.mod_loaders.first());
    let (loader, loader_version) = primary_loader
        .map(|m| parse_loader_string(&m.id, &mc_version))
        .unwrap_or_else(|| ("vanilla".into(), None));

    let overrides_clean = manifest
        .overrides
        .trim()
        .trim_matches(|c| c == '/' || c == '\\')
        .replace('\\', "/");
    let overrides_dir = if overrides_clean.is_empty()
        || overrides_clean.contains("..")
        || overrides_clean.contains(':')
    {
        "overrides".to_string()
    } else {
        overrides_clean
    };

    let stem = archive_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("CurseForge Pack");
    let name = if manifest.name.trim().is_empty() {
        stem.to_string()
    } else {
        manifest.name.trim().to_string()
    };

    let files: Vec<CfManifestFile> = manifest
        .files
        .into_iter()
        .filter(|f| f.project_id > 0 && f.file_id > 0)
        .take(1500)
        .collect();

    Ok(CfModpackPlan {
        name: name.chars().take(60).collect(),
        version: manifest.version.trim().to_string(),
        author: manifest.author.trim().to_string(),
        mc_version,
        loader,
        loader_version,
        overrides_dir,
        files,
        archive_path: archive_path.to_path_buf(),
    })
}

pub async fn apply_cf_modpack(
    paths: &Paths,
    instance: &Instance,
    plan: &CfModpackPlan,
    cf_api_key: Option<&str>,
    progress: &Progress,
) -> AppResult<CfModpackInstallReport> {
    let instance_dir = paths.instance_dir(&instance.id);
    tokio::fs::create_dir_all(&instance_dir).await?;

    // 1. Copy overrides/ safely first
    progress.stage("modpack", &format!("Распаковка {}/ из модпака…", plan.overrides_dir), 0);
    let archive_clone = plan.archive_path.clone();
    let inst_dir_clone = instance_dir.clone();
    let paths_clone = paths.clone();
    let prefix = format!("{}/", plan.overrides_dir);

    let overrides_count = tokio::task::spawn_blocking(move || -> AppResult<usize> {
        let f = std::fs::File::open(&archive_clone)?;
        let mut archive = zip::ZipArchive::new(f)?;
        if archive.len() > MAX_OVERRIDE_ENTRIES {
            return Err(AppError::msg("В архиве модпака слишком много файлов"));
        }
        let mut total_written: u64 = 0;
        let mut copied_files = 0usize;
        for i in 0..archive.len() {
            let entry = archive.by_index(i)?;
            if entry.is_dir() || entry.is_symlink() {
                continue;
            }
            let raw = entry.name().replace('\\', "/");
            let Some(rel) = raw.strip_prefix(&prefix) else {
                continue;
            };
            if rel.is_empty() || modrinth::is_helios_internal_path(rel) {
                continue;
            }
            let dest = paths_clone.safe_relative(&inst_dir_clone, rel)?;
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = std::fs::File::create(&dest)?;
            let mut limited = entry.take(MAX_OVERRIDE_FILE_BYTES + 1);
            let n = std::io::copy(&mut limited, &mut out)?;
            if n > MAX_OVERRIDE_FILE_BYTES {
                drop(out);
                let _ = std::fs::remove_file(&dest);
                return Err(AppError::msg("Файл внутри overrides превышает 128 МБ"));
            }
            total_written = total_written.saturating_add(n);
            if total_written > MAX_OVERRIDE_TOTAL_BYTES {
                return Err(AppError::msg("Файлы overrides превышают 1 ГБ"));
            }
            copied_files += 1;
        }
        Ok(copied_files)
    })
    .await
    .map_err(|e| AppError::msg(format!("Ошибка распаковки overrides: {e}")))??;

    // 2. Resolve & download CurseForge files (graceful manual links when API key missing or author disabled API)
    let api_key = cf_api_key.map(str::trim).filter(|k| !k.is_empty());
    let mut manual_mods: Vec<ManualModDownload> = Vec::new();
    let mut tracked_added: Vec<InstalledMod> = Vec::new();
    let mut used_api_key = false;

    if !plan.files.is_empty() {
        let mut file_map: HashMap<u64, BulkCfFileMeta> = HashMap::new();
        let mut mod_map: HashMap<u64, BulkCfModMeta> = HashMap::new();

        if let Some(key) = api_key {
            progress.stage("modpack", "Запрашиваем список файлов у CurseForge…", 0);
            let file_ids: Vec<u64> = plan.files.iter().map(|f| f.file_id).collect();
            let mod_ids: Vec<u64> = {
                let mut seen = HashSet::new();
                plan.files
                    .iter()
                    .map(|f| f.project_id)
                    .filter(|id| seen.insert(*id))
                    .collect()
            };
            match curseforge::get_files_bulk(key, &file_ids).await {
                Ok(list) => {
                    used_api_key = true;
                    for item in list {
                        file_map.insert(item.file_id, item);
                    }
                    if let Ok(mods) = curseforge::get_mods_bulk(key, &mod_ids).await {
                        for m in mods {
                            mod_map.insert(m.mod_id, m);
                        }
                    }
                }
                Err(err) => {
                    // API key rejected/invalid — fall back cleanly to manual download links!
                    let reason = err.to_string();
                    for mf in &plan.files {
                        manual_mods.push(ManualModDownload {
                            project_id: mf.project_id.to_string(),
                            file_id: mf.file_id.to_string(),
                            title: format!("CurseForge #{}", mf.project_id),
                            filename: String::new(),
                            url: format!("https://www.curseforge.com/projects/{}/files/{}", mf.project_id, mf.file_id),
                            folder: "mods".into(),
                            reason: reason.clone(),
                        });
                    }
                }
            }
        } else {
            for mf in &plan.files {
                manual_mods.push(ManualModDownload {
                    project_id: mf.project_id.to_string(),
                    file_id: mf.file_id.to_string(),
                    title: format!("CurseForge #{}", mf.project_id),
                    filename: String::new(),
                    url: format!("https://www.curseforge.com/projects/{}/files/{}", mf.project_id, mf.file_id),
                    folder: "mods".into(),
                    reason: "API-ключ CurseForge не задан".into(),
                });
            }
        }

        if used_api_key {
            struct Job {
                mf: CfManifestFile,
                file: BulkCfFileMeta,
                meta: Option<BulkCfModMeta>,
                url: String,
                dest: PathBuf,
                folder: &'static str,
            }
            let mut jobs = Vec::new();
            for mf in &plan.files {
                let meta = mod_map.get(&mf.project_id).cloned();
                let folder = meta
                    .as_ref()
                    .map(|m| {
                        let pt = curseforge::project_type_for_class_id(m.class_id);
                        modrinth::folder_for_type(pt).unwrap_or("mods")
                    })
                    .unwrap_or("mods");
                let Some(file) = file_map.get(&mf.file_id).cloned() else {
                    let url = meta
                        .as_ref()
                        .map(|m| format!("{}/files/{}", m.website_url.trim_end_matches('/'), mf.file_id))
                        .unwrap_or_else(|| format!("https://www.curseforge.com/projects/{}/files/{}", mf.project_id, mf.file_id));
                    manual_mods.push(ManualModDownload {
                        project_id: mf.project_id.to_string(),
                        file_id: mf.file_id.to_string(),
                        title: meta.as_ref().map(|m| m.name.clone()).unwrap_or_else(|| format!("CurseForge #{}", mf.project_id)),
                        filename: String::new(),
                        url,
                        folder: folder.into(),
                        reason: "Файл не вернулся через API CurseForge".into(),
                    });
                    continue;
                };
                let safe_name = match sanitize_filename(&file.file_name) {
                    Ok(s) => s,
                    Err(_) => continue,
                };
                let Some(url) = file.download_url.clone().filter(|u| curseforge::is_curseforge_cdn_url(u)) else {
                    let dl_url = meta
                        .as_ref()
                        .filter(|m| !m.slug.is_empty())
                        .map(|m| {
                            let seg = match m.class_id {
                                12 => "texture-packs",
                                6552 => "shaders",
                                6945 => "data-packs",
                                _ => "mc-mods",
                            };
                            format!("https://www.curseforge.com/minecraft/{seg}/{}/download/{}", m.slug, mf.file_id)
                        })
                        .unwrap_or_else(|| format!("https://www.curseforge.com/projects/{}/files/{}", mf.project_id, mf.file_id));
                    manual_mods.push(ManualModDownload {
                        project_id: mf.project_id.to_string(),
                        file_id: mf.file_id.to_string(),
                        title: meta.as_ref().map(|m| m.name.clone()).unwrap_or_else(|| file.display_name.clone()),
                        filename: safe_name,
                        url: dl_url,
                        folder: folder.into(),
                        reason: "Автор запретил автоскачивание через API".into(),
                    });
                    continue;
                };
                jobs.push(Job {
                    mf: mf.clone(),
                    file,
                    meta,
                    url,
                    dest: instance_dir.join(folder).join(safe_name),
                    folder,
                });
            }

            let total_bytes: u64 = jobs.iter().fold(0u64, |acc, j| acc.saturating_add(j.file.file_length.max(1)));
            progress.stage("modpack", &format!("Скачивание {} модов CurseForge…", jobs.len()), total_bytes);

            let tracked_acc = Arc::new(Mutex::new(Vec::<InstalledMod>::new()));
            let failed_acc = Arc::new(Mutex::new(Vec::<ManualModDownload>::new()));
            let prog_outer = progress.clone();

            let mut strm = stream::iter(jobs)
                .map(|job| {
                    let tracked_acc = tracked_acc.clone();
                    let failed_acc = failed_acc.clone();
                    let prog = prog_outer.clone();
                    async move {
                        if let Some(parent) = job.dest.parent() {
                            let _ = tokio::fs::create_dir_all(parent).await;
                        }
                        let hash = if job.file.sha1.len() == 40 {
                            Some((job.file.sha1.as_str(), HashKind::Sha1))
                        } else {
                            None
                        };
                        let size_opt = if job.file.file_length > 0 { Some(job.file.file_length) } else { None };
                        match download_verified(&job.url, &job.dest, size_opt, hash).await {
                            Ok(()) => {
                                prog.advance(job.file.file_length.max(1));
                                let ptype = job
                                    .meta
                                    .as_ref()
                                    .map(|m| curseforge::project_type_for_class_id(m.class_id))
                                    .unwrap_or("mod");
                                let rec = InstalledMod {
                                    project_id: format!("cf:{}", job.mf.project_id),
                                    title: job.meta.as_ref().map(|m| m.name.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| job.file.display_name.clone()),
                                    version_id: format!("cf:{}:{}", job.mf.project_id, job.mf.file_id),
                                    version_number: job.file.display_name.clone(),
                                    filename: job.dest.file_name().and_then(|s| s.to_str()).unwrap_or(&job.file.file_name).to_string(),
                                    project_type: ptype.to_string(),
                                    icon_url: job.meta.as_ref().and_then(|m| m.icon_url.clone()),
                                    installed_at: Utc::now().to_rfc3339(),
                                    file_size: job.file.file_length,
                                    source: "curseforge".to_string(),
                                };
                                if let Ok(mut g) = tracked_acc.lock() {
                                    g.push(rec);
                                }
                            }
                            Err(err) => {
                                prog.advance(job.file.file_length.max(1));
                                let dl_url = job
                                    .meta
                                    .as_ref()
                                    .map(|m| format!("{}/files/{}", m.website_url.trim_end_matches('/'), job.mf.file_id))
                                    .unwrap_or_else(|| format!("https://www.curseforge.com/projects/{}/files/{}", job.mf.project_id, job.mf.file_id));
                                if let Ok(mut g) = failed_acc.lock() {
                                    g.push(ManualModDownload {
                                        project_id: job.mf.project_id.to_string(),
                                        file_id: job.mf.file_id.to_string(),
                                        title: job.meta.as_ref().map(|m| m.name.clone()).unwrap_or_else(|| job.file.display_name.clone()),
                                        filename: job.file.file_name.clone(),
                                        url: dl_url,
                                        folder: job.folder.into(),
                                        reason: format!("Ошибка загрузки: {err}"),
                                    });
                                }
                            }
                        }
                    }
                })
                .buffer_unordered(16);
            while strm.next().await.is_some() {}
            crate::core::http::save_verified_cache();

            tracked_added = tracked_acc.lock().map(|g| g.clone()).unwrap_or_default();
            if let Ok(g) = failed_acc.lock() {
                manual_mods.extend(g.iter().cloned());
            };
        }
    }

    if !tracked_added.is_empty() {
        let mut all = modrinth::read_tracked_mods(&instance_dir);
        all.extend(tracked_added.iter().cloned());
        let _ = modrinth::write_tracked_mods(&instance_dir, &all);
    }
    if !manual_mods.is_empty() {
        let pending_path = modrinth::meta_dir(&instance_dir).join("cf_manual_pending.json");
        let _ = atomic_write_bytes(&pending_path, &serde_json::to_vec_pretty(&manual_mods)?);
    }

    let meta = ModpackMeta {
        name: plan.name.clone(),
        version_id: "cf-zip".into(),
        project_id: "cf-zip".into(),
        project_title: plan.name.clone(),
        version_number: if plan.version.is_empty() { "1.0".into() } else { plan.version.clone() },
        summary: if plan.author.is_empty() {
            "Импортировано из модпака CurseForge (.zip)".into()
        } else {
            format!("Автор: {} · CurseForge (.zip)", plan.author)
        },
        icon_url: None,
        installed_at: Utc::now().to_rfc3339(),
        file_count: plan.files.len(),
    };
    let meta_path = modrinth::meta_dir(&instance_dir).join("modpack.json");
    let _ = atomic_write_bytes(&meta_path, &serde_json::to_vec_pretty(&meta)?);
    progress.done("Модпак CurseForge импортирован");

    Ok(CfModpackInstallReport {
        name: plan.name.clone(),
        installed_count: tracked_added.len(),
        overrides_count,
        used_api_key,
        manual_mods,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_curseforge_loader_strings() {
        assert_eq!(parse_loader_string("fabric-0.16.5", "1.21.1"), ("fabric".into(), Some("0.16.5".into())));
        assert_eq!(parse_loader_string("forge-47.3.0", "1.20.1"), ("forge".into(), Some("47.3.0".into())));
        assert_eq!(parse_loader_string("neoforge-47.1.106", "1.20.1"), ("neoforge".into(), Some("1.20.1-47.1.106".into())));
        assert_eq!(parse_loader_string("quilt-0.26.4", "1.21.1"), ("quilt".into(), Some("0.26.4".into())));
    }
}
