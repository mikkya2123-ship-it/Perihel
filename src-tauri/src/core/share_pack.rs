use crate::core::cf_modpack::ManualModDownload;
use crate::core::curseforge;
use crate::core::error::{AppError, AppResult};
use crate::core::http::{download_verified, HashKind};
use crate::core::models::Instance;
use crate::core::modrinth::{self, InstalledMod};
use crate::core::paths::{is_symlink_or_reparse, safe_id, sanitize_filename, Paths};
use crate::core::progress::Progress;
use crate::core::skins::{base64_decode, base64_encode};
use chrono::Utc;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const SHARE_PREFIX: &str = "PERIHEL1-";
pub const LEGACY_SHARE_PREFIX: &str = "HELIOS1-";
const MAX_CODE_CHARS: usize = 65_536;
const MAX_DECOMPRESSED_BYTES: u64 = 512 * 1024;
const MAX_CONFIG_TOTAL_BYTES: u64 = 20 * 1024 * 1024;
const MAX_CONFIG_FILE_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ShareServer {
    pub name: String,
    pub address: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ShareModEntry {
    /// "modrinth" | "curseforge" | "unknown"
    pub source: String,
    #[serde(default)]
    pub project_id: String,
    #[serde(default)]
    pub version_id: String,
    #[serde(default)]
    pub filename: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub sha1: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SharePack {
    pub v: u32,
    pub name: String,
    pub mc_version: String,
    pub loader: String,
    #[serde(default)]
    pub loader_version: Option<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub mods: Vec<ShareModEntry>,
    #[serde(default)]
    pub server: Option<ShareServer>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SharePackPreview {
    pub name: String,
    pub mc_version: String,
    pub loader: String,
    pub loader_version: Option<String>,
    pub notes: String,
    pub mod_count: usize,
    pub modrinth_count: usize,
    pub curseforge_count: usize,
    pub unknown_count: usize,
    pub config_count: usize,
    pub server: Option<ShareServer>,
    pub source_kind: String, // "code" | "file"
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ShareImportReport {
    pub installed_count: usize,
    pub configs_copied: usize,
    pub server_added: bool,
    pub manual_mods: Vec<ManualModDownload>,
}

fn to_b64url(bytes: &[u8]) -> String {
    base64_encode(bytes)
        .replace('+', "-")
        .replace('/', "_")
        .trim_end_matches('=')
        .to_string()
}

fn from_b64url(text: &str) -> AppResult<Vec<u8>> {
    let clean: String = text.trim().chars().filter(|c| !c.is_whitespace()).collect();
    let mut std_b64 = clean.replace('-', "+").replace('_', "/");
    while std_b64.len() % 4 != 0 {
        std_b64.push('=');
    }
    base64_decode(&std_b64)
}

fn sha1_file(path: &Path) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let mut h = Sha1::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Some(hex::encode(h.finalize()))
}

fn is_safe_config_file(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    let bad_ext = [".jar", ".exe", ".dll", ".bat", ".cmd", ".ps1", ".sh", ".vbs", ".bin"];
    if bad_ext.iter().any(|e| lower.ends_with(e)) {
        return false;
    }
    if modrinth::is_helios_internal_path(rel) {
        return false;
    }
    lower == "options.txt" || lower.starts_with("config/")
}

pub async fn build_share_pack(
    paths: &Paths,
    instance: &Instance,
    server: Option<ShareServer>,
) -> AppResult<SharePack> {
    let inst_dir = paths.instance_dir(&instance.id);
    let tracked = modrinth::read_tracked_mods(&inst_dir);
    let mods_dir = inst_dir.join("mods");

    let mut tracked_by_file: HashMap<String, InstalledMod> = HashMap::new();
    for m in tracked {
        if m.project_type == "mod" || m.project_type.is_empty() {
            tracked_by_file.insert(m.filename.to_ascii_lowercase(), m);
        }
    }

    let mut entries: Vec<ShareModEntry> = Vec::new();
    let mut unknown_hashes: Vec<(usize, String)> = Vec::new();

    if mods_dir.is_dir() && !is_symlink_or_reparse(&mods_dir) {
        let mut filenames: Vec<String> = std::fs::read_dir(&mods_dir)
            .map(|rd| {
                rd.flatten()
                    .filter(|e| e.path().is_file() && !is_symlink_or_reparse(&e.path()))
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .filter(|n| n.to_ascii_lowercase().ends_with(".jar"))
                    .collect()
            })
            .unwrap_or_default();
        filenames.sort();

        for fname in filenames.into_iter().take(400) {
            let path = mods_dir.join(&fname);
            let sha1 = sha1_file(&path).unwrap_or_default();
            if let Some(m) = tracked_by_file.get(&fname.to_ascii_lowercase()) {
                entries.push(ShareModEntry {
                    source: if m.source == "curseforge" || curseforge::is_cf_id(&m.project_id) {
                        "curseforge".into()
                    } else {
                        "modrinth".into()
                    },
                    project_id: m.project_id.clone(),
                    version_id: m.version_id.clone(),
                    filename: fname,
                    title: m.title.clone(),
                    sha1,
                });
            } else {
                let idx = entries.len();
                if sha1.len() == 40 {
                    unknown_hashes.push((idx, sha1.clone()));
                }
                entries.push(ShareModEntry {
                    source: "unknown".into(),
                    project_id: String::new(),
                    version_id: String::new(),
                    title: fname.trim_end_matches(".jar").to_string(),
                    filename: fname,
                    sha1,
                });
            }
        }
    }

    // Batch-resolve untracked mods by SHA-1 via Modrinth so even imported packs become 1-click installable!
    if !unknown_hashes.is_empty() {
        let only_hashes: Vec<String> = unknown_hashes.iter().map(|(_, h)| h.clone()).collect();
        if let Ok(found) = modrinth::lookup_versions_by_sha1(&only_hashes).await {
            for (idx, h) in unknown_hashes {
                if let Some(ver) = found.get(&h.to_ascii_lowercase()) {
                    if let Some(slot) = entries.get_mut(idx) {
                        slot.source = "modrinth".into();
                        slot.project_id = ver.project_id.clone();
                        slot.version_id = ver.id.clone();
                        if !ver.name.trim().is_empty() {
                            slot.title = ver.name.clone();
                        }
                    }
                }
            }
        }
    }

    let clean_server = server.and_then(|s| {
        let ip = s.address.trim().to_string();
        if ip.is_empty() {
            return None;
        }
        Some(ShareServer {
            name: if s.name.trim().is_empty() { ip.clone() } else { s.name.trim().chars().take(64).collect() },
            address: ip.chars().take(128).collect(),
        })
    });

    Ok(SharePack {
        v: 1,
        name: instance.name.trim().chars().take(60).collect(),
        mc_version: instance.version_id.clone(),
        loader: instance.loader.clone(),
        loader_version: instance.loader_version.clone(),
        notes: instance.notes.trim().chars().take(300).collect(),
        mods: entries,
        server: clean_server,
        created_at: Utc::now().to_rfc3339(),
    })
}

pub fn encode_share_code(pack: &SharePack) -> AppResult<String> {
    let json = serde_json::to_vec(pack)?;
    let mut enc = GzEncoder::new(Vec::new(), Compression::best());
    enc.write_all(&json)?;
    let gz = enc.finish()?;
    let code = format!("{SHARE_PREFIX}{}", to_b64url(&gz));
    if code.len() > MAX_CODE_CHARS {
        return Err(AppError::msg(
            "Сборка слишком большая для текстового кода — сохраните лёгкий файл .hpack.",
        ));
    }
    Ok(code)
}

pub fn decode_share_code(raw: &str) -> AppResult<SharePack> {
    let trimmed = raw.trim();
    if trimmed.len() > MAX_CODE_CHARS {
        return Err(AppError::msg("Код сборки слишком длинный"));
    }
    let payload = trimmed
        .strip_prefix(SHARE_PREFIX)
        .or_else(|| trimmed.strip_prefix(LEGACY_SHARE_PREFIX))
        .ok_or_else(|| AppError::msg("Код должен начинаться с PERIHEL1- или HELIOS1-"))?;
    let gz = from_b64url(payload).map_err(|_| AppError::msg("Повреждённый код сборки"))?;
    let dec = GzDecoder::new(&gz[..]);
    let mut raw_json = Vec::new();
    dec.take(MAX_DECOMPRESSED_BYTES + 1).read_to_end(&mut raw_json)?;
    if raw_json.len() as u64 > MAX_DECOMPRESSED_BYTES {
        return Err(AppError::msg("Распакованный код сборки превышает лимит"));
    }
    let pack: SharePack = serde_json::from_slice(&raw_json)
        .map_err(|e| AppError::msg(format!("Не удалось прочитать код сборки: {e}")))?;
    validate_pack(&pack)?;
    Ok(pack)
}

fn validate_pack(pack: &SharePack) -> AppResult<()> {
    if pack.v != 1 {
        return Err(AppError::msg("Неподдерживаемая версия формата сборки Perihel"));
    }
    let _ = safe_id(&pack.mc_version)?;
    if let Some(lv) = pack.loader_version.as_deref().filter(|s| !s.is_empty()) {
        let _ = safe_id(lv)?;
    }
    if !matches!(pack.loader.as_str(), "vanilla" | "fabric" | "quilt" | "forge" | "neoforge") {
        return Err(AppError::msg("Неизвестный загрузчик в сборке"));
    }
    if pack.mods.len() > 600 {
        return Err(AppError::msg("В сборке слишком много модов (максимум 600)"));
    }
    Ok(())
}

pub fn write_share_file(
    paths: &Paths,
    instance: &Instance,
    pack: &SharePack,
    include_configs: bool,
    output_path: &Path,
) -> AppResult<(u64, usize)> {
    if let Some(parent) = output_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = output_path.with_extension(format!("hpack.{}.tmp", uuid::Uuid::new_v4().simple()));
    let inst_dir = paths.instance_dir(&instance.id);
    let mut cfg_count = 0usize;

    let res = (|| -> AppResult<()> {
        let out = std::fs::File::create(&tmp)?;
        let mut zip = ZipWriter::new(out);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file("manifest.json", opts)
            .map_err(|e| AppError::msg(format!("Ошибка записи манифеста: {e}")))?;
        zip.write_all(&serde_json::to_vec_pretty(pack)?)?;

        if include_configs {
            let mut total_bytes = 0u64;
            let opt_file = inst_dir.join("options.txt");
            if opt_file.is_file() && !is_symlink_or_reparse(&opt_file) {
                if let Ok(len) = opt_file.metadata().map(|m| m.len()) {
                    if len <= MAX_CONFIG_FILE_BYTES {
                        let mut f = std::fs::File::open(&opt_file)?;
                        zip.start_file("configs/options.txt", opts)
                            .map_err(|e| AppError::msg(format!("Ошибка упаковки options.txt: {e}")))?;
                        total_bytes += std::io::copy(&mut f, &mut zip)?;
                        cfg_count += 1;
                    }
                }
            }
            let cfg_root = inst_dir.join("config");
            if cfg_root.is_dir() && !is_symlink_or_reparse(&cfg_root) {
                let mut stack = vec![(cfg_root, "config".to_string())];
                while let Some((cur, rel_dir)) = stack.pop() {
                    let Ok(entries) = std::fs::read_dir(&cur) else {
                        continue;
                    };
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if is_symlink_or_reparse(&p) {
                            continue;
                        }
                        let name = entry.file_name().to_string_lossy().to_string();
                        let rel = format!("{rel_dir}/{name}");
                        let Ok(ft) = entry.file_type() else {
                            continue;
                        };
                        if ft.is_dir() {
                            stack.push((p, rel));
                        } else if ft.is_file() && is_safe_config_file(&rel) {
                            let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
                            if len > MAX_CONFIG_FILE_BYTES || total_bytes + len > MAX_CONFIG_TOTAL_BYTES {
                                continue;
                            }
                            let mut f = std::fs::File::open(&p)?;
                            zip.start_file(format!("configs/{rel}"), opts)
                                .map_err(|e| AppError::msg(format!("Ошибка упаковки {rel}: {e}")))?;
                            total_bytes += std::io::copy(&mut f, &mut zip)?;
                            cfg_count += 1;
                        }
                    }
                }
            }
        }
        zip.finish()
            .map_err(|e| AppError::msg(format!("Ошибка завершения файла .hpack: {e}")))?;
        Ok(())
    })();

    if let Err(e) = res {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    std::fs::rename(&tmp, output_path)?;
    let size = std::fs::metadata(output_path).map(|m| m.len()).unwrap_or(0);
    Ok((size, cfg_count))
}

pub fn read_share_file(path: &Path) -> AppResult<(SharePack, usize)> {
    let f = std::fs::File::open(path)?;
    let mut zip = ZipArchive::new(f)
        .map_err(|e| AppError::msg(format!("Некорректный файл .hpack: {e}")))?;
    let mut config_count = 0usize;
    for i in 0..zip.len() {
        if let Ok(entry) = zip.by_index(i) {
            if !entry.is_dir() && entry.name().starts_with("configs/") {
                config_count += 1;
            }
        }
    }
    let entry = zip
        .by_name("manifest.json")
        .map_err(|_| AppError::msg("В файле .hpack отсутствует manifest.json"))?;
    let mut buf = Vec::new();
    entry.take(MAX_DECOMPRESSED_BYTES + 1).read_to_end(&mut buf)?;
    let pack: SharePack = serde_json::from_slice(&buf)
        .map_err(|e| AppError::msg(format!("Не удалось прочитать манифест .hpack: {e}")))?;
    validate_pack(&pack)?;
    Ok((pack, config_count))
}

pub fn preview_from_code(code: &str) -> AppResult<SharePackPreview> {
    let pack = decode_share_code(code)?;
    Ok(make_preview(&pack, 0, "code"))
}

pub fn preview_from_file(path: &Path) -> AppResult<SharePackPreview> {
    let (pack, cfg_count) = read_share_file(path)?;
    Ok(make_preview(&pack, cfg_count, "file"))
}

fn make_preview(pack: &SharePack, config_count: usize, source_kind: &str) -> SharePackPreview {
    let mut mr = 0;
    let mut cf = 0;
    let mut unk = 0;
    for m in &pack.mods {
        match m.source.as_str() {
            "modrinth" => mr += 1,
            "curseforge" => cf += 1,
            _ => unk += 1,
        }
    }
    SharePackPreview {
        name: pack.name.clone(),
        mc_version: pack.mc_version.clone(),
        loader: pack.loader.clone(),
        loader_version: pack.loader_version.clone(),
        notes: pack.notes.clone(),
        mod_count: pack.mods.len(),
        modrinth_count: mr,
        curseforge_count: cf,
        unknown_count: unk,
        config_count,
        server: pack.server.clone(),
        source_kind: source_kind.into(),
    }
}

pub async fn install_share_pack(
    paths: &Paths,
    instance: &Instance,
    pack: &SharePack,
    source_file: Option<&Path>,
    cf_api_key: Option<&str>,
    progress: &Progress,
) -> AppResult<ShareImportReport> {
    let inst_dir = paths.instance_dir(&instance.id);
    let mods_dir = inst_dir.join("mods");
    tokio::fs::create_dir_all(&mods_dir).await?;

    let mut installed_records: Vec<InstalledMod> = Vec::new();
    let mut manual_mods: Vec<ManualModDownload> = Vec::new();

    // 1. Extract configs if importing from .hpack file
    let mut configs_copied = 0usize;
    if let Some(file_path) = source_file {
        let p_clone = file_path.to_path_buf();
        let dir_clone = inst_dir.clone();
        let paths_clone = paths.clone();
        configs_copied = tokio::task::spawn_blocking(move || -> AppResult<usize> {
            let f = std::fs::File::open(&p_clone)?;
            let mut zip = ZipArchive::new(f)?;
            let mut count = 0usize;
            let mut total = 0u64;
            for i in 0..zip.len() {
                let entry = zip.by_index(i)?;
                if entry.is_dir() || entry.is_symlink() {
                    continue;
                }
                let raw = entry.name().replace('\\', "/");
                let Some(rel) = raw.strip_prefix("configs/") else {
                    continue;
                };
                if !is_safe_config_file(rel) {
                    continue;
                }
                let dest = paths_clone.safe_relative(&dir_clone, rel)?;
                if let Some(parent) = dest.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                let mut out = std::fs::File::create(&dest)?;
                let n = std::io::copy(&mut entry.take(MAX_CONFIG_FILE_BYTES + 1), &mut out)?;
                if n > MAX_CONFIG_FILE_BYTES {
                    drop(out);
                    let _ = std::fs::remove_file(&dest);
                    continue;
                }
                total += n;
                if total > MAX_CONFIG_TOTAL_BYTES {
                    break;
                }
                count += 1;
            }
            Ok(count)
        })
        .await
        .map_err(|e| AppError::msg(format!("Ошибка распаковки конфигов: {e}")))??;
    }

    // 2. Partition mods by source
    let mut mr_mods = Vec::new();
    let mut cf_mods = Vec::new();
    for m in &pack.mods {
        match m.source.as_str() {
            "modrinth" if !m.version_id.is_empty() => mr_mods.push(m.clone()),
            "curseforge" => cf_mods.push(m.clone()),
            _ => {
                manual_mods.push(ManualModDownload {
                    project_id: m.project_id.clone(),
                    file_id: m.version_id.clone(),
                    title: if m.title.is_empty() { m.filename.clone() } else { m.title.clone() },
                    filename: m.filename.clone(),
                    url: "https://modrinth.com/mods".into(),
                    folder: "mods".into(),
                    reason: "Не найден в каталогах — перенесите .jar вручную".into(),
                });
            }
        }
    }

    progress.stage("share", &format!("Устанавливаем {} модов…", mr_mods.len() + cf_mods.len()), (mr_mods.len() + cf_mods.len()).max(1) as u64);

    // 3. Download Modrinth mods in parallel
    let mr_ok = Arc::new(Mutex::new(Vec::<InstalledMod>::new()));
    let mr_fail = Arc::new(Mutex::new(Vec::<ManualModDownload>::new()));
    let prog_mr = progress.clone();
    let mods_dir_c = mods_dir.clone();
    let mut strm = stream::iter(mr_mods)
        .map(|entry| {
            let mr_ok = mr_ok.clone();
            let mr_fail = mr_fail.clone();
            let prog = prog_mr.clone();
            let mods_dir_c = mods_dir_c.clone();
            async move {
                match modrinth::version_by_id(&entry.version_id).await {
                    Ok(ver) => {
                        if let Some(file) = ver.primary_file() {
                            if let Ok(fname) = sanitize_filename(&file.filename) {
                                let dest = mods_dir_c.join(&fname);
                                let hash = if !file.hashes.sha512.is_empty() {
                                    Some((file.hashes.sha512.as_str(), HashKind::Sha512))
                                } else if !file.hashes.sha1.is_empty() {
                                    Some((file.hashes.sha1.as_str(), HashKind::Sha1))
                                } else {
                                    None
                                };
                                if download_verified(&file.url, &dest, if file.size > 0 { Some(file.size) } else { None }, hash).await.is_ok() {
                                    if let Ok(mut g) = mr_ok.lock() {
                                        g.push(InstalledMod {
                                            project_id: ver.project_id.clone(),
                                            title: if entry.title.is_empty() { ver.name.clone() } else { entry.title.clone() },
                                            version_id: ver.id.clone(),
                                            version_number: ver.version_number.clone(),
                                            filename: fname,
                                            project_type: "mod".into(),
                                            icon_url: None,
                                            installed_at: Utc::now().to_rfc3339(),
                                            file_size: file.size,
                                            source: "modrinth".into(),
                                        });
                                    }
                                    prog.advance(1);
                                    return;
                                }
                            }
                        }
                    }
                    Err(_) => {}
                }
                if let Ok(mut g) = mr_fail.lock() {
                    g.push(ManualModDownload {
                        project_id: entry.project_id.clone(),
                        file_id: entry.version_id.clone(),
                        title: if entry.title.is_empty() { entry.filename.clone() } else { entry.title.clone() },
                        filename: entry.filename.clone(),
                        url: format!("https://modrinth.com/mod/{}", entry.project_id),
                        folder: "mods".into(),
                        reason: "Не удалось скачать автоматически с Modrinth".into(),
                    });
                }
                prog.advance(1);
            }
        })
        .buffer_unordered(12);
    while strm.next().await.is_some() {}

    installed_records.extend(mr_ok.lock().map(|g| g.clone()).unwrap_or_default());
    if let Ok(g) = mr_fail.lock() {
        manual_mods.extend(g.iter().cloned());
    }

    // 4. Download CurseForge mods (or list links when API key missing / blocked)
    if !cf_mods.is_empty() {
        if let Some(key) = cf_api_key.map(str::trim).filter(|k| !k.is_empty()) {
            let mut file_ids = Vec::new();
            let mut parsed_pairs = Vec::new();
            for entry in &cf_mods {
                if let Ok((pid, fid)) = curseforge::parse_cf_version_id(&entry.version_id) {
                    file_ids.push(fid);
                    parsed_pairs.push((entry, pid, fid));
                } else {
                    manual_mods.push(ManualModDownload {
                        project_id: entry.project_id.clone(),
                        file_id: entry.version_id.clone(),
                        title: entry.title.clone(),
                        filename: entry.filename.clone(),
                        url: "https://www.curseforge.com/minecraft/mc-mods".into(),
                        folder: "mods".into(),
                        reason: "Некорректный ID файла CurseForge".into(),
                    });
                }
            }
            let bulk = curseforge::get_files_bulk(key, &file_ids).await.unwrap_or_default();
            let by_fid: HashMap<u64, _> = bulk.into_iter().map(|b| (b.file_id, b)).collect();
            for (entry, pid, fid) in parsed_pairs {
                if let Some(file) = by_fid.get(&fid) {
                    if let Some(url) = file.download_url.as_deref().filter(|u| curseforge::is_curseforge_cdn_url(u)) {
                        if let Ok(fname) = sanitize_filename(&file.file_name) {
                            let dest = mods_dir.join(&fname);
                            let hash = if file.sha1.len() == 40 { Some((file.sha1.as_str(), HashKind::Sha1)) } else { None };
                            if download_verified(url, &dest, if file.file_length > 0 { Some(file.file_length) } else { None }, hash).await.is_ok() {
                                installed_records.push(InstalledMod {
                                    project_id: format!("cf:{pid}"),
                                    title: entry.title.clone(),
                                    version_id: format!("cf:{pid}:{fid}"),
                                    version_number: file.display_name.clone(),
                                    filename: fname,
                                    project_type: "mod".into(),
                                    icon_url: None,
                                    installed_at: Utc::now().to_rfc3339(),
                                    file_size: file.file_length,
                                    source: "curseforge".into(),
                                });
                                progress.advance(1);
                                continue;
                            }
                        }
                    }
                }
                manual_mods.push(ManualModDownload {
                    project_id: pid.to_string(),
                    file_id: fid.to_string(),
                    title: entry.title.clone(),
                    filename: entry.filename.clone(),
                    url: format!("https://www.curseforge.com/projects/{pid}/files/{fid}"),
                    folder: "mods".into(),
                    reason: "Автор запретил API или ключ не подошёл".into(),
                });
                progress.advance(1);
            }
        } else {
            for entry in &cf_mods {
                let (pid, fid) = curseforge::parse_cf_version_id(&entry.version_id).unwrap_or((0, 0));
                let url = if pid > 0 && fid > 0 {
                    format!("https://www.curseforge.com/projects/{pid}/files/{fid}")
                } else {
                    "https://www.curseforge.com/minecraft/mc-mods".into()
                };
                manual_mods.push(ManualModDownload {
                    project_id: entry.project_id.clone(),
                    file_id: entry.version_id.clone(),
                    title: entry.title.clone(),
                    filename: entry.filename.clone(),
                    url,
                    folder: "mods".into(),
                    reason: "API-ключ CurseForge не задан".into(),
                });
                progress.advance(1);
            }
        }
    }

    if !installed_records.is_empty() {
        let _ = modrinth::write_tracked_mods(&inst_dir, &installed_records);
    }
    crate::core::http::save_verified_cache();
    progress.done("Сборка друга установлена");

    Ok(ShareImportReport {
        installed_count: installed_records.len(),
        configs_copied,
        server_added: false,
        manual_mods,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_share_code_and_rejects_bad_prefix() {
        let pack = SharePack {
            v: 1,
            name: "Атернос с друзьями".into(),
            mc_version: "1.20.1".into(),
            loader: "forge".into(),
            loader_version: Some("47.3.0".into()),
            notes: "Сборка на вечер".into(),
            mods: vec![ShareModEntry {
                source: "modrinth".into(),
                project_id: "P7dR8mSH".into(),
                version_id: "testVer1".into(),
                filename: "fabric-api.jar".into(),
                title: "Fabric API".into(),
                sha1: "0123456789abcdef0123456789abcdef01234567".into(),
            }],
            server: Some(ShareServer {
                name: "Наш Aternos".into(),
                address: "friends.aternos.me".into(),
            }),
            created_at: "2026-12-30T00:00:00Z".into(),
        };
        let code = encode_share_code(&pack).unwrap();
        assert!(code.starts_with("PERIHEL1-"));
        let decoded = decode_share_code(&code).unwrap();
        assert_eq!(decoded.name, pack.name);
        let legacy = format!("HELIOS1-{}", &code["PERIHEL1-".len()..]);
        let decoded_legacy = decode_share_code(&legacy).unwrap();
        assert_eq!(decoded_legacy.name, pack.name);
        assert_eq!(decoded.mods.len(), 1);
        assert_eq!(decoded.server.as_ref().unwrap().address, "friends.aternos.me");
        assert!(decode_share_code("INVALID-123").is_err());
    }
}
