use crate::core::error::{AppError, AppResult};
use crate::core::models::LAUNCHER_VERSION;
use futures_util::StreamExt;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use sha1::{Digest as _, Sha1};
use sha2::Sha512;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};
use tokio::io::{AsyncWriteExt, BufWriter};
use uuid::Uuid;

const MAX_JSON_BYTES: usize = 32 * 1024 * 1024;
const MAX_TEXT_BYTES: usize = 16 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES: u64 = 1024 * 1024 * 1024; // 1 GiB hard cap when size unknown
const SMALL_FILE_RAM_LIMIT: u64 = 1024 * 1024; // 1 MiB: single-shot hash + write
const IO_BUFFER_BYTES: usize = 256 * 1024;
const FS_SHARDS: usize = 64;
const VERIFIED_CACHE_MAX_ENTRIES: usize = 20_000;

struct TempFileGuard(Option<PathBuf>);
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if let Some(p) = self.0.take() {
            let _ = std::fs::remove_file(p);
        }
    }
}

static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static FS_GATES: OnceLock<Vec<tokio::sync::Mutex<()>>> = OnceLock::new();

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
struct VerifiedEntry {
    len: u64,
    mtime_ns: u128,
    hash: String,
    kind: u8, // 1 = sha1, 5 = sha512
}

struct VerifiedCacheState {
    entries: HashMap<String, VerifiedEntry>,
    file_path: Option<PathBuf>,
    dirty: AtomicBool,
}

static VERIFIED_CACHE: OnceLock<Mutex<VerifiedCacheState>> = OnceLock::new();

fn verified_cache() -> &'static Mutex<VerifiedCacheState> {
    VERIFIED_CACHE.get_or_init(|| {
        Mutex::new(VerifiedCacheState {
            entries: HashMap::new(),
            file_path: None,
            dirty: AtomicBool::new(false),
        })
    })
}

/// Initializes the persistent verified-file stat cache so repeat launches skip re-hashing
/// thousands of unchanged Mojang assets, libraries, and Java runtime files.
pub fn init_verified_cache(cache_dir: &Path) {
    let path = cache_dir.join("verified_files.json");
    let loaded = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, VerifiedEntry>>(&s).ok())
        .unwrap_or_default();
    if let Ok(mut guard) = verified_cache().lock() {
        if guard.file_path.is_none() {
            guard.file_path = Some(path);
        }
        if guard.entries.is_empty() && !loaded.is_empty() {
            guard.entries = loaded;
        } else {
            for (k, v) in loaded {
                guard.entries.entry(k).or_insert(v);
            }
        }
    }
}

/// Persists the verified-file stat cache if any new files were verified since the last flush.
pub fn save_verified_cache() {
    let snapshot = {
        let Ok(guard) = verified_cache().lock() else {
            return;
        };
        if !guard.dirty.swap(false, Ordering::AcqRel) {
            return;
        }
        let Some(path) = guard.file_path.clone() else {
            return;
        };
        if guard.entries.len() > VERIFIED_CACHE_MAX_ENTRIES {
            return;
        }
        (path, guard.entries.clone())
    };
    if let Ok(bytes) = serde_json::to_vec(&snapshot.1) {
        let _ = crate::core::paths::atomic_write_bytes(&snapshot.0, &bytes);
    }
}

fn cache_key(path: &Path) -> String {
    path.to_string_lossy().to_ascii_lowercase()
}

fn hash_kind_code(kind: HashKind) -> u8 {
    match kind {
        HashKind::Sha1 => 1,
        HashKind::Sha512 => 5,
    }
}

fn mtime_nanos(meta: &std::fs::Metadata) -> Option<u128> {
    meta.modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_nanos())
}

fn verified_cache_lookup(path: &Path, len: u64, mtime_ns: u128, expected_hash: &str, kind: HashKind) -> bool {
    let key = cache_key(path);
    let Ok(guard) = verified_cache().lock() else {
        return false;
    };
    let Some(entry) = guard.entries.get(&key) else {
        return false;
    };
    entry.len == len
        && entry.mtime_ns == mtime_ns
        && entry.kind == hash_kind_code(kind)
        && entry.hash.eq_ignore_ascii_case(expected_hash)
}

fn verified_cache_store(path: &Path, len: u64, mtime_ns: u128, hash: &str, kind: HashKind) {
    let key = cache_key(path);
    let Ok(mut guard) = verified_cache().lock() else {
        return;
    };
    if guard.entries.len() >= VERIFIED_CACHE_MAX_ENTRIES && !guard.entries.contains_key(&key) {
        // Drop oldest half arbitrarily to stay bounded without scanning timestamps.
        let drop_keys: Vec<String> = guard.entries.keys().take(VERIFIED_CACHE_MAX_ENTRIES / 4).cloned().collect();
        for k in drop_keys {
            guard.entries.remove(&k);
        }
    }
    guard.entries.insert(
        key,
        VerifiedEntry {
            len,
            mtime_ns,
            hash: hash.to_ascii_lowercase(),
            kind: hash_kind_code(kind),
        },
    );
    guard.dirty.store(true, Ordering::Release);
}

fn fs_shard_index(path: &Path) -> usize {
    let mut hasher = DefaultHasher::new();
    path.to_string_lossy().to_ascii_lowercase().hash(&mut hasher);
    (hasher.finish() as usize) % FS_SHARDS
}

/// Sharded destination gate: removes global lock contention when downloading dozens of
/// independent files concurrently, while still preventing races on identical destination paths.
async fn fs_gate_for(path: &Path) -> tokio::sync::MutexGuard<'static, ()> {
    let gates = FS_GATES.get_or_init(|| (0..FS_SHARDS).map(|_| tokio::sync::Mutex::new(())).collect());
    gates[fs_shard_index(path)].lock().await
}

pub fn client() -> &'static reqwest::Client {
    CLIENT.get_or_init(|| {
        let redirect = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error("слишком много перенаправлений");
            }
            let next_scheme = attempt.url().scheme();
            if next_scheme != "https" && next_scheme != "http" {
                return attempt.error("неподдерживаемая схема перенаправления");
            }
            if let Some(prev) = attempt.previous().last() {
                if prev.scheme() == "https" && next_scheme != "https" {
                    return attempt.error("запрещено понижение HTTPS до HTTP");
                }
            }
            attempt.follow()
        });
        reqwest::Client::builder()
            .user_agent(format!(
                "PerihelLauncher/{LAUNCHER_VERSION} (https://github.com/mikkya2123-ship-it/Perihel; desktop)"
            ))
            .redirect(redirect)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(900))
            .tcp_nodelay(true)
            .tcp_keepalive(Duration::from_secs(30))
            .pool_max_idle_per_host(64)
            .pool_idle_timeout(Duration::from_secs(90))
            .http2_adaptive_window(true)
            .http2_keep_alive_interval(Duration::from_secs(20))
            .http2_keep_alive_timeout(Duration::from_secs(10))
            .build()
            .expect("не удалось создать HTTP-клиент")
    })
}

pub async fn read_response_bytes_limited(resp: reqwest::Response, limit: usize) -> AppResult<Vec<u8>> {
    if let Some(len) = resp.content_length() {
        if len > limit as u64 {
            return Err(AppError::msg("Ответ сервера превышает допустимый размер"));
        }
    }
    let cap = resp
        .content_length()
        .map(|l| (l as usize).min(limit))
        .unwrap_or(0);
    let mut out = Vec::with_capacity(cap);
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| AppError::msg(format!("Ошибка чтения ответа: {e}")))?;
        if out.len().saturating_add(bytes.len()) > limit {
            return Err(AppError::msg("Ответ сервера превышает допустимый размер"));
        }
        out.extend_from_slice(&bytes);
    }
    Ok(out)
}

fn host_of(url: &str) -> &str {
    url.split("://").nth(1).and_then(|s| s.split('/').next()).unwrap_or(url)
}

pub async fn get_json<T: DeserializeOwned>(url: &str) -> AppResult<T> {
    let mut last_error = String::new();
    for attempt in 0..3u32 {
        let response = client()
            .get(url)
            .timeout(Duration::from_secs(45))
            .send()
            .await;
        match response {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    let bytes = match read_response_bytes_limited(resp, MAX_JSON_BYTES).await {
                        Ok(b) => b,
                        Err(err) => return Err(err),
                    };
                    return match serde_json::from_slice::<T>(&bytes) {
                        Ok(value) => Ok(value),
                        Err(err) => Err(AppError::msg(format!(
                            "Некорректный ответ от {}: {err}",
                            host_of(url)
                        ))),
                    };
                }
                last_error = format!("Сервер {} вернул HTTP {}", host_of(url), status.as_u16());
                if status.as_u16() == 404 || status.as_u16() == 401 || status.as_u16() == 403 {
                    break;
                }
            }
            Err(err) => {
                last_error = format!("Не удалось подключиться к {}: {err}", host_of(url));
            }
        }
        if attempt < 2 {
            tokio::time::sleep(Duration::from_millis(250 * (attempt as u64 + 1))).await;
        }
    }
    Err(AppError::msg(last_error))
}

pub async fn get_text(url: &str) -> AppResult<String> {
    let mut last_error = String::new();
    for attempt in 0..3u32 {
        match client().get(url).timeout(Duration::from_secs(45)).send().await {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    let bytes = read_response_bytes_limited(resp, MAX_TEXT_BYTES).await?;
                    return String::from_utf8(bytes)
                        .map_err(|e| AppError::msg(format!("Не удалось прочитать ответ {}: {e}", host_of(url))));
                }
                last_error = format!("Сервер {} вернул HTTP {}", host_of(url), status.as_u16());
                if status.as_u16() == 404 {
                    break;
                }
            }
            Err(err) => last_error = format!("Не удалось подключиться к {}: {err}", host_of(url)),
        }
        if attempt < 2 {
            tokio::time::sleep(Duration::from_millis(250 * (attempt as u64 + 1))).await;
        }
    }
    Err(AppError::msg(last_error))
}

pub fn extract_xml_values(xml: &str, tag: &str) -> Vec<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let mut result = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find(&open) {
        let after = &rest[start + open.len()..];
        if let Some(end) = after.find(&close) {
            result.push(after[..end].trim().to_string());
            rest = &after[end + close.len()..];
        } else {
            break;
        }
    }
    result
}

#[derive(Clone, Copy, Debug)]
pub enum HashKind {
    Sha1,
    Sha512,
}

enum StreamHasher {
    Sha1(Sha1),
    Sha512(Sha512),
}

impl StreamHasher {
    fn new(kind: HashKind) -> Self {
        match kind {
            HashKind::Sha1 => Self::Sha1(Sha1::new()),
            HashKind::Sha512 => Self::Sha512(Sha512::new()),
        }
    }
    fn update(&mut self, data: &[u8]) {
        match self {
            Self::Sha1(h) => h.update(data),
            Self::Sha512(h) => h.update(data),
        }
    }
    fn finish(self) -> String {
        match self {
            Self::Sha1(h) => hex::encode(h.finalize()),
            Self::Sha512(h) => hex::encode(h.finalize()),
        }
    }
}

pub fn hash_file_sync(path: &Path, kind: HashKind) -> AppResult<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = StreamHasher::new(kind);
    let mut buffer = [0u8; 128 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finish())
}

pub async fn hash_file(path: PathBuf, kind: HashKind) -> AppResult<String> {
    tokio::task::spawn_blocking(move || hash_file_sync(&path, kind))
        .await
        .map_err(|e| AppError::msg(format!("Не удалось проверить файл: {e}")))?
}

pub async fn file_is_valid(
    path: &Path,
    size: Option<u64>,
    hash: Option<(&str, HashKind)>,
) -> bool {
    let Ok(meta) = tokio::fs::metadata(path).await else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    let actual_len = meta.len();
    if let Some(expected_size) = size {
        if actual_len != expected_size {
            return false;
        }
    }
    if let Some((expected_hash, kind)) = hash {
        let trimmed = expected_hash.trim();
        if trimmed.is_empty() {
            return false;
        }
        let mtime = mtime_nanos(&meta);
        if let Some(mt) = mtime {
            if verified_cache_lookup(path, actual_len, mt, trimmed, kind) {
                return true;
            }
        }
        match hash_file(path.to_path_buf(), kind).await {
            Ok(actual) => {
                if actual.eq_ignore_ascii_case(trimmed) {
                    if let Some(mt) = mtime {
                        verified_cache_store(path, actual_len, mt, &actual, kind);
                    }
                    true
                } else {
                    false
                }
            }
            Err(_) => false,
        }
    } else {
        size.is_some() || actual_len > 0
    }
}

async fn atomic_rename_with_retries(part: &Path, dest: &Path, part_guard: &mut TempFileGuard) -> AppResult<()> {
    let mut save_error = String::new();
    for try_index in 0..5u32 {
        {
            let _gate = fs_gate_for(dest).await;
            if tokio::fs::rename(part, dest).await.is_ok() {
                part_guard.0 = None;
                return Ok(());
            }
        }
        save_error = format!("не удалось заменить файл (попытка {})", try_index + 1);
        tokio::time::sleep(Duration::from_millis(60 * (try_index as u64 + 1))).await;
    }
    let _gate = fs_gate_for(dest).await;
    let _ = tokio::fs::remove_file(part).await;
    Err(AppError::msg(format!(
        "Не удалось сохранить {}: {save_error}",
        dest.display()
    )))
}

/// Downloads a file atomically with retries, buffered writes, sharded destination locks,
/// and optional hash/size verification backed by a stat cache for instant repeat launches.
pub async fn download_verified(
    url: &str,
    dest: &Path,
    size: Option<u64>,
    hash: Option<(&str, HashKind)>,
) -> AppResult<()> {
    if file_is_valid(dest, size, hash).await {
        return Ok(());
    }

    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let part = dest.with_file_name(format!(
        "{}.{}.part",
        dest.file_name().and_then(|s| s.to_str()).unwrap_or("file"),
        Uuid::new_v4().simple()
    ));
    let mut part_guard = TempFileGuard(Some(part.clone()));
    let max_bytes = size.unwrap_or(MAX_DOWNLOAD_BYTES);
    let mut last_error = String::new();

    for attempt in 0..3u32 {
        if attempt > 0 {
            let _ = tokio::fs::remove_file(&part).await;
        }
        let response = match tokio::time::timeout(Duration::from_secs(20), client().get(url).send()).await {
            Ok(sent) => sent,
            Err(_) => {
                last_error = format!("Сервер {} не ответил вовремя", host_of(url));
                tokio::time::sleep(Duration::from_millis(300 * (attempt as u64 + 1))).await;
                continue;
            }
        };
        let resp = match response {
            Ok(r) => r,
            Err(e) => {
                last_error = format!("Не удалось скачать {}: {e}", host_of(url));
                tokio::time::sleep(Duration::from_millis(300 * (attempt as u64 + 1))).await;
                continue;
            }
        };
        let status = resp.status();
        if !status.is_success() {
            last_error = format!("Сервер {} вернул HTTP {} для файла", host_of(url), status.as_u16());
            if status.as_u16() == 404 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(300 * (attempt as u64 + 1))).await;
            continue;
        }

        // Fast path for small files (most assets and tiny libraries): buffer in RAM, hash, write once.
        let use_ram_fast_path = size
            .or_else(|| resp.content_length())
            .is_some_and(|s| s > 0 && s <= SMALL_FILE_RAM_LIMIT);

        let mut hasher = hash.map(|(_, kind)| StreamHasher::new(kind));
        let mut written: u64 = 0;
        let mut stream_error: Option<String> = None;

        if use_ram_fast_path {
            let cap = size.or_else(|| resp.content_length()).unwrap_or(0).min(SMALL_FILE_RAM_LIMIT) as usize;
            let mut buf = Vec::with_capacity(cap);
            let mut stream = resp.bytes_stream();
            loop {
                let next = match tokio::time::timeout(Duration::from_secs(20), stream.next()).await {
                    Ok(item) => item,
                    Err(_) => {
                        stream_error = Some(format!("Загрузка с {} зависла — переподключаемся", host_of(url)));
                        break;
                    }
                };
                let Some(chunk) = next else { break };
                match chunk {
                    Ok(bytes) => {
                        written = written.saturating_add(bytes.len() as u64);
                        if written > max_bytes || written > SMALL_FILE_RAM_LIMIT {
                            stream_error = Some(format!("Файл превышает допустимый размер ({max_bytes} байт)"));
                            break;
                        }
                        if let Some(h) = hasher.as_mut() {
                            h.update(&bytes);
                        }
                        buf.extend_from_slice(&bytes);
                    }
                    Err(e) => {
                        stream_error = Some(format!("Обрыв загрузки: {e}"));
                        break;
                    }
                }
            }
            if stream_error.is_none() {
                if let Some(expected_size) = size {
                    if written != expected_size {
                        last_error = format!("Размер файла не совпал: ожидалось {expected_size} байт, получено {written}");
                        tokio::time::sleep(Duration::from_millis(200)).await;
                        continue;
                    }
                }
                let actual_hash = hasher.map(|h| h.finish());
                if let (Some((expected_hash, _)), Some(actual)) = (hash, actual_hash.as_deref()) {
                    if !actual.eq_ignore_ascii_case(expected_hash.trim()) {
                        last_error = format!("Контрольная сумма не совпала для {}", dest.display());
                        continue;
                    }
                }
                if let Err(e) = tokio::fs::write(&part, &buf).await {
                    last_error = format!("Ошибка записи файла: {e}");
                    continue;
                }
                atomic_rename_with_retries(&part, dest, &mut part_guard).await?;
                if let (Some((_, kind)), Some(actual)) = (hash, actual_hash.as_deref()) {
                    if let Ok(meta) = tokio::fs::metadata(dest).await {
                        if let Some(mt) = mtime_nanos(&meta) {
                            verified_cache_store(dest, written, mt, actual, kind);
                        }
                    }
                }
                return Ok(());
            }
        } else {
            let file = match tokio::fs::File::create(&part).await {
                Ok(f) => f,
                Err(e) => return Err(AppError::Io(e)),
            };
            let mut writer = BufWriter::with_capacity(IO_BUFFER_BYTES, file);
            let mut stream = resp.bytes_stream();
            loop {
                let next = match tokio::time::timeout(Duration::from_secs(20), stream.next()).await {
                    Ok(item) => item,
                    Err(_) => {
                        stream_error = Some(format!("Загрузка с {} зависла — переподключаемся", host_of(url)));
                        break;
                    }
                };
                let Some(chunk) = next else { break };
                match chunk {
                    Ok(bytes) => {
                        written = written.saturating_add(bytes.len() as u64);
                        if written > max_bytes {
                            stream_error = Some(format!(
                                "Файл превышает допустимый размер ({max_bytes} байт)"
                            ));
                            break;
                        }
                        if let Some(h) = hasher.as_mut() {
                            h.update(&bytes);
                        }
                        if let Err(e) = writer.write_all(&bytes).await {
                            stream_error = Some(format!("Ошибка записи файла: {e}"));
                            break;
                        }
                    }
                    Err(e) => {
                        stream_error = Some(format!("Обрыв загрузки: {e}"));
                        break;
                    }
                }
            }
            if stream_error.is_none() {
                if let Err(e) = writer.flush().await {
                    stream_error = Some(format!("Ошибка записи файла: {e}"));
                }
            }
            drop(writer);

            if stream_error.is_none() {
                if let Some(expected_size) = size {
                    if written != expected_size {
                        last_error = format!("Размер файла не совпал: ожидалось {expected_size} байт, получено {written}");
                        let _ = tokio::fs::remove_file(&part).await;
                        tokio::time::sleep(Duration::from_millis(200)).await;
                        continue;
                    }
                }
                let actual_hash = hasher.map(|h| h.finish());
                if let (Some((expected_hash, _)), Some(actual)) = (hash, actual_hash.as_deref()) {
                    if !actual.eq_ignore_ascii_case(expected_hash.trim()) {
                        last_error = format!("Контрольная сумма не совпала для {}", dest.display());
                        let _ = tokio::fs::remove_file(&part).await;
                        continue;
                    }
                }
                atomic_rename_with_retries(&part, dest, &mut part_guard).await?;
                if let (Some((_, kind)), Some(actual)) = (hash, actual_hash.as_deref()) {
                    if let Ok(meta) = tokio::fs::metadata(dest).await {
                        if let Some(mt) = mtime_nanos(&meta) {
                            verified_cache_store(dest, written, mt, actual, kind);
                        }
                    }
                }
                return Ok(());
            }
        }

        if let Some(err) = stream_error {
            last_error = err;
            let _ = tokio::fs::remove_file(&part).await;
            tokio::time::sleep(Duration::from_millis(300 * (attempt as u64 + 1))).await;
            continue;
        }
    }

    let _ = tokio::fs::remove_file(&part).await;
    Err(AppError::msg(if last_error.is_empty() {
        "Не удалось скачать файл".to_string()
    } else {
        last_error
    }))
}

/// Downloads simple bytes into memory (used for small API payloads).
pub async fn get_bytes(url: &str) -> AppResult<Vec<u8>> {
    let resp = client()
        .get(url)
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| AppError::msg(format!("Не удалось подключиться к {}: {e}", host_of(url))))?;
    if !resp.status().is_success() {
        return Err(AppError::msg(format!(
            "Сервер {} вернул HTTP {}",
            host_of(url),
            resp.status().as_u16()
        )));
    }
    read_response_bytes_limited(resp, MAX_TEXT_BYTES).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn verified_cache_hits_and_invalidates_on_change() {
        let dir = std::env::temp_dir().join(format!("helios-vcache-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.bin");
        let bytes = b"helios-speed-check";
        std::fs::write(&file, bytes).unwrap();
        let sha1 = hex::encode(Sha1::digest(bytes));

        assert!(file_is_valid(&file, Some(bytes.len() as u64), Some((&sha1, HashKind::Sha1))).await);
        // Second call should hit cache cleanly.
        assert!(file_is_valid(&file, Some(bytes.len() as u64), Some((&sha1, HashKind::Sha1))).await);
        // Mismatched hash must still fail.
        let wrong = "0".repeat(40);
        assert!(!file_is_valid(&file, Some(bytes.len() as u64), Some((&wrong, HashKind::Sha1))).await);
        // Different file length must immediately invalidate.
        std::fs::write(&file, b"tampered").unwrap();
        assert!(!file_is_valid(&file, Some(bytes.len() as u64), Some((&sha1, HashKind::Sha1))).await);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fs_shard_index_stays_in_bounds_and_normalizes_case() {
        let a = PathBuf::from(r"C:\Users\Test\AppData\Roaming\Helios\Foo.JAR");
        let b = PathBuf::from(r"c:\users\test\appdata\roaming\helios\foo.jar");
        assert_eq!(fs_shard_index(&a), fs_shard_index(&b));
        assert!(fs_shard_index(&a) < FS_SHARDS);
    }
}
