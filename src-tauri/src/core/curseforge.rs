use crate::core::error::{AppError, AppResult};
use crate::core::http::{client, download_verified, HashKind};
use crate::core::models::Instance;
use crate::core::modrinth::{
    self, InstalledMod, ModrinthFile, ModrinthGalleryImage, ModrinthHashes, ModrinthHit,
    ModrinthProject, ModrinthSearchResult, ModrinthVersion,
};
use crate::core::paths::{sanitize_filename, Paths};
use crate::core::progress::Progress;
use chrono::Utc;
use serde_json::{json, Value};
use std::collections::{HashSet, VecDeque};

pub const CURSEFORGE_API: &str = "https://api.curseforge.com/v1";
pub const MINECRAFT_GAME_ID: u32 = 432;
pub const CF_PREFIX: &str = "cf:";

pub fn is_cf_id(raw: &str) -> bool {
    raw.trim().starts_with(CF_PREFIX)
}

pub fn parse_cf_project_id(raw: &str) -> AppResult<u64> {
    let stripped = raw.trim().strip_prefix(CF_PREFIX).unwrap_or(raw.trim());
    let num_part = stripped.split(':').next().unwrap_or(stripped);
    let id = num_part
        .parse::<u64>()
        .map_err(|_| AppError::msg("Некорректный идентификатор проекта CurseForge"))?;
    if id == 0 {
        return Err(AppError::msg("Некорректный идентификатор проекта CurseForge"));
    }
    Ok(id)
}

pub fn parse_cf_version_id(raw: &str) -> AppResult<(u64, u64)> {
    let stripped = raw
        .trim()
        .strip_prefix(CF_PREFIX)
        .ok_or_else(|| AppError::msg("Некорректный идентификатор файла CurseForge"))?;
    let Some((mod_s, file_s)) = stripped.split_once(':') else {
        return Err(AppError::msg("Некорректный идентификатор файла CurseForge"));
    };
    let mod_id = mod_s
        .parse::<u64>()
        .map_err(|_| AppError::msg("Некорректный идентификатор мода CurseForge"))?;
    let file_id = file_s
        .parse::<u64>()
        .map_err(|_| AppError::msg("Некорректный идентификатор файла CurseForge"))?;
    if mod_id == 0 || file_id == 0 {
        return Err(AppError::msg("Некорректный идентификатор файла CurseForge"));
    }
    Ok((mod_id, file_id))
}

pub fn is_curseforge_cdn_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(host) = parsed.host_str().map(|h| h.to_ascii_lowercase()) else {
        return false;
    };
    host == "edge.forgecdn.net"
        || host == "mediafilez.forgecdn.net"
        || host == "media.forgecdn.net"
        || host.ends_with(".forgecdn.net")
        || host == "www.curseforge.com"
        || host == "curseforge.com"
        || host.ends_with(".curseforge.com")
}

pub fn class_id_for_type(project_type: &str) -> AppResult<u32> {
    match project_type {
        "mod" => Ok(6),
        "modpack" => Ok(4471),
        "shader" => Ok(6552),
        "resourcepack" => Ok(12),
        "datapack" => Ok(6945),
        other => Err(AppError::msg(format!(
            "Неизвестный тип контента CurseForge: {other}"
        ))),
    }
}

pub fn project_type_for_class_id(class_id: u64) -> &'static str {
    match class_id {
        4471 => "modpack",
        6552 => "shader",
        12 => "resourcepack",
        6945 => "datapack",
        _ => "mod",
    }
}

pub fn loader_type_id(loader: &str) -> Option<u32> {
    match loader.trim().to_ascii_lowercase().as_str() {
        "forge" => Some(1),
        "fabric" => Some(4),
        "quilt" => Some(5),
        "neoforge" => Some(6),
        _ => None,
    }
}

fn sort_field_id(index: &str) -> u32 {
    match index {
        "downloads" => 6,  // TotalDownloads
        "follows" => 2,    // Popularity
        "newest" => 11,    // ReleasedDate
        "updated" => 3,    // LastUpdated
        _ => 2,            // Popularity / best general relevance
    }
}

fn loader_allowed(project_type: &str) -> bool {
    matches!(project_type, "mod" | "modpack")
}

fn connection_error(action: &str, error: &reqwest::Error) -> AppError {
    let reason = if error.is_timeout() {
        "сервер не ответил вовремя"
    } else if error.is_connect() {
        "не удалось установить соединение"
    } else {
        "сетевая ошибка"
    };
    AppError::msg(format!(
        "{action}: {reason}. Проверьте подключение к интернету и повторите запрос."
    ))
}

fn status_error(status: reqwest::StatusCode, context: &str) -> AppError {
    match status.as_u16() {
        401 | 403 => AppError::msg(
            "CurseForge отклонил API-ключ (HTTP 401/403). Проверьте ключ в разделе «Настройки → CurseForge».",
        ),
        404 => AppError::msg(format!("{context} не найден на CurseForge (HTTP 404).")),
        429 => AppError::msg(
            "CurseForge временно ограничил частоту запросов. Повторите через несколько секунд.",
        ),
        code => AppError::msg(format!("{context}: CurseForge вернул HTTP {code}.")),
    }
}

async fn cf_get_json(api_key: &str, path: &str, query: &[(&str, String)]) -> AppResult<Value> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err(AppError::msg(
            "Не задан API-ключ CurseForge. Добавьте бесплатный ключ с console.curseforge.com в Настройках.",
        ));
    }
    let mut req = client()
        .get(format!("{CURSEFORGE_API}{path}"))
        .header("x-api-key", key)
        .header("Accept", "application/json");
    if !query.is_empty() {
        req = req.query(query);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| connection_error("Не удалось связаться с CurseForge", &e))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(status_error(status, "Запрос к CurseForge"));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| AppError::msg(format!("Некорректный ответ CurseForge API: {e}")))
}

pub(crate) async fn cf_post_json(api_key: &str, path: &str, body: &Value) -> AppResult<Value> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err(AppError::msg(
            "Не задан API-ключ CurseForge. Добавьте бесплатный ключ с console.curseforge.com в Настройках.",
        ));
    }
    let resp = client()
        .post(format!("{CURSEFORGE_API}{path}"))
        .header("x-api-key", key)
        .header("Accept", "application/json")
        .json(body)
        .send()
        .await
        .map_err(|e| connection_error("Не удалось связаться с CurseForge", &e))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(status_error(status, "Запрос к CurseForge"));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| AppError::msg(format!("Некорректный ответ CurseForge API: {e}")))
}

#[derive(Clone, Debug)]
pub struct BulkCfFileMeta {
    pub file_id: u64,
    pub mod_id: u64,
    pub file_name: String,
    pub display_name: String,
    pub download_url: Option<String>,
    pub file_length: u64,
    pub sha1: String,
}

#[derive(Clone, Debug)]
pub struct BulkCfModMeta {
    pub mod_id: u64,
    pub name: String,
    pub slug: String,
    pub website_url: String,
    pub author: String,
    pub icon_url: Option<String>,
    pub class_id: u64,
}

/// Fetches up to hundreds of CurseForge file descriptors in batches of 100 via `POST /v1/mods/files`.
pub async fn get_files_bulk(api_key: &str, file_ids: &[u64]) -> AppResult<Vec<BulkCfFileMeta>> {
    let mut out = Vec::new();
    for chunk in file_ids.chunks(100) {
        let body = json!({ "fileIds": chunk });
        let resp = cf_post_json(api_key, "/mods/files", &body).await?;
        if let Some(arr) = resp.get("data").and_then(|v| v.as_array()) {
            for item in arr {
                let Some(file_id) = item.get("id").and_then(|v| v.as_u64()) else {
                    continue;
                };
                let mod_id = item.get("modId").and_then(|v| v.as_u64()).unwrap_or(0);
                let file_name = item.get("fileName").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                let display_name = item.get("displayName").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                let download_url = clean_cf_url(item.get("downloadUrl").and_then(|v| v.as_str()));
                let file_length = item.get("fileLength").and_then(|v| v.as_u64()).unwrap_or(0);
                let sha1 = extract_sha1_hash(item.get("hashes").and_then(|v| v.as_array()).map(|v| &**v));
                out.push(BulkCfFileMeta {
                    file_id,
                    mod_id,
                    file_name,
                    display_name,
                    download_url,
                    file_length,
                    sha1,
                });
            }
        }
    }
    Ok(out)
}

/// Fetches metadata for CurseForge mods in batches of 100 via `POST /v1/mods`.
pub async fn get_mods_bulk(api_key: &str, mod_ids: &[u64]) -> AppResult<Vec<BulkCfModMeta>> {
    let mut out = Vec::new();
    for chunk in mod_ids.chunks(100) {
        let body = json!({ "modIds": chunk });
        let resp = cf_post_json(api_key, "/mods", &body).await?;
        if let Some(arr) = resp.get("data").and_then(|v| v.as_array()) {
            for item in arr {
                let Some(mod_id) = item.get("id").and_then(|v| v.as_u64()) else {
                    continue;
                };
                let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                let slug = item.get("slug").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                let website_url = item
                    .get("links")
                    .and_then(|l| l.get("websiteUrl"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| s.starts_with("https://"))
                    .unwrap_or_else(|| format!("https://www.curseforge.com/projects/{mod_id}"));
                let author = item
                    .get("authors")
                    .and_then(|v| v.as_array())
                    .and_then(|a| a.first())
                    .and_then(|o| o.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let icon_url = clean_cf_url(item.get("logo").and_then(|l| l.get("thumbnailUrl")).and_then(|v| v.as_str()));
                let class_id = item.get("classId").and_then(|v| v.as_u64()).unwrap_or(6);
                out.push(BulkCfModMeta {
                    mod_id,
                    name,
                    slug,
                    website_url,
                    author,
                    icon_url,
                    class_id,
                });
            }
        }
    }
    Ok(out)
}

pub async fn validate_key(api_key: &str) -> AppResult<()> {
    // `/v1/categories` is cached publicly at CloudFront and returns 200 even without a valid key;
    // `/v1/mods/search` strictly enforces `x-api-key`.
    let query = vec![
        ("gameId", MINECRAFT_GAME_ID.to_string()),
        ("pageSize", "1".to_string()),
    ];
    let _ = cf_get_json(api_key, "/mods/search", &query).await?;
    Ok(())
}

fn parse_file_game_versions_and_loaders(raw: &[Value]) -> (Vec<String>, Vec<String>) {
    let mut game_versions = Vec::new();
    let mut loaders = Vec::new();
    for entry in raw {
        let Some(s) = entry.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let lower = s.to_ascii_lowercase();
        match lower.as_str() {
            "forge" | "fabric" | "quilt" | "neoforge" => {
                if !loaders.iter().any(|l| l == &lower) {
                    loaders.push(lower);
                }
            }
            "client" | "server" => {}
            _ => {
                if s.chars().next().is_some_and(|c| c.is_ascii_digit())
                    && !game_versions.iter().any(|v| v == s)
                {
                    game_versions.push(s.to_string());
                }
            }
        }
    }
    (game_versions, loaders)
}

fn map_cf_release_type(code: u64) -> String {
    match code {
        1 => "release".to_string(),
        2 => "beta".to_string(),
        3 => "alpha".to_string(),
        _ => "release".to_string(),
    }
}

fn clean_cf_url(raw: Option<&str>) -> Option<String> {
    let url = raw?.trim();
    if url.starts_with("https://") && !url.chars().any(char::is_whitespace) {
        Some(url.to_string())
    } else {
        None
    }
}

fn extract_sha1_hash(hashes: Option<&[Value]>) -> String {
    let Some(list) = hashes else {
        return String::new();
    };
    for h in list {
        // CurseForge hash algo: 1 = SHA1, 2 = MD5
        if h.get("algo").and_then(|v| v.as_u64()) == Some(1) {
            if let Some(val) = h.get("value").and_then(|v| v.as_str()) {
                let clean = val.trim().to_ascii_lowercase();
                if clean.len() == 40 && clean.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return clean;
                }
            }
        }
    }
    String::new()
}

fn map_cf_mod_to_hit(val: &Value, fallback_type: &str) -> Option<ModrinthHit> {
    let id = val.get("id").and_then(|v| v.as_u64())?;
    let title = val.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if title.is_empty() {
        return None;
    }
    let class_id = val.get("classId").and_then(|v| v.as_u64()).unwrap_or(0);
    let project_type = if class_id > 0 {
        project_type_for_class_id(class_id).to_string()
    } else {
        fallback_type.to_string()
    };
    let author = val
        .get("authors")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|a| a.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let cats: Vec<String> = val
        .get("categories")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c.get("name").and_then(|v| v.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let mut versions: Vec<String> = Vec::new();
    if let Some(idx_list) = val.get("latestFilesIndexes").and_then(|v| v.as_array()) {
        for item in idx_list {
            if let Some(gv) = item.get("gameVersion").and_then(|v| v.as_str()) {
                if !gv.is_empty() && !versions.iter().any(|x| x == gv) {
                    versions.push(gv.to_string());
                }
            }
        }
    }
    let website_url = val
        .pointer("/links/websiteUrl")
        .and_then(|v| v.as_str())
        .and_then(|u| clean_cf_url(Some(u)));
    let icon_url = val
        .pointer("/logo/thumbnailUrl")
        .or_else(|| val.pointer("/logo/url"))
        .and_then(|v| v.as_str())
        .and_then(|u| clean_cf_url(Some(u)));

    Some(ModrinthHit {
        project_id: format!("{CF_PREFIX}{id}"),
        project_type,
        slug: val.get("slug").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        title,
        description: val.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        author,
        display_categories: cats.clone(),
        categories: cats,
        versions,
        downloads: val.get("downloadCount").and_then(|v| v.as_u64()).unwrap_or(0),
        follows: val.get("thumbsUpCount").and_then(|v| v.as_u64()).unwrap_or(0),
        icon_url,
        date_modified: val.get("dateModified").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        latest_version: None,
        color: None,
        source: "curseforge".to_string(),
        website_url,
    })
}

fn map_cf_file_to_version(val: &Value, mod_id: u64) -> Option<ModrinthVersion> {
    let file_id = val.get("id").and_then(|v| v.as_u64())?;
    let file_name = val
        .get("fileName")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if file_name.is_empty() {
        return None;
    }
    let display_name = val
        .get("displayName")
        .and_then(|v| v.as_str())
        .unwrap_or(&file_name)
        .trim()
        .to_string();
    let version_number = extract_version_label(&display_name, &file_name);
    let release_code = val.get("releaseType").and_then(|v| v.as_u64()).unwrap_or(1);
    let raw_gvs = val
        .get("gameVersions")
        .and_then(|v| v.as_array())
        .map(|v| v.as_slice())
        .unwrap_or(&[]);
    let (game_versions, loaders) = parse_file_game_versions_and_loaders(raw_gvs);
    let download_url = val
        .get("downloadUrl")
        .and_then(|v| v.as_str())
        .and_then(|u| clean_cf_url(Some(u)))
        .filter(|u| is_curseforge_cdn_url(u))
        .unwrap_or_default();
    let sha1 = extract_sha1_hash(val.get("hashes").and_then(|v| v.as_array()).map(|v| v.as_slice()));
    let size = val.get("fileLength").and_then(|v| v.as_u64()).unwrap_or(0);
    let dependencies: Vec<Value> = val
        .get("dependencies")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|d| {
                    let rel = d.get("relationType").and_then(|v| v.as_u64()).unwrap_or(0);
                    let dep_mod_id = d.get("modId").and_then(|v| v.as_u64())?;
                    if rel == 3 && dep_mod_id > 0 {
                        Some(json!({
                            "project_id": format!("{CF_PREFIX}{dep_mod_id}"),
                            "dependency_type": "required"
                        }))
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    Some(ModrinthVersion {
        id: format!("{CF_PREFIX}{mod_id}:{file_id}"),
        project_id: format!("{CF_PREFIX}{mod_id}"),
        name: display_name,
        version_number,
        version_type: map_cf_release_type(release_code),
        game_versions,
        loaders,
        date_published: val.get("fileDate").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        downloads: val.get("downloadCount").and_then(|v| v.as_u64()).unwrap_or(0),
        files: vec![ModrinthFile {
            filename: file_name,
            url: download_url,
            primary: true,
            size,
            hashes: ModrinthHashes {
                sha1,
                sha512: String::new(),
            },
        }],
        dependencies,
        source: "curseforge".to_string(),
    })
}

fn extract_version_label(display_name: &str, file_name: &str) -> String {
    let base = file_name
        .strip_suffix(".jar")
        .or_else(|| file_name.strip_suffix(".zip"))
        .unwrap_or(file_name);
    if !display_name.is_empty() && display_name.len() <= 48 {
        display_name.to_string()
    } else {
        base.to_string()
    }
}

pub async fn search(
    api_key: &str,
    query: &str,
    project_type: &str,
    loader: &str,
    game_version: &str,
    index: &str,
    offset: u32,
    limit: u32,
) -> AppResult<ModrinthSearchResult> {
    let class_id = class_id_for_type(project_type)?;
    let limit = limit.clamp(1, 50);
    let mut params = vec![
        ("gameId", MINECRAFT_GAME_ID.to_string()),
        ("classId", class_id.to_string()),
        ("sortField", sort_field_id(index).to_string()),
        ("sortOrder", "desc".to_string()),
        ("index", offset.to_string()),
        ("pageSize", limit.to_string()),
    ];
    let q = query.trim();
    if !q.is_empty() {
        params.push(("searchFilter", q.to_string()));
    }
    let gv = game_version.trim();
    if !gv.is_empty() {
        params.push(("gameVersion", gv.to_string()));
    }
    if loader_allowed(project_type) {
        if let Some(lid) = loader_type_id(loader) {
            params.push(("modLoaderType", lid.to_string()));
        }
    }
    let json = cf_get_json(api_key, "/mods/search", &params).await?;
    let hits: Vec<ModrinthHit> = json
        .get("data")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| map_cf_mod_to_hit(item, project_type))
                .collect()
        })
        .unwrap_or_default();
    let total_hits = json
        .pointer("/pagination/totalCount")
        .and_then(|v| v.as_u64())
        .unwrap_or(hits.len() as u64)
        .min(10_000) as u32;
    Ok(ModrinthSearchResult {
        hits,
        offset,
        limit,
        total_hits,
    })
}

pub async fn project(api_key: &str, project_id: &str) -> AppResult<ModrinthProject> {
    let id = parse_cf_project_id(project_id)?;
    let mod_json = cf_get_json(api_key, &format!("/mods/{id}"), &[]).await?;
    let data = mod_json
        .get("data")
        .ok_or_else(|| AppError::msg("CurseForge вернул пустые данные проекта"))?;
    let desc_html = cf_get_json(api_key, &format!("/mods/{id}/description"), &[])
        .await
        .ok()
        .and_then(|v| v.get("data").and_then(|d| d.as_str()).map(|s| s.to_string()))
        .unwrap_or_default();

    let class_id = data.get("classId").and_then(|v| v.as_u64()).unwrap_or(6);
    let project_type = project_type_for_class_id(class_id).to_string();
    let cats: Vec<String> = data
        .get("categories")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c.get("name").and_then(|v| v.as_str()).map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let gallery: Vec<ModrinthGalleryImage> = data
        .get("screenshots")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    let url = clean_cf_url(s.get("url").and_then(|v| v.as_str()))?;
                    Some(ModrinthGalleryImage {
                        url,
                        featured: Some(false),
                        title: s.get("title").and_then(|v| v.as_str()).map(|t| t.to_string()),
                        description: s.get("description").and_then(|v| v.as_str()).map(|d| d.to_string()),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let website_url = data
        .pointer("/links/websiteUrl")
        .and_then(|v| v.as_str())
        .and_then(|u| clean_cf_url(Some(u)));
    let source_url = data
        .pointer("/links/sourceUrl")
        .and_then(|v| v.as_str())
        .and_then(|u| clean_cf_url(Some(u)))
        .or_else(|| website_url.clone());
    let issues_url = data
        .pointer("/links/issuesUrl")
        .and_then(|v| v.as_str())
        .and_then(|u| clean_cf_url(Some(u)));
    let icon_url = data
        .pointer("/logo/thumbnailUrl")
        .or_else(|| data.pointer("/logo/url"))
        .and_then(|v| v.as_str())
        .and_then(|u| clean_cf_url(Some(u)));
    let mut game_versions = Vec::new();
    if let Some(idx_list) = data.get("latestFilesIndexes").and_then(|v| v.as_array()) {
        for item in idx_list {
            if let Some(gv) = item.get("gameVersion").and_then(|v| v.as_str()) {
                if !gv.is_empty() && !game_versions.iter().any(|x| x == gv) {
                    game_versions.push(gv.to_string());
                }
            }
        }
    }

    Ok(ModrinthProject {
        id: format!("{CF_PREFIX}{id}"),
        slug: data.get("slug").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        title: data.get("name").and_then(|v| v.as_str()).unwrap_or("CurseForge Mod").to_string(),
        description: data.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        body: desc_html,
        project_type,
        categories: cats,
        additional_categories: Vec::new(),
        client_side: "unknown".to_string(),
        server_side: "unknown".to_string(),
        downloads: data.get("downloadCount").and_then(|v| v.as_u64()).unwrap_or(0),
        followers: data.get("thumbsUpCount").and_then(|v| v.as_u64()).unwrap_or(0),
        icon_url,
        gallery,
        license: None,
        versions: Vec::new(),
        game_versions,
        loaders: Vec::new(),
        source_url,
        issues_url,
        published: data.get("dateCreated").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        updated: data.get("dateModified").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        source: "curseforge".to_string(),
        website_url,
    })
}

pub async fn project_versions_capped(
    api_key: &str,
    project_id: &str,
    game_version: &str,
    loader: &str,
    project_type: &str,
    cap: usize,
) -> AppResult<Vec<ModrinthVersion>> {
    let mod_id = parse_cf_project_id(project_id)?;
    let page_size = cap.clamp(1, 50);
    let mut out = Vec::new();
    let mut index = 0usize;
    while out.len() < cap {
        let mut params = vec![
            ("index", index.to_string()),
            ("pageSize", page_size.to_string()),
        ];
        if !game_version.trim().is_empty() {
            params.push(("gameVersion", game_version.trim().to_string()));
        }
        if loader_allowed(project_type) {
            if let Some(lid) = loader_type_id(loader) {
                params.push(("modLoaderType", lid.to_string()));
            }
        }
        let json = cf_get_json(api_key, &format!("/mods/{mod_id}/files"), &params).await?;
        let Some(arr) = json.get("data").and_then(|v| v.as_array()) else {
            break;
        };
        if arr.is_empty() {
            break;
        }
        for item in arr {
            if let Some(ver) = map_cf_file_to_version(item, mod_id) {
                out.push(ver);
                if out.len() >= cap {
                    break;
                }
            }
        }
        let total = json
            .pointer("/pagination/totalCount")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize;
        index += arr.len();
        if index >= total || arr.len() < page_size {
            break;
        }
    }
    Ok(out)
}

pub async fn project_versions(
    api_key: &str,
    project_id: &str,
    game_version: &str,
    loader: &str,
    project_type: &str,
) -> AppResult<Vec<ModrinthVersion>> {
    let versions = project_versions_capped(api_key, project_id, game_version, loader, project_type, 50).await?;
    if versions.is_empty()
        && loader_allowed(project_type)
        && loader.trim().eq_ignore_ascii_case("quilt")
    {
        return project_versions_capped(api_key, project_id, game_version, "fabric", project_type, 50).await;
    }
    Ok(versions)
}

pub async fn version_by_id(api_key: &str, version_id: &str) -> AppResult<ModrinthVersion> {
    let (mod_id, file_id) = parse_cf_version_id(version_id)?;
    let json = cf_get_json(api_key, &format!("/mods/{mod_id}/files/{file_id}"), &[]).await?;
    let data = json
        .get("data")
        .ok_or_else(|| AppError::msg("CurseForge вернул пустые данные файла"))?;
    map_cf_file_to_version(data, mod_id)
        .ok_or_else(|| AppError::msg("Не удалось разобрать метаданные файла CurseForge"))
}

pub async fn install_mod(
    api_key: &str,
    paths: &Paths,
    instance_id: &str,
    project_id: &str,
    version_id: &str,
    progress: &Progress,
) -> AppResult<InstalledMod> {
    let (proj, version) = tokio::try_join!(project(api_key, project_id), version_by_id(api_key, version_id))?;
    if version.project_id != proj.id {
        return Err(AppError::msg(
            "Выбранный файл не принадлежит этому проекту CurseForge",
        ));
    }
    let folder = modrinth::folder_for_type(&proj.project_type).ok_or_else(|| {
        AppError::msg("Установка CurseForge-модпаков напрямую пока не поддерживается")
    })?;
    let file = version
        .primary_file()
        .ok_or_else(|| AppError::msg("У версии CurseForge нет файла для скачивания"))?;
    if file.url.trim().is_empty() {
        let hint_url = proj
            .website_url
            .as_deref()
            .unwrap_or("https://www.curseforge.com/minecraft/mc-mods");
        return Err(AppError::msg(format!(
            "Автор «{}» запретил автоскачивание через API CurseForge. Скачайте файл вручную и положите в папку {folder}: {hint_url}",
            proj.title
        )));
    }
    if !is_curseforge_cdn_url(&file.url) {
        return Err(AppError::msg("Ссылка на файл не ведёт на CDN CurseForge"));
    }

    let filename = sanitize_filename(&file.filename)?;
    let instance_dir = paths.instance_dir(instance_id);
    let target_dir = instance_dir.join(folder);
    tokio::fs::create_dir_all(&target_dir).await?;
    let dest = target_dir.join(&filename);

    let hash_opt = if file.hashes.sha1.len() == 40 {
        Some((file.hashes.sha1.as_str(), HashKind::Sha1))
    } else {
        None
    };
    let size_opt = if file.size > 0 { Some(file.size) } else { None };
    let total = size_opt.unwrap_or(1).max(1);
    progress.stage("mod", &format!("Загрузка «{}» (CurseForge)…", proj.title), 0);
    progress.set_total(total);
    download_verified(&file.url, &dest, size_opt, hash_opt)
        .await
        .map_err(|e| AppError::msg(format!("Не удалось скачать «{}»: {e}", proj.title)))?;
    progress.set_current(total);

    let mut mods = modrinth::read_tracked_mods(&instance_dir);
    if let Some(pos) = mods
        .iter()
        .position(|m| m.project_id == proj.id && m.project_type == proj.project_type)
    {
        let old = mods.remove(pos);
        if old.filename != filename {
            if let Ok(safe_old) = sanitize_filename(&old.filename) {
                if let Ok(old_path) = paths.safe_relative(&target_dir, &safe_old) {
                    if old_path.is_file() {
                        if proj.project_type == "mod" {
                            let _ = modrinth::move_to_disabled_mods_pub(paths, &instance_dir, &safe_old);
                        } else {
                            let _ = tokio::fs::remove_file(&old_path).await;
                        }
                    }
                }
            }
        }
    }

    if proj.project_type == "mod" {
        let dest_clone = dest.clone();
        let target_clone = target_dir.clone();
        let filename_clone = filename.clone();
        let paths_clone = paths.clone();
        let inst_dir_clone = instance_dir.clone();
        let disabled_old = tokio::task::spawn_blocking(move || -> Vec<String> {
            let Some(new_mod_id) = modrinth::read_any_mod_id(&dest_clone) else {
                return Vec::new();
            };
            let Ok(entries) = std::fs::read_dir(&target_clone) else {
                return Vec::new();
            };
            let mut moved = Vec::new();
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if name.eq_ignore_ascii_case(&filename_clone)
                    || !name.to_ascii_lowercase().ends_with(".jar")
                {
                    continue;
                }
                if modrinth::read_any_mod_id(&p).as_deref() == Some(new_mod_id.as_str()) {
                    if modrinth::move_to_disabled_mods_pub(&paths_clone, &inst_dir_clone, &name).is_ok() {
                        moved.push(name);
                    }
                }
            }
            moved
        })
        .await
        .unwrap_or_default();
        if !disabled_old.is_empty() {
            mods.retain(|m| {
                !(m.project_type == "mod"
                    && disabled_old.iter().any(|d| d.eq_ignore_ascii_case(&m.filename)))
            });
        }
    }

    let record = InstalledMod {
        project_id: proj.id.clone(),
        title: proj.title.clone(),
        version_id: version.id.clone(),
        version_number: version.version_number.clone(),
        filename,
        project_type: proj.project_type.clone(),
        icon_url: proj.icon_url.clone(),
        installed_at: Utc::now().to_rfc3339(),
        file_size: file.size,
        source: "curseforge".to_string(),
    };
    mods.insert(0, record.clone());
    modrinth::save_installed_mods(&instance_dir, &mods)?;
    progress.done("Установлено");
    Ok(record)
}

pub async fn install_mod_with_deps(
    api_key: &str,
    paths: &Paths,
    instance: &Instance,
    project_id: &str,
    version_id: &str,
    progress: &Progress,
) -> AppResult<Vec<String>> {
    let instance_dir = paths.instance_dir(&instance.id);
    let already_installed: HashSet<String> = modrinth::read_tracked_mods(&instance_dir)
        .into_iter()
        .map(|m| m.project_id.to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let mut visited: HashSet<String> = HashSet::new();
    let mut queue: VecDeque<(String, Option<String>, bool)> = VecDeque::new();
    queue.push_back((project_id.to_string(), Some(version_id.to_string()), true));

    let mut installed_titles = Vec::new();
    const MAX_CHAIN: usize = 16;

    while let Some((pid, vid_opt, is_root)) = queue.pop_front() {
        if installed_titles.len() >= MAX_CHAIN {
            break;
        }
        let pid_key = pid.trim().to_ascii_lowercase();
        if pid_key.is_empty() || !visited.insert(pid_key.clone()) {
            continue;
        }
        if !is_root && already_installed.contains(&pid_key) {
            continue;
        }

        let proj = match project(api_key, &pid).await {
            Ok(p) => p,
            Err(e) => {
                if is_root {
                    return Err(e);
                }
                continue;
            }
        };
        let ver = if let Some(vid) = vid_opt {
            match version_by_id(api_key, &vid).await {
                Ok(v) => v,
                Err(e) => {
                    if is_root {
                        return Err(e);
                    }
                    continue;
                }
            }
        } else {
            let versions = match project_versions(
                api_key,
                &proj.id,
                &instance.version_id,
                &instance.loader,
                &proj.project_type,
            )
            .await
            {
                Ok(v) => v,
                Err(e) => {
                    if is_root {
                        return Err(e);
                    }
                    continue;
                }
            };
            let Some(picked) = versions
                .iter()
                .find(|v| v.version_type == "release" && v.primary_file().is_some_and(|f| !f.url.is_empty()))
                .or_else(|| versions.iter().find(|v| v.primary_file().is_some_and(|f| !f.url.is_empty())))
                .or_else(|| versions.first())
                .cloned()
            else {
                if is_root {
                    return Err(AppError::msg(format!(
                        "Для «{}» нет версии под {} {} на CurseForge",
                        proj.title, instance.loader, instance.version_id
                    )));
                }
                continue;
            };
            picked
        };

        if proj.project_type == "mod" {
            for dep in &ver.dependencies {
                if dep.get("dependency_type").and_then(|v| v.as_str()) != Some("required") {
                    continue;
                }
                let Some(dep_pid) = dep.get("project_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                    continue;
                };
                if !already_installed.contains(&dep_pid.to_ascii_lowercase()) {
                    queue.push_back((dep_pid.to_string(), None, false));
                }
            }
        }

        if !is_root {
            progress.stage("mod", &format!("Ставим зависимость «{}» (CurseForge)…", proj.title), 0);
        }
        match install_mod(api_key, paths, &instance.id, &proj.id, &ver.id, progress).await {
            Ok(rec) => installed_titles.push(rec.title),
            Err(e) => {
                if is_root {
                    return Err(e);
                }
            }
        }
    }

    progress.done("Установлено");
    Ok(installed_titles)
}

fn score_cf_hit(hit: &ModrinthHit, candidates: &[String], raw_query: &str) -> u32 {
    let hit_slug = hit.slug.trim().to_ascii_lowercase();
    let hit_title = hit.title.trim().to_ascii_lowercase();
    let hit_slug_alnum = modrinth::normalize_alnum(&hit_slug);
    let hit_title_alnum = modrinth::normalize_alnum(&hit_title);
    let raw_lower = raw_query.trim().to_ascii_lowercase();
    let mut base = 0u32;
    for key in candidates.iter().chain(std::iter::once(&raw_lower)) {
        if key.is_empty() {
            continue;
        }
        let key_alnum = modrinth::normalize_alnum(key);
        let sc = if hit_slug == *key {
            100
        } else if !key_alnum.is_empty() && key_alnum.len() >= 3 && hit_slug_alnum == key_alnum {
            92
        } else if hit_title == *key
            || (!key_alnum.is_empty() && key_alnum.len() >= 3 && hit_title_alnum == key_alnum)
        {
            86
        } else if key.len() >= 4
            && (hit_slug.starts_with(&format!("{key}-")) || hit_slug.starts_with(&format!("{key}_")))
        {
            72
        } else if key.len() >= 4 && hit_title.starts_with(&format!("{key} ")) {
            64
        } else if key.len() >= 5
            && (hit_slug.split(|c: char| !c.is_ascii_alphanumeric()).any(|t| t == key)
                || hit_title.split(|c: char| !c.is_ascii_alphanumeric()).any(|t| t == key))
        {
            56
        } else {
            0
        };
        if sc > base {
            base = sc;
        }
    }
    if base < 55 {
        return 0;
    }
    let dl_bonus = ((hit.downloads.max(1) as f64).log10() as u32 / 3).min(3);
    base + dl_bonus
}

fn pick_exact_cf_version<'a>(versions: &'a [ModrinthVersion], target: &str) -> Option<&'a ModrinthVersion> {
    let want = target.trim();
    if want.is_empty() {
        return None;
    }
    if let Some(v) = versions.iter().find(|v| v.version_number.eq_ignore_ascii_case(want)) {
        return Some(v);
    }
    if let Some(v) = versions.iter().find(|v| modrinth::contains_version_segment(&v.version_number, want)) {
        return Some(v);
    }
    versions.iter().find(|v| {
        v.primary_file()
            .map(|f| modrinth::contains_version_segment(&f.filename, want))
            .unwrap_or(false)
    })
}

async fn find_best_cf_mod(
    api_key: &str,
    instance: &Instance,
    cleaned: &str,
) -> AppResult<ModrinthHit> {
    let candidates = modrinth::slug_candidates(cleaned, &instance.loader);
    let mut queries = vec![candidates.first().cloned().unwrap_or_else(|| cleaned.to_string())];
    let spaced = cleaned.replace(['_', '-'], " ");
    if !queries.iter().any(|q| q.eq_ignore_ascii_case(&spaced)) {
        queries.push(spaced);
    }
    let mut best: Option<(u32, ModrinthHit)> = None;
    for q in &queries {
        let Ok(res) = search(api_key, q, "mod", &instance.loader, &instance.version_id, "relevance", 0, 12).await else {
            continue;
        };
        for hit in res.hits {
            let sc = score_cf_hit(&hit, &candidates, cleaned);
            if sc >= 55 && best.as_ref().map(|(s, _)| sc > *s).unwrap_or(true) {
                best = Some((sc, hit));
            }
        }
        if best.as_ref().is_some_and(|(s, _)| *s >= 90) {
            break;
        }
    }
    best.map(|(_, h)| h).ok_or_else(|| {
        AppError::msg(format!(
            "На CurseForge не найдено точного совпадения для «{cleaned}» под {} {}",
            instance.loader, instance.version_id
        ))
    })
}

pub async fn resolve_and_install_missing_mod(
    api_key: &str,
    paths: &Paths,
    instance: &Instance,
    query_or_slug: &str,
    progress: &Progress,
) -> AppResult<Vec<String>> {
    let cleaned = query_or_slug.trim();
    progress.stage("mod", &format!("Ищем «{cleaned}» на CurseForge…"), 0);
    let best = find_best_cf_mod(api_key, instance, cleaned).await?;
    let versions = project_versions(api_key, &best.project_id, &instance.version_id, &instance.loader, "mod").await?;
    let ver = versions
        .iter()
        .find(|v| v.version_type == "release" && v.primary_file().is_some_and(|f| !f.url.is_empty()))
        .or_else(|| versions.iter().find(|v| v.primary_file().is_some_and(|f| !f.url.is_empty())))
        .or_else(|| versions.first())
        .ok_or_else(|| {
            AppError::msg(format!(
                "Для «{}» нет версии под {} {} на CurseForge",
                best.title, instance.loader, instance.version_id
            ))
        })?;
    install_mod_with_deps(api_key, paths, instance, &best.project_id, &ver.id, progress).await
}

pub async fn resolve_and_install_mod_version(
    api_key: &str,
    paths: &Paths,
    instance: &Instance,
    query_or_slug: &str,
    target_version: &str,
    progress: &Progress,
) -> AppResult<Vec<String>> {
    let cleaned = query_or_slug.trim();
    let want_ver = target_version.trim();
    progress.stage("mod", &format!("Ищем «{cleaned}» v{want_ver} на CurseForge…"), 0);
    let best = find_best_cf_mod(api_key, instance, cleaned).await?;
    let mut versions = project_versions_capped(api_key, &best.project_id, &instance.version_id, &instance.loader, "mod", 200).await?;
    if versions.is_empty() && instance.loader.eq_ignore_ascii_case("quilt") {
        versions = project_versions_capped(api_key, &best.project_id, &instance.version_id, "fabric", "mod", 200).await?;
    }
    let ver = pick_exact_cf_version(&versions, want_ver).ok_or_else(|| {
        if modrinth::is_protocol_like_version(want_ver) {
            AppError::msg(format!(
                "«{want_ver}» — это номер сетевого протокола мода «{}», а не версия файла.",
                best.title
            ))
        } else {
            AppError::msg(format!(
                "Версия «{want_ver}» для «{}» не найдена на CurseForge ({} {})",
                best.title, instance.loader, instance.version_id
            ))
        }
    })?;
    let rec = install_mod(api_key, paths, &instance.id, &best.project_id, &ver.id, progress).await?;
    Ok(vec![format!("{} ({})", rec.title, rec.version_number)])
}

/// Runs Modrinth and CurseForge search in parallel and merges unique results cleanly.
pub async fn combined_search(
    cf_api_key: Option<&str>,
    query: &str,
    project_type: &str,
    loader: &str,
    game_version: &str,
    index: &str,
    offset: u32,
    limit: u32,
) -> AppResult<ModrinthSearchResult> {
    let Some(key) = cf_api_key.map(str::trim).filter(|k| !k.is_empty()) else {
        return modrinth::search(query, project_type, loader, game_version, index, offset, limit).await;
    };
    let half = (limit / 2).max(1);
    let half_offset = offset / 2;
    let mr_limit = (half + 6).min(40);
    let cf_limit = (half + 6).min(40);
    let (mr_res, cf_res) = tokio::join!(
        modrinth::search(query, project_type, loader, game_version, index, half_offset, mr_limit),
        search(key, query, project_type, loader, game_version, index, half_offset, cf_limit)
    );
    match (mr_res, cf_res) {
        (Ok(mr), Ok(cf)) => {
            let mut seen_keys = HashSet::new();
            let mut merged = Vec::with_capacity(mr.hits.len() + cf.hits.len());
            let total_hits = mr.total_hits.saturating_add(cf.total_hits);

            let mut push_unique = |hit: ModrinthHit| {
                let norm_title = modrinth::normalize_alnum(&hit.title);
                let norm_slug = modrinth::normalize_alnum(&hit.slug);
                let dup_title = norm_title.len() >= 3 && seen_keys.contains(&format!("t:{norm_title}"));
                let dup_slug = norm_slug.len() >= 3 && seen_keys.contains(&format!("s:{norm_slug}"));
                if dup_title || dup_slug {
                    return;
                }
                if norm_title.len() >= 3 {
                    seen_keys.insert(format!("t:{norm_title}"));
                }
                if norm_slug.len() >= 3 {
                    seen_keys.insert(format!("s:{norm_slug}"));
                }
                merged.push(hit);
            };

            // Interleave results so both libraries appear fairly, keeping Modrinth on duplicates
            // because Modrinth CDN never blocks third-party API downloads.
            let mut mr_iter = mr.hits.into_iter();
            let mut cf_iter = cf.hits.into_iter();
            let mut pending_cf: Vec<ModrinthHit> = Vec::new();
            loop {
                match (mr_iter.next(), cf_iter.next()) {
                    (Some(m), Some(c)) => {
                        push_unique(m);
                        pending_cf.push(c);
                    }
                    (Some(m), None) => push_unique(m),
                    (None, Some(c)) => pending_cf.push(c),
                    (None, None) => break,
                }
            }
            for c in pending_cf {
                push_unique(c);
            }
            if matches!(index, "downloads" | "follows") {
                merged.sort_by(|a, b| match index {
                    "downloads" => b.downloads.cmp(&a.downloads),
                    _ => b.follows.cmp(&a.follows),
                });
            }
            merged.truncate(limit.clamp(1, 40) as usize);
            Ok(ModrinthSearchResult {
                hits: merged,
                offset,
                limit,
                total_hits,
            })
        }
        (Ok(mr), Err(_)) => Ok(mr),
        (Err(_), Ok(cf)) => Ok(cf),
        (Err(e), Err(_)) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cf_project_and_version_ids() {
        assert!(is_cf_id("cf:238222"));
        assert!(!is_cf_id("AANobbMI"));
        assert_eq!(parse_cf_project_id("cf:238222").unwrap(), 238222);
        assert_eq!(parse_cf_project_id("cf:238222:55123").unwrap(), 238222);
        assert!(parse_cf_project_id("cf:0").is_err());
        assert!(parse_cf_project_id("cf:abc").is_err());
        assert_eq!(parse_cf_version_id("cf:238222:55123").unwrap(), (238222, 55123));
        assert!(parse_cf_version_id("cf:238222").is_err());
    }

    #[test]
    fn validates_curseforge_cdn_urls_strictly() {
        assert!(is_curseforge_cdn_url("https://edge.forgecdn.net/files/5000/100/mod.jar"));
        assert!(is_curseforge_cdn_url("https://mediafilez.forgecdn.net/files/5000/100/mod.jar"));
        assert!(!is_curseforge_cdn_url("http://edge.forgecdn.net/files/5000/100/mod.jar"));
        assert!(!is_curseforge_cdn_url("https://evil.example/mod.jar"));
        assert!(!is_curseforge_cdn_url("https://user:pass@edge.forgecdn.net/mod.jar"));
    }

    #[test]
    fn splits_game_versions_and_loaders() {
        let raw = vec![json!("1.20.1"), json!("Forge"), json!("NeoForge"), json!("Client"), json!("1.20.2")];
        let (gvs, loaders) = parse_file_game_versions_and_loaders(&raw);
        assert_eq!(gvs, vec!["1.20.1", "1.20.2"]);
        assert_eq!(loaders, vec!["forge", "neoforge"]);
    }

    #[test]
    fn maps_classes_and_loaders() {
        assert_eq!(class_id_for_type("mod").unwrap(), 6);
        assert_eq!(class_id_for_type("modpack").unwrap(), 4471);
        assert_eq!(class_id_for_type("shader").unwrap(), 6552);
        assert_eq!(loader_type_id("forge"), Some(1));
        assert_eq!(loader_type_id("fabric"), Some(4));
        assert_eq!(loader_type_id("quilt"), Some(5));
        assert_eq!(loader_type_id("neoforge"), Some(6));
        assert_eq!(loader_type_id("vanilla"), None);
    }
}
