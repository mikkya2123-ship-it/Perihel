pub mod core;

use crate::core::auth::{self, DeviceStartView, PollOutcome};
use crate::core::cf_modpack::{self, CfModpackInstallReport};
use crate::core::crash::{self, CrashAnalysis};
use crate::core::curseforge;
use crate::core::discord_rpc::{self, DiscordRpcStatus};
use crate::core::error::{AppError, AppResult};
use crate::core::launch::{self, QuickPlay};
use crate::core::launcher_import::{self, ExternalDiscoveryResult, ImportExternalOptions};
use crate::core::loaders::{self, LoaderVersion};
use crate::core::local_server::{self, ServerProperties};
use crate::core::mod_cleanup::{
    self, CleanupActionItem, CleanupApplyOutcome, CleanupRestoreOutcome, DisabledModRecord,
    ModCleanupReport,
};
use crate::core::models::{
    ActiveSkin, BootstrapData, FavoriteServer, Instance, PendingDevice, ProgressEvent, Resolution,
    RunningGame, LAUNCHER_VERSION,
};
use crate::core::modrinth::{
    self, InstalledMod, ModBackupInfo, ModUpdateCandidate, ModUpdateOutcome, ModpackMeta,
    ModrinthProject, ModrinthSearchResult, ModrinthVersion, PresetOutcome,
};
use crate::core::optimizer::{
    self, ApplyOptimizationResult, InstanceOptimizationReport, OptimizationConfig,
    OptimizationLevel, RollbackOptimizationResult,
};
use crate::core::paths::Paths;
use crate::core::prepare;
use crate::core::progress::Progress;
use crate::core::remote_hosts::{self, ExarotonServerSummary, RemoteServerStatus};
use crate::core::secrets;
use crate::core::server_sync::{self, KickDiagnosis, ModSyncDiff, ServerManifest};
use crate::core::servers::{self, ServerPingResult};
use crate::core::servers_dat;
use crate::core::share_pack::{self, ShareImportReport, SharePackPreview, ShareServer};
use crate::core::state::RunningLocalServer;
use crate::core::skins::{self, ApplySkinOutcome, SavedSkin, SkinSearchResult, SkinTag};
use crate::core::state::AppState;
use crate::core::system;
use crate::core::telemetry;
use crate::core::updates::{self, UpdateCheckResult};
use crate::core::versions::{self, VersionCatalog};
use crate::core::worlds::{self, ScreenshotInfo, WorldBackup, WorldInfo};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use uuid::Uuid;

fn to_err<T>(result: AppResult<T>) -> Result<T, String> {
    result.map_err(|e| e.to_string())
}

fn lock_err() -> AppError {
    AppError::msg("Внутреннее состояние лаунчера временно недоступно")
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProgressPayload {
    task_id: String,
    #[serde(flatten)]
    event: ProgressEvent,
}

fn progress_for(app: &AppHandle, task_id: &str) -> Progress {
    let app = app.clone();
    let task_id = task_id.to_string();
    Progress::new(move |event| {
        let _ = app.emit(
            "download-progress",
            ProgressPayload {
                task_id: task_id.clone(),
                event,
            },
        );
    })
}

// ------------------------------ Bootstrap & window ------------------------------

#[tauri::command]
fn bootstrap(state: State<'_, AppState>) -> Result<BootstrapData, String> {
    to_err(state.bootstrap())
}

#[tauri::command]
fn window_control(window: tauri::WebviewWindow, action: String) -> Result<(), String> {
    let result = match action.as_str() {
        "minimize" => window.minimize(),
        "maximize" => window.maximize(),
        "unmaximize" => window.unmaximize(),
        "toggleMaximize" => {
            let maximized = window.is_maximized().map_err(|e| e.to_string())?;
            if maximized {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
        "close" => window.close(),
        _ => return Err("Неизвестное действие окна".into()),
    };
    result.map_err(|e| e.to_string())
}

#[cfg(windows)]
fn system_exe(name: &str) -> std::path::PathBuf {
    let root = std::env::var_os("SystemRoot")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from(r"C:\Windows"));
    if name.eq_ignore_ascii_case("explorer.exe") {
        root.join(name)
    } else {
        root.join("System32").join(name)
    }
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let url = url.trim().to_string();
    if url.len() > 2000 || url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"' || c == '\\') {
        return Err("Разрешены только корректные HTTPS-ссылки".into());
    }
    let parsed = reqwest::Url::parse(&url).map_err(|_| "Некорректная ссылка".to_string())?;
    if parsed.scheme() != "https"
        || parsed.host_str().map(|h| h.is_empty()).unwrap_or(true)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("Разрешены только HTTPS-ссылки".into());
    }
    #[cfg(windows)]
    {
        std::process::Command::new(system_exe("rundll32.exe"))
            .args(["url.dll,FileProtocolHandler", parsed.as_str()])
            .spawn()
            .map_err(|e| format!("Не удалось открыть ссылку: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = parsed;
        Err("Открытие ссылок поддерживается только в Windows-сборке".into())
    }
}

#[tauri::command]
fn open_instance_folder(state: State<'_, AppState>, instance_id: String) -> Result<(), String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let dir = state.paths.instance_dir(&instance_id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new(system_exe("explorer.exe"))
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть папку: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        Err("Открытие папки поддерживается только в Windows-сборке".into())
    }
}

// ------------------------------ Instances ------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInstanceInput {
    pub name: String,
    #[serde(default)]
    pub avatar: Option<String>,
    pub version_id: String,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub loader_version: Option<String>,
    #[serde(default)]
    pub memory_mb: Option<u32>,
    #[serde(default)]
    pub resolution: Option<Resolution>,
    #[serde(default)]
    pub optimization_level: Option<OptimizationLevel>,
}

fn default_optimization_for_settings(
    settings: &crate::core::models::Settings,
    override_level: Option<OptimizationLevel>,
) -> OptimizationConfig {
    let level = override_level.unwrap_or(if settings.optimize_jvm {
        settings.default_optimization_level
    } else {
        OptimizationLevel::Off
    });
    OptimizationConfig {
        level: Some(level),
        force_discrete_gpu: settings.auto_discrete_gpu,
        process_boost: settings.auto_process_boost,
        sleep_launcher: settings.sleep_launcher_during_game,
        ..OptimizationConfig::default()
    }
}

fn valid_loader(loader: &str) -> bool {
    matches!(loader, "vanilla" | "fabric" | "quilt" | "forge" | "neoforge")
}

fn valid_avatar(avatar: &str) -> bool {
    if avatar == "default" {
        return true;
    }
    let Some(rest) = avatar.strip_prefix("data:image/") else {
        return false;
    };
    let Some((kind, payload)) = rest.split_once(";base64,") else {
        return false;
    };
    matches!(kind, "jpeg" | "png" | "webp")
        && !payload.is_empty()
        && payload.len() <= 600_000
        && payload
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
}

fn validate_resolution(res: &Resolution) -> AppResult<()> {
    if res.width < 320 || res.height < 240 || res.width > 7680 || res.height > 4320 {
        return Err(AppError::msg(
            "Разрешение должно быть в пределах 320×240 … 7680×4320",
        ));
    }
    Ok(())
}

#[tauri::command]
fn create_instance(state: State<'_, AppState>, input: CreateInstanceInput) -> Result<BootstrapData, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 60 {
        return Err("Название инстанса должно быть от 1 до 60 символов".into());
    }
    let version_id = crate::core::paths::safe_id(&input.version_id)
        .map_err(|_| "Выберите корректную версию Minecraft".to_string())?;
    let loader = input
        .loader
        .unwrap_or_else(|| "vanilla".into())
        .trim()
        .to_lowercase();
    let is_vanilla = loader == "vanilla";
    if !valid_loader(&loader) {
        return Err("Неизвестный загрузчик".into());
    }
    let loader_version = match input
        .loader_version
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        Some(v) => Some(
            crate::core::paths::safe_id(&v)
                .map_err(|_| "Выберите корректную версию загрузчика".to_string())?,
        ),
        None => None,
    };
    if !is_vanilla && loader_version.is_none() {
        return Err("Выберите версию загрузчика".into());
    }
    let avatar = input
        .avatar
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default")
        .to_string();
    if !valid_avatar(&avatar) {
        return Err("Неизвестная аватарка инстанса".into());
    }
    if let Some(res) = &input.resolution {
        to_err(validate_resolution(res))?;
    }

    let (instance, store_snapshot) = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let settings = guard.store.settings.clone();
        let instance = Instance {
            id: Uuid::new_v4().to_string(),
            name,
            avatar,
            version_id,
            loader: if is_vanilla { "vanilla".into() } else { loader },
            loader_version: if is_vanilla { None } else { loader_version },
            resolved_version_id: None,
            memory_mb: input
                .memory_mb
                .unwrap_or(settings.default_memory_mb)
                .clamp(512, 65536),
            created_at: Utc::now().to_rfc3339(),
            last_played: None,
            playtime_secs: 0,
            launch_count: 0,
            skin_id: None,
            optimize_jvm: {
                let opt = default_optimization_for_settings(&settings, input.optimization_level);
                opt.effective_level(settings.optimize_jvm) != OptimizationLevel::Off
            },
            optimization: default_optimization_for_settings(&settings, input.optimization_level),
            custom_jvm_args: Vec::new(),
            resolution: input.resolution,
            notes: String::new(),
        };
        guard.store.instances.push(instance.clone());
        guard.store.settings.active_instance = Some(instance.id.clone());
        (instance, guard.store.clone())
    };
    let _ = instance;
    to_err(state.write_store(&store_snapshot))?;
    to_err(state.bootstrap())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstanceInput {
    pub name: String,
    #[serde(default)]
    pub avatar: Option<String>,
    pub memory_mb: u32,
    #[serde(default)]
    pub resolution: Option<Resolution>,
    pub optimize_jvm: bool,
    #[serde(default)]
    pub custom_jvm_args: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub skin_id: Option<String>,
}

#[tauri::command]
fn update_instance(
    state: State<'_, AppState>,
    instance_id: String,
    input: UpdateInstanceInput,
) -> Result<BootstrapData, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 60 {
        return Err("Название инстанса должно быть от 1 до 60 символов".into());
    }
    if let Some(res) = &input.resolution {
        to_err(validate_resolution(res))?;
    }
    if input.notes.chars().count() > 600 {
        return Err("Заметка слишком длинная (максимум 600 символов)".into());
    }
    if input.custom_jvm_args.chars().count() > 800 {
        return Err("Список JVM-аргументов слишком длинный".into());
    }
    let avatar = match input.avatar.as_deref() {
        Some(value) => {
            let value = value.trim().to_string();
            if !valid_avatar(&value) {
                return Err("Неизвестная аватарка инстанса".into());
            }
            Some(value)
        }
        None => None,
    };
    let args: Vec<String> = input
        .custom_jvm_args
        .split_whitespace()
        .map(|s| s.to_string())
        .collect();
    let snapshot = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let slot = guard
            .store
            .instances
            .iter_mut()
            .find(|i| i.id == instance_id)
            .ok_or_else(|| "Инстанс не найден".to_string())?;
        slot.name = name;
        if let Some(avatar) = avatar {
            slot.avatar = avatar;
        }
        slot.memory_mb = input.memory_mb.clamp(512, 65536);
        slot.resolution = input.resolution;
        slot.optimize_jvm = input.optimize_jvm;
        if !input.optimize_jvm {
            slot.optimization.level = Some(OptimizationLevel::Off);
        } else if slot.optimization.effective_level(true) == OptimizationLevel::Off {
            slot.optimization.level = Some(OptimizationLevel::Balanced);
        }
        slot.custom_jvm_args = args;
        slot.notes = input.notes.trim().to_string();
        if let Some(sid) = &input.skin_id {
            let trimmed = sid.trim();
            if trimmed.is_empty() {
                slot.skin_id = None;
            } else {
                slot.skin_id = Some(crate::core::paths::safe_id(trimmed).map_err(|e| e.to_string())?);
            }
        }
        guard.store.clone()
    };
    to_err(state.write_store(&snapshot))?;
    to_err(state.bootstrap())
}

#[tauri::command]
fn delete_instance(
    state: State<'_, AppState>,
    instance_id: String,
    delete_files: bool,
) -> Result<BootstrapData, String> {
    let snapshot = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        if guard.running.contains_key(&instance_id) {
            return Err("Нельзя удалить инстанс, пока игра запущена".into());
        }
        if guard.launching.contains(&instance_id) {
            return Err("Нельзя удалить инстанс, пока он запускается".into());
        }
        if guard.busy.contains(&instance_id) {
            return Err("Подождите завершения текущей операции с инстансом".into());
        }
        let before = guard.store.instances.len();
        guard.store.instances.retain(|i| i.id != instance_id);
        if guard.store.instances.len() == before {
            return Err("Инстанс не найден".into());
        }
        if guard.store.settings.active_instance.as_deref() == Some(instance_id.as_str()) {
            guard.store.settings.active_instance = guard.store.instances.first().map(|i| i.id.clone());
        }
        guard.store.clone()
    };
    to_err(state.write_store(&snapshot))?;
    if delete_files {
        let dir = state.paths.instance_dir(&instance_id);
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| format!("Не удалось удалить папку инстанса: {e}"))?;
        }
    }
    to_err(state.bootstrap())
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> AppResult<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.eq_ignore_ascii_case("session.lock") || name_str.ends_with(".part") {
            continue;
        }
        let from = entry.path();
        let to = dst.join(&name);
        if file_type.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else if file_type.is_file() {
            std::fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn duplicate_instance(state: State<'_, AppState>, instance_id: String) -> Result<BootstrapData, String> {
    let source = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        if guard.running.contains_key(&instance_id) {
            return Err("Закройте игру перед дублированием инстанса".into());
        }
        if guard.launching.contains(&instance_id) || guard.busy.contains(&instance_id) {
            return Err("Подождите завершения текущей операции с инстансом".into());
        }
        let src = guard
            .store
            .instances
            .iter()
            .find(|i| i.id == instance_id)
            .cloned()
            .ok_or_else(|| "Инстанс не найден".to_string())?;
        guard.busy.insert(instance_id.clone());
        src
    };
    struct BusyGuard<'a> {
        state: &'a AppState,
        id: String,
    }
    impl Drop for BusyGuard<'_> {
        fn drop(&mut self) {
            if let Ok(mut guard) = self.state.runtime.lock() {
                guard.busy.remove(&self.id);
            }
        }
    }
    let _busy_guard = BusyGuard {
        state: &state,
        id: instance_id.clone(),
    };
    let mut copy = source.clone();
    copy.id = Uuid::new_v4().to_string();
    let suffix = " (копия)";
    let base: String = copy.name.chars().take(60 - suffix.chars().count()).collect();
    copy.name = format!("{base}{suffix}");
    copy.created_at = Utc::now().to_rfc3339();
    copy.last_played = None;
    copy.playtime_secs = 0;
    copy.launch_count = 0;

    let src_dir = state.paths.instance_dir(&source.id);
    let dst_dir = state.paths.instance_dir(&copy.id);
    if src_dir.exists() {
        let src_clone = src_dir.clone();
        let dst_clone = dst_dir.clone();
        let copied = tokio::task::spawn_blocking(move || copy_dir_recursive(&src_clone, &dst_clone))
            .await
            .map_err(|e| format!("Не удалось скопировать файлы инстанса: {e}"))?;
        if let Err(e) = copied {
            let _ = std::fs::remove_dir_all(&dst_dir);
            return Err(format!("Не удалось скопировать файлы инстанса: {e}"));
        }
    }

    let snapshot = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store.instances.push(copy.clone());
        guard.store.settings.active_instance = Some(copy.id);
        guard.store.clone()
    };
    if let Err(e) = state.write_store(&snapshot) {
        let _ = std::fs::remove_dir_all(&dst_dir);
        return Err(e.to_string());
    }
    to_err(state.bootstrap())
}

#[tauri::command]
fn set_active_instance(state: State<'_, AppState>, instance_id: String) -> Result<(), String> {
    let snapshot = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        if !guard.store.instances.iter().any(|i| i.id == instance_id) {
            return Err("Инстанс не найден".into());
        }
        guard.store.settings.active_instance = Some(instance_id);
        guard.store.clone()
    };
    to_err(state.write_store(&snapshot))
}

// ------------------------------ Versions & loaders ------------------------------

#[tauri::command]
async fn get_versions(state: State<'_, AppState>, refresh: Option<bool>) -> Result<VersionCatalog, String> {
    let paths = state.paths.clone();
    versions::get_catalog(&paths, refresh.unwrap_or(false))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_loader_versions(
    state: State<'_, AppState>,
    mc_version: String,
    loader: String,
) -> Result<Vec<LoaderVersion>, String> {
    let paths = state.paths.clone();
    loaders::get_loader_versions(&paths, &mc_version, &loader)
        .await
        .map_err(|e| e.to_string())
}

// ------------------------------ Authentication ------------------------------

#[tauri::command]
async fn auth_start_device(state: State<'_, AppState>) -> Result<DeviceStartView, String> {
    let client_id = state.settings_snapshot().effective_client_id();
    let start = auth::start_device_code(&client_id).await.map_err(|e| e.to_string())?;
    let view = DeviceStartView {
        user_code: start.user_code.clone(),
        verification_uri: start.verification_uri.clone(),
        expires_in: start.expires_in,
        interval: start.interval,
        message: if start.message.is_empty() {
            format!("Откройте {} и введите код.", start.verification_uri)
        } else {
            start.message.clone()
        },
    };
    let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
    guard.pending_device = Some(PendingDevice {
        device_code: start.device_code,
        interval: start.interval,
        expires_at: start.created_at + start.expires_in as i64,
        client_id,
    });
    Ok(view)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PollView {
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    account: Option<crate::core::models::AccountView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    interval: Option<u64>,
}

#[tauri::command]
async fn auth_poll_device(state: State<'_, AppState>) -> Result<PollView, String> {
    let pending = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard
            .pending_device
            .clone()
            .ok_or_else(|| "Нет активного входа. Запросите новый код.".to_string())?
    };
    if Utc::now().timestamp() >= pending.expires_at {
        if let Ok(mut guard) = state.runtime.lock() {
            guard.pending_device = None;
        }
        return Ok(PollView {
            status: "expired".into(),
            message: Some("Код истёк. Запросите новый.".into()),
            account: None,
            interval: None,
        });
    }
    match auth::poll_device_code(&pending.client_id, &pending.device_code).await {
        Ok(PollOutcome::Pending) => Ok(PollView {
            status: "pending".into(),
            message: None,
            account: None,
            interval: None,
        }),
        Ok(PollOutcome::SlowDown) => {
            let mut new_interval = pending.interval.saturating_add(5);
            if new_interval == 0 {
                new_interval = 5;
            }
            if let Ok(mut guard) = state.runtime.lock() {
                if let Some(p) = guard.pending_device.as_mut() {
                    if p.device_code == pending.device_code {
                        p.interval = new_interval;
                    }
                }
            }
            Ok(PollView {
                status: "slow_down".into(),
                message: None,
                account: None,
                interval: Some(new_interval),
            })
        }
        Ok(PollOutcome::Expired) => {
            if let Ok(mut guard) = state.runtime.lock() {
                if guard
                    .pending_device
                    .as_ref()
                    .map(|p| p.device_code == pending.device_code)
                    .unwrap_or(false)
                {
                    guard.pending_device = None;
                }
            }
            Ok(PollView {
                status: "expired".into(),
                message: Some("Код истёк. Запросите новый.".into()),
                account: None,
                interval: None,
            })
        }
        Ok(PollOutcome::Success(session, stored)) => {
            let snapshot = {
                let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
                if guard
                    .pending_device
                    .as_ref()
                    .map(|p| p.device_code != pending.device_code)
                    .unwrap_or(true)
                {
                    return Err("Вход был отменён или заменён новым запросом.".into());
                }
                let mut next = guard.store.clone();
                next.settings.stored_profile = Some(stored.clone());
                next.settings.offline_license_confirmed = false;
                next
            };
            to_err(state.write_store(&snapshot))?;
            {
                let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
                guard.session = Some(session.clone());
                guard.session_gen = guard.session_gen.wrapping_add(1);
                guard.pending_device = None;
                guard.store = snapshot;
            }
            Ok(PollView {
                status: "success".into(),
                message: None,
                account: Some(session.view()),
                interval: None,
            })
        }
        Ok(PollOutcome::Failed(message)) => {
            if let Ok(mut guard) = state.runtime.lock() {
                if guard
                    .pending_device
                    .as_ref()
                    .map(|p| p.device_code == pending.device_code)
                    .unwrap_or(false)
                {
                    guard.pending_device = None;
                }
            }
            Ok(PollView {
                status: "error".into(),
                message: Some(message),
                account: None,
                interval: None,
            })
        }
        Err(e) => Ok(PollView {
            status: "pending".into(),
            message: Some(e.to_string()),
            account: None,
            interval: Some(pending.interval.max(5)),
        }),
    }
}

#[tauri::command]
fn auth_offline(
    state: State<'_, AppState>,
    username: String,
    license_confirmed: bool,
) -> Result<crate::core::models::AccountView, String> {
    let (session, stored) = auth::offline_profile(&username, license_confirmed).map_err(|e| e.to_string())?;
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.stored_profile = Some(stored);
        next.settings.offline_license_confirmed = true;
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.session = Some(session.clone());
        guard.session_gen = guard.session_gen.wrapping_add(1);
        guard.pending_device = None;
        guard.store = snapshot;
    }
    Ok(session.view())
}

#[tauri::command]
fn auth_logout(state: State<'_, AppState>) -> Result<BootstrapData, String> {
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.stored_profile = None;
        next.settings.offline_license_confirmed = false;
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.session = None;
        guard.session_gen = guard.session_gen.wrapping_add(1);
        guard.pending_device = None;
        guard.store = snapshot;
    }
    to_err(state.bootstrap())
}

// ------------------------------ Settings ------------------------------

fn default_theme() -> String {
    "observatory".to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub default_memory_mb: u32,
    #[serde(default)]
    pub java_path: Option<String>,
    #[serde(default)]
    pub ms_client_id: String,
    pub optimize_jvm: bool,
    #[serde(default)]
    pub default_optimization_level: Option<OptimizationLevel>,
    #[serde(default)]
    pub sleep_launcher_during_game: Option<bool>,
    #[serde(default)]
    pub auto_discrete_gpu: Option<bool>,
    #[serde(default)]
    pub auto_process_boost: Option<bool>,
    pub liquid_glass: bool,
    pub reduce_motion: bool,
    #[serde(default)]
    pub show_cosmos: Option<bool>,
    #[serde(default)]
    pub black_hole_shader: Option<bool>,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub auto_backup_worlds: Option<bool>,
    #[serde(default)]
    pub auto_backup_on_launch: Option<bool>,
    #[serde(default)]
    pub auto_backup_on_exit: Option<bool>,
    #[serde(default)]
    pub world_backup_limit: Option<u32>,
    #[serde(default)]
    pub discord_rpc_enabled: Option<bool>,
    #[serde(default)]
    pub discord_client_id: Option<String>,
    #[serde(default)]
    pub update_repo: Option<String>,
    #[serde(default)]
    pub telemetry_enabled: Option<bool>,
    #[serde(default)]
    pub language: Option<String>,
}

#[cfg(test)]
mod settings_patch_tests {
    use super::SettingsPatch;

    #[test]
    fn accepts_settings_payload_without_show_cosmos() {
        let patch: SettingsPatch = serde_json::from_str(
            r#"{"defaultMemoryMb":4096,"javaPath":null,"msClientId":"","optimizeJvm":true,"liquidGlass":true,"reduceMotion":false,"theme":"minecraft"}"#,
        )
        .expect("settings patch without showCosmos should deserialize");
        assert_eq!(patch.default_memory_mb, 4096);
        assert_eq!(patch.theme, "minecraft");
        assert!(patch.show_cosmos.is_none());
        assert!(patch.black_hole_shader.is_none());
    }

    #[test]
    fn accepts_black_hole_shader_flag() {
        let patch: SettingsPatch = serde_json::from_str(
            r#"{"defaultMemoryMb":4096,"javaPath":null,"msClientId":"","optimizeJvm":true,"liquidGlass":true,"reduceMotion":false,"blackHoleShader":false,"theme":"observatory"}"#,
        )
        .expect("settings patch with blackHoleShader should deserialize");
        assert_eq!(patch.black_hole_shader, Some(false));
    }

    #[test]
    fn accepts_show_cosmos_when_present() {
        let patch: SettingsPatch = serde_json::from_str(
            r#"{"defaultMemoryMb":8192,"javaPath":null,"msClientId":"","optimizeJvm":false,"liquidGlass":false,"reduceMotion":true,"showCosmos":true,"theme":"observatory"}"#,
        )
        .expect("settings patch with showCosmos should deserialize");
        assert_eq!(patch.show_cosmos, Some(true));
        assert_eq!(patch.theme, "observatory");
    }

    #[test]
    fn accepts_newyear_theme() {
        let patch: SettingsPatch = serde_json::from_str(
            r#"{"defaultMemoryMb":4096,"javaPath":null,"msClientId":"","optimizeJvm":true,"liquidGlass":true,"reduceMotion":false,"theme":"newyear"}"#,
        )
        .expect("settings patch with newyear theme should deserialize");
        assert_eq!(patch.theme, "newyear");
    }
}

#[cfg(test)]
mod avatar_tests {
    use super::valid_avatar;

    #[test]
    fn validates_default_and_image_data_urls() {
        assert!(valid_avatar("default"));
        assert!(valid_avatar("data:image/jpeg;base64,/9j/4AAQSkZJRg=="));
        assert!(valid_avatar("data:image/png;base64,iVBORw0KGgo="));
        assert!(valid_avatar("data:image/webp;base64,UklGRg=="));
        assert!(!valid_avatar("aero"));
        assert!(!valid_avatar(""));
        assert!(!valid_avatar("data:image/svg+xml;base64,PHN2Zz4="));
        assert!(!valid_avatar("data:image/jpeg;base64,abc\""));
        assert!(!valid_avatar(&format!("data:image/jpeg;base64,{}", "A".repeat(600_001))));
    }
}

#[tauri::command]
fn save_ms_client_id(state: State<'_, AppState>, ms_client_id: String) -> Result<BootstrapData, String> {
    let client_id = ms_client_id.trim().to_string();
    if client_id.len() > 80
        || !client_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Azure Client ID выглядит некорректно (ожидается GUID)".into());
    }
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.ms_client_id = client_id;
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = snapshot.clone();
    }
    discord_rpc::configure(
        snapshot.settings.discord_rpc_enabled,
        &snapshot.settings.effective_discord_client_id(),
    );
    if !snapshot.settings.discord_rpc_enabled {
        discord_rpc::clear();
    } else {
        let running_one = state.runtime.lock().ok().and_then(|g| {
            g.running.iter().next().and_then(|(id, game)| {
                g.store.instances.iter().find(|i| &i.id == id).map(|inst| (inst.name.clone(), inst.version_id.clone(), inst.loader.clone(), game.started_at))
            })
        });
        if let Some((name, ver, loader, started)) = running_one {
            discord_rpc::set_playing(&name, &ver, &loader, started);
        } else {
            discord_rpc::set_in_launcher();
        }
    }
    to_err(state.bootstrap())
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, patch: SettingsPatch) -> Result<BootstrapData, String> {
    let java_path = patch
        .java_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let prev_java = state.settings_snapshot().java_path;
    if java_path != prev_java {
        if let Some(path) = &java_path {
            if !std::path::Path::new(path).exists() {
                return Err("Указанный путь к Java не найден. Очистите поле, чтобы использовать Java от Mojang.".into());
            }
        }
    }
    let client_id = patch.ms_client_id.trim().to_string();
    if client_id.len() > 80
        || !client_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Azure Client ID выглядит некорректно (ожидается GUID)".into());
    }
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        let settings = &mut next.settings;
        settings.default_memory_mb = patch.default_memory_mb.clamp(512, 65536);
        settings.java_path = java_path;
        settings.ms_client_id = client_id;
        settings.optimize_jvm = patch.optimize_jvm;
        if let Some(lvl) = patch.default_optimization_level {
            settings.default_optimization_level = lvl;
        }
        if let Some(v) = patch.sleep_launcher_during_game {
            settings.sleep_launcher_during_game = v;
        }
        if let Some(v) = patch.auto_discrete_gpu {
            settings.auto_discrete_gpu = v;
        }
        if let Some(v) = patch.auto_process_boost {
            settings.auto_process_boost = v;
        }
        settings.liquid_glass = patch.liquid_glass;
        settings.reduce_motion = patch.reduce_motion;
        if let Some(show_cosmos) = patch.show_cosmos {
            settings.show_cosmos = show_cosmos;
        }
        if let Some(black_hole_shader) = patch.black_hole_shader {
            settings.black_hole_shader = black_hole_shader;
        }
        settings.theme = match patch.theme.as_str() {
            "minecraft" => "minecraft".to_string(),
            "newyear" => "newyear".to_string(),
            _ => "observatory".to_string(),
        };
        if let Some(auto_backup) = patch.auto_backup_worlds {
            settings.auto_backup_worlds = auto_backup;
        }
        if let Some(b) = patch.auto_backup_on_launch {
            settings.auto_backup_on_launch = b;
        }
        if let Some(b) = patch.auto_backup_on_exit {
            settings.auto_backup_on_exit = b;
        }
        if let Some(limit) = patch.world_backup_limit {
            settings.world_backup_limit = limit.clamp(1, 20);
        }
        if let Some(enabled) = patch.discord_rpc_enabled {
            settings.discord_rpc_enabled = enabled;
        }
        if let Some(cid_raw) = &patch.discord_client_id {
            let clean = cid_raw.trim().to_string();
            if !clean.is_empty() && (!(15..=24).contains(&clean.len()) || !clean.bytes().all(|b| b.is_ascii_digit())) {
                return Err("Discord Application ID должен содержать 15–24 цифры (или оставьте поле пустым)".into());
            }
            settings.discord_client_id = clean;
        }
        if let Some(repo_raw) = &patch.update_repo {
            settings.update_repo = to_err(updates::validate_repo(repo_raw))?;
        }
        if let Some(te) = patch.telemetry_enabled {
            settings.telemetry_enabled = te;
            settings.telemetry_notice_seen = true;
        }
        if let Some(lang) = patch.language.as_deref() {
            settings.language = if lang == "en" {
                "en".to_string()
            } else {
                "ru".to_string()
            };
        }
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = snapshot.clone();
    }
    discord_rpc::configure(
        snapshot.settings.discord_rpc_enabled,
        &snapshot.settings.effective_discord_client_id(),
    );
    if !snapshot.settings.discord_rpc_enabled {
        discord_rpc::clear();
    } else {
        let running_one = state.runtime.lock().ok().and_then(|g| {
            g.running.iter().next().and_then(|(id, game)| {
                g.store.instances.iter().find(|i| &i.id == id).map(|inst| (inst.name.clone(), inst.version_id.clone(), inst.loader.clone(), game.started_at))
            })
        });
        if let Some((name, ver, loader, started)) = running_one {
            discord_rpc::set_playing(&name, &ver, &loader, started);
        } else {
            discord_rpc::set_in_launcher();
        }
    }
    to_err(state.bootstrap())
}

// ------------------------------ Launch & running games ------------------------------

async fn append_log(file: &tokio::sync::Mutex<tokio::fs::File>, line: &str) {
    let mut handle = file.lock().await;
    let _ = handle.write_all(line.as_bytes()).await;
    let _ = handle.write_all(b"\n").await;
}

struct LaunchGuard<'a> {
    state: &'a AppState,
    instance_id: String,
}

impl Drop for LaunchGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.state.runtime.lock() {
            guard.launching.remove(&self.instance_id);
        }
    }
}

async fn launch_inner(
    app: &AppHandle,
    state: &AppState,
    instance_id: &str,
    quick_play: Option<QuickPlay>,
    progress: &Progress,
) -> AppResult<()> {
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err())?;
        if guard.running.contains_key(instance_id) {
            return Err(AppError::msg("Этот инстанс уже запущен"));
        }
        if !guard.launching.insert(instance_id.to_string()) {
            return Err(AppError::msg("Этот инстанс уже запускается"));
        }
    }
    let _launch_guard = LaunchGuard {
        state,
        instance_id: instance_id.to_string(),
    };
    let mut instance = state
        .find_instance(instance_id)
        .ok_or_else(|| AppError::msg("Инстанс не найден"))?;
    let (session, settings) = {
        let guard = state.runtime.lock().map_err(|_| lock_err())?;
        let session = guard
            .session
            .clone()
            .ok_or_else(|| AppError::msg("Сначала войдите в профиль: Microsoft-аккаунт или локальный профиль"))?;
        (session, guard.store.settings.clone())
    };
    let session_gen = {
        let guard = state.runtime.lock().map_err(|_| lock_err())?;
        guard.session_gen
    };
    let fresh_session = auth::ensure_fresh_session(session, &settings).await?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err())?;
        if guard.session_gen == session_gen {
            guard.session = Some(fresh_session.clone());
        }
    }

    let java_path = settings.java_path.clone();
    let prepared = prepare::prepare_instance(&state.paths, &mut instance, java_path.as_deref(), progress).await?;

    // Persist loader decisions made during preparation before spawning.
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err())?;
        if let Some(slot) = guard.store.instances.iter_mut().find(|i| i.id == instance.id) {
            slot.loader_version = instance.loader_version.clone();
            slot.resolved_version_id = instance.resolved_version_id.clone();
        }
    }

    let game_dir = state.paths.instance_dir(&instance.id);
    if let Err(err) = skins::sync_local_skin_for_launch(
        &state.paths,
        &game_dir,
        &instance.version_id,
        &fresh_session.kind,
        &fresh_session.name,
        instance.skin_id.as_deref(),
    ) {
        eprintln!("[helios] local skin sync failed: {err}");
    }
    if !settings.servers.is_empty() {
        let saved_pairs: Vec<(String, String)> = settings
            .servers
            .iter()
            .map(|s| (s.name.clone(), s.address.clone()))
            .collect();
        if let Err(err) = servers_dat::merge_into_instance(&state.paths, &instance.id, &saved_pairs) {
            eprintln!("[helios] servers.dat sync failed: {err}");
        }
    }
    if fresh_session.kind != "microsoft" {
        if let Err(err) = servers_dat::seed_popular_if_needed(&state.paths, &instance.id) {
            eprintln!("[helios] popular servers.dat seed failed: {err}");
        }
    }

    if settings.auto_backup_on_launch {
        progress.stage("prepare", "Делаем автокопию миров перед запуском…", 0);
        let p_bak = state.paths.clone();
        let iid_bak = instance.id.clone();
        let lim = settings.world_backup_limit.clamp(1, 20) as usize;
        let _ = tokio::task::spawn_blocking(move || {
            worlds::auto_backup_all_worlds_with_limit(&p_bak, &iid_bak, "auto-launch", lim)
        })
        .await;
    }

    let opt_level = instance.optimization.effective_level(instance.optimize_jvm);
    let opt_cfg = instance.optimization.clone();
    if opt_level != OptimizationLevel::Off && opt_cfg.force_discrete_gpu {
        let _ = optimizer::ensure_discrete_gpu_pref(&state.paths, &prepared.java.java_exe);
    }
    let gpu_pref_status = optimizer::gpu_pref_status(&prepared.java.java_exe);

    let plan = launch::build_launch_plan(
        &state.paths,
        &instance,
        &prepared.resolved,
        &prepared.java,
        &fresh_session,
        &[],
        quick_play.as_ref(),
    )?;

    let mut child = launch::spawn_game(&plan)?;
    let Some(pid) = child.id() else {
        let _ = child.start_kill();
        return Err(AppError::msg("Не удалось получить PID процесса Minecraft"));
    };
    let process_boost = optimizer::apply_process_boost(pid, opt_level, opt_cfg.process_boost);
    let sys_mem = crate::core::system::detect_system_memory();
    let logical_cores = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(4);
    let jvm_summary = optimizer::build_jvm_plan(
        &instance,
        prepared.resolved.jvm_major(),
        logical_cores,
        sys_mem.available_mb,
    );
    optimizer::save_last_launch_report(
        &state.paths,
        &instance.id,
        optimizer::LastLaunchReport {
            timestamp: Utc::now().to_rfc3339(),
            level: opt_level,
            gc_mode: jvm_summary.resolved_gc.clone(),
            initial_mb: jvm_summary.initial_mb,
            max_mb: jvm_summary.max_mb,
            jvm_major: prepared.resolved.jvm_major(),
            flag_count: jvm_summary.flags.len(),
            gpu_pref_status: gpu_pref_status.clone(),
            process_boost: process_boost.clone(),
            sleep_launcher: opt_cfg.sleep_launcher && settings.sleep_launcher_during_game,
            options_tuned: opt_cfg.applied_options_at.is_some(),
        },
    );
    let started_at = Utc::now().timestamp();
    let redact_token = if fresh_session.kind == "microsoft" && fresh_session.access_token.len() > 8 {
        Some(fresh_session.access_token.clone())
    } else {
        None
    };

    // Update store before reading output so a crash still leaves consistent state.
    let snapshot = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err())?;
        if guard.session_gen == session_gen {
            guard.session = Some(fresh_session);
        }
        guard.running.insert(
            instance.id.clone(),
            RunningGame {
                pid,
                started_at,
            },
        );
        guard.store.settings.active_instance = Some(instance.id.clone());
        if let Some(slot) = guard.store.instances.iter_mut().find(|i| i.id == instance.id) {
            slot.last_played = Some(Utc::now().to_rfc3339());
            slot.launch_count = slot.launch_count.saturating_add(1);
            slot.loader_version = instance.loader_version.clone();
            slot.resolved_version_id = instance.resolved_version_id.clone();
        }
        guard.store.clone()
    };
    let _ = state.write_store(&snapshot);

    let log_dir = state.paths.instance_dir(&instance.id).join("logs");
    let log_file = if tokio::fs::create_dir_all(&log_dir).await.is_ok() {
        let log_path = log_dir.join(format!("helios-{}-{pid}.log", Utc::now().format("%Y%m%d-%H%M%S")));
        let header = format!(
            "Perihel {LAUNCHER_VERSION}\nИнстанс: {}\nВерсия: {}\nJava: {}\n\n",
            instance.name,
            prepared.resolved.id,
            prepared.java.java_exe.display()
        );
        let _ = tokio::fs::write(&log_path, header).await;
        tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .await
            .ok()
            .map(|f| std::sync::Arc::new(tokio::sync::Mutex::new(f)))
    } else {
        None
    };

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    const MAX_LOG_BYTES: usize = 32 * 1024 * 1024;
    let written_bytes = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));

    if let Some(out) = stdout {
        let app_out = app.clone();
        let iid = instance.id.clone();
        let log_writer = log_file.clone();
        let tok = redact_token.clone();
        let counter = written_bytes.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(out).lines();
            while let Ok(Some(mut line)) = lines.next_line().await {
                if let Some(t) = &tok {
                    if line.contains(t.as_str()) {
                        line = line.replace(t.as_str(), "[REDACTED]");
                    }
                }
                if let Some(writer) = &log_writer {
                    if counter.fetch_add(line.len() + 1, std::sync::atomic::Ordering::Relaxed) < MAX_LOG_BYTES {
                        append_log(writer, &line).await;
                    }
                }
                let _ = app_out.emit("game-log", json!({ "instanceId": iid, "line": line }));
            }
        });
    }
    if let Some(err) = stderr {
        let app_err = app.clone();
        let iid = instance.id.clone();
        let log_writer = log_file.clone();
        let tok = redact_token;
        let counter = written_bytes;
        tokio::spawn(async move {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(mut line)) = lines.next_line().await {
                if let Some(t) = &tok {
                    if line.contains(t.as_str()) {
                        line = line.replace(t.as_str(), "[REDACTED]");
                    }
                }
                if let Some(writer) = &log_writer {
                    if counter.fetch_add(line.len() + 1, std::sync::atomic::Ordering::Relaxed) < MAX_LOG_BYTES {
                        append_log(writer, &line).await;
                    }
                }
                let _ = app_err.emit("game-log", json!({ "instanceId": iid, "line": line }));
            }
        });
    }

    let app_exit = app.clone();
    let exit_instance_id = instance.id.clone();
    tokio::spawn(async move {
        let status = child.wait().await;
        let code = status.as_ref().ok().and_then(|s| s.code());
        let error = status.err().map(|e| e.to_string());
        let ended = Utc::now().timestamp();
        let elapsed = (ended - started_at).max(0) as u64;
        let state_handle = app_exit.state::<AppState>();
        let mut total_playtime = elapsed;
        let mut backup_on_exit = false;
        let mut backup_limit = 5usize;
        let mut remaining_game: Option<(String, String, String, i64)> = None;
        if let Ok(mut guard) = state_handle.runtime.lock() {
            guard.running.remove(&exit_instance_id);
            backup_on_exit = guard.store.settings.auto_backup_on_exit;
            backup_limit = guard.store.settings.world_backup_limit.clamp(1, 20) as usize;
            if let Some(slot) = guard
                .store
                .instances
                .iter_mut()
                .find(|i| i.id == exit_instance_id)
            {
                slot.playtime_secs = slot.playtime_secs.saturating_add(elapsed);
                total_playtime = slot.playtime_secs;
            }
            remaining_game = guard.running.iter().next().and_then(|(id, game)| {
                guard.store.instances.iter().find(|i| &i.id == id).map(|inst| (inst.name.clone(), inst.version_id.clone(), inst.loader.clone(), game.started_at))
            });
            let snapshot = guard.store.clone();
            drop(guard);
            let _ = state_handle.write_store(&snapshot);
        }
        if let Some((name, ver, loader, started)) = remaining_game {
            discord_rpc::set_playing(&name, &ver, &loader, started);
        } else {
            discord_rpc::set_in_launcher();
        }
        let _ = app_exit.emit(
            "game-exit",
            json!({
                "instanceId": exit_instance_id,
                "code": code,
                "error": error,
                "playtimeSecs": total_playtime
            }),
        );
        if backup_on_exit {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            let p_bak = state_handle.paths.clone();
            let iid_bak = exit_instance_id.clone();
            let count = tokio::task::spawn_blocking(move || {
                worlds::auto_backup_all_worlds_with_limit(&p_bak, &iid_bak, "auto-exit", backup_limit)
            })
            .await
            .unwrap_or(0);
            if count > 0 {
                let _ = app_exit.emit("worlds-backed-up", json!({ "instanceId": exit_instance_id, "count": count }));
            }
        }
    });

    discord_rpc::set_playing(&instance.name, &instance.version_id, &instance.loader, started_at);
    progress.done("Игра запущена");
    let _ = app.emit(
        "game-started",
        json!({
            "instanceId": instance.id,
            "pid": pid,
            "startedAt": started_at,
            "sleepLauncher": opt_cfg.sleep_launcher && settings.sleep_launcher_during_game,
            "optimizationLevel": opt_level.as_str(),
            "gcMode": jvm_summary.resolved_gc,
            "priorityApplied": process_boost.priority_applied,
            "powerThrottlingDisabled": process_boost.power_throttling_disabled,
            "gpuPrefStatus": gpu_pref_status
        }),
    );
    Ok(())
}

#[tauri::command]
async fn launch_instance(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    task_id: String,
    quick_play_world: Option<String>,
    quick_play_server: Option<String>,
) -> Result<(), String> {
    let quick_play = if let Some(w) = quick_play_world.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(QuickPlay::Singleplayer(w))
    } else if let Some(s) = quick_play_server.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(QuickPlay::Multiplayer(s))
    } else {
        None
    };
    let progress = progress_for(&app, &task_id);
    match launch_inner(&app, &state, &instance_id, quick_play, &progress).await {
        Ok(()) => Ok(()),
        Err(e) => {
            let message = e.to_string();
            progress.fail("Запуск не удался", &message);
            Err(message)
        }
    }
}

#[tauri::command]
async fn stop_game(state: State<'_, AppState>, instance_id: String) -> Result<(), String> {
    let pid = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard
            .running
            .get(&instance_id)
            .map(|g| g.pid)
            .ok_or_else(|| "Этот инстанс сейчас не запущен".to_string())?
    };
    #[cfg(windows)]
    {
        let output = tokio::process::Command::new(system_exe("taskkill.exe"))
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000)
            .output()
            .await
            .map_err(|e| format!("Не удалось остановить игру: {e}"))?;
        if !output.status.success() {
            return Err("Не удалось завершить процесс игры (возможно, он уже закрыт)".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
        Err("Остановка игры поддерживается только в Windows-сборке".into())
    }
}

#[tauri::command]
fn read_game_log(state: State<'_, AppState>, instance_id: String, lines: Option<usize>) -> Result<Vec<String>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let dir = state.paths.instance_dir(&instance_id).join("logs");
    let mut logs: Vec<(std::time::SystemTime, std::path::PathBuf)> = std::fs::read_dir(&dir)
        .map_err(|e| format!("Логи пока недоступны: {e}"))?
        .flatten()
        .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("log"))
        .filter_map(|e| e.metadata().ok().and_then(|m| m.modified().ok()).map(|t| (t, e.path())))
        .collect();
    logs.sort_by(|a, b| b.0.cmp(&a.0));
    let Some((_, latest)) = logs.first() else {
        return Ok(Vec::new());
    };
    let limit = lines.unwrap_or(200).clamp(1, 2000);
    let mut file = std::fs::File::open(latest).map_err(|e| format!("Не удалось прочитать лог: {e}"))?;
    let file_len = file.metadata().map(|m| m.len()).unwrap_or(0);
    const MAX_TAIL_BYTES: u64 = 2 * 1024 * 1024;
    use std::io::{Read, Seek, SeekFrom};
    let offset = file_len.saturating_sub(MAX_TAIL_BYTES);
    let _ = file.seek(SeekFrom::Start(offset));
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).map_err(|e| format!("Не удалось прочитать лог: {e}"))?;
    let text = String::from_utf8_lossy(&buf);
    let mut all: Vec<String> = text.lines().map(|s| s.to_string()).collect();
    if offset > 0 && !all.is_empty() {
        all.remove(0);
    }
    let start = all.len().saturating_sub(limit);
    Ok(all[start..].to_vec())
}

// ------------------------------ SolsticeMods ------------------------------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CurseForgeStatus {
    configured: bool,
    source: String,
}

#[tauri::command]
fn curseforge_status(state: State<'_, AppState>) -> CurseForgeStatus {
    let source = secrets::curseforge_key_source(&state.paths);
    CurseForgeStatus {
        configured: source != "none",
        source: source.to_string(),
    }
}

#[tauri::command]
async fn save_curseforge_key(
    state: State<'_, AppState>,
    api_key: String,
) -> Result<CurseForgeStatus, String> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        secrets::delete_curseforge_api_key(&state.paths).map_err(|e| e.to_string())?;
    } else {
        curseforge::validate_key(trimmed)
            .await
            .map_err(|e| e.to_string())?;
        secrets::set_curseforge_api_key(&state.paths, trimmed).map_err(|e| e.to_string())?;
    }
    let source = secrets::curseforge_key_source(&state.paths);
    Ok(CurseForgeStatus {
        configured: source != "none",
        source: source.to_string(),
    })
}

#[tauri::command]
async fn test_curseforge_key(
    state: State<'_, AppState>,
    api_key: Option<String>,
) -> Result<bool, String> {
    let key = match api_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(k) => k.to_string(),
        None => secrets::get_curseforge_api_key(&state.paths)
            .ok_or_else(|| "Сначала введите API-ключ CurseForge".to_string())?,
    };
    curseforge::validate_key(&key)
        .await
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn delete_curseforge_key(state: State<'_, AppState>) -> Result<CurseForgeStatus, String> {
    secrets::delete_curseforge_api_key(&state.paths).map_err(|e| e.to_string())?;
    let source = secrets::curseforge_key_source(&state.paths);
    Ok(CurseForgeStatus {
        configured: source != "none",
        source: source.to_string(),
    })
}

async fn resolve_missing_with_fallback(
    paths: &Paths,
    inst: &Instance,
    slug: &str,
    progress: &Progress,
) -> AppResult<Vec<String>> {
    match modrinth::resolve_and_install_missing_mod(paths, inst, slug, progress).await {
        Ok(installed) => Ok(installed),
        Err(mr_err) => {
            if let Some(cf_key) = secrets::get_curseforge_api_key(paths) {
                match curseforge::resolve_and_install_missing_mod(&cf_key, paths, inst, slug, progress).await {
                    Ok(installed) => return Ok(installed),
                    Err(cf_err) => {
                        return Err(AppError::msg(format!("{mr_err}\nCurseForge: {cf_err}")));
                    }
                }
            }
            Err(mr_err)
        }
    }
}

async fn resolve_version_with_fallback(
    paths: &Paths,
    inst: &Instance,
    slug: &str,
    target_version: &str,
    progress: &Progress,
) -> AppResult<Vec<String>> {
    match modrinth::resolve_and_install_mod_version(paths, inst, slug, target_version, progress).await {
        Ok(installed) => Ok(installed),
        Err(mr_err) => {
            let mr_text = mr_err.to_string();
            if mr_text.contains("номер сетевого протокола") {
                return Err(mr_err);
            }
            if let Some(cf_key) = secrets::get_curseforge_api_key(paths) {
                match curseforge::resolve_and_install_mod_version(
                    &cf_key,
                    paths,
                    inst,
                    slug,
                    target_version,
                    progress,
                )
                .await
                {
                    Ok(installed) => return Ok(installed),
                    Err(cf_err) => {
                        return Err(AppError::msg(format!("{mr_err}\nCurseForge: {cf_err}")));
                    }
                }
            }
            Err(mr_err)
        }
    }
}

#[tauri::command]
async fn modrinth_search(
    state: State<'_, AppState>,
    query: String,
    project_type: Option<String>,
    loader: Option<String>,
    game_version: Option<String>,
    index: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
    source: Option<String>,
) -> Result<ModrinthSearchResult, String> {
    let ptype = project_type.as_deref().unwrap_or("mod");
    let ldr = loader.as_deref().unwrap_or("");
    let gv = game_version.as_deref().unwrap_or("");
    let idx = index.as_deref().unwrap_or("relevance");
    let off = offset.unwrap_or(0);
    let lim = limit.unwrap_or(20);
    let src = source.as_deref().unwrap_or("modrinth").trim().to_ascii_lowercase();
    match src.as_str() {
        "curseforge" => {
            let key = secrets::get_curseforge_api_key(&state.paths).ok_or_else(|| {
                "Не задан API-ключ CurseForge. Добавьте бесплатный ключ с console.curseforge.com в разделе «Настройки».".to_string()
            })?;
            curseforge::search(&key, &query, ptype, ldr, gv, idx, off, lim)
                .await
                .map_err(|e| e.to_string())
        }
        "all" => {
            let cf_key = secrets::get_curseforge_api_key(&state.paths);
            curseforge::combined_search(cf_key.as_deref(), &query, ptype, ldr, gv, idx, off, lim)
                .await
                .map_err(|e| e.to_string())
        }
        _ => modrinth::search(&query, ptype, ldr, gv, idx, off, lim)
            .await
            .map_err(|e| e.to_string()),
    }
}

#[tauri::command]
async fn modrinth_project(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ModrinthProject, String> {
    if curseforge::is_cf_id(&project_id) {
        let key = secrets::get_curseforge_api_key(&state.paths)
            .ok_or_else(|| "Не задан API-ключ CurseForge. Добавьте ключ в Настройках.".to_string())?;
        return curseforge::project(&key, &project_id)
            .await
            .map_err(|e| e.to_string());
    }
    modrinth::project(&project_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn modrinth_versions(
    state: State<'_, AppState>,
    project_id: String,
    project_type: String,
    game_version: Option<String>,
    loader: Option<String>,
) -> Result<Vec<ModrinthVersion>, String> {
    let gv = game_version.as_deref().unwrap_or("");
    let ldr = loader.as_deref().unwrap_or("");
    if curseforge::is_cf_id(&project_id) {
        let key = secrets::get_curseforge_api_key(&state.paths)
            .ok_or_else(|| "Не задан API-ключ CurseForge. Добавьте ключ в Настройках.".to_string())?;
        return curseforge::project_versions(&key, &project_id, gv, ldr, &project_type)
            .await
            .map_err(|e| e.to_string());
    }
    modrinth::project_versions(&project_id, gv, ldr, &project_type)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn install_mod(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    project_id: String,
    version_id: String,
    task_id: String,
) -> Result<Vec<InstalledMod>, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Сначала выберите инстанс, в который установить мод".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед установкой модов в этот инстанс".into());
    }
    if state.runtime.lock().map(|g| g.launching.contains(&instance_id) || g.busy.contains(&instance_id)).unwrap_or(false) {
        return Err("Подождите завершения текущей операции с инстансом".into());
    }
    let progress = progress_for(&app, &task_id);
    let res = if curseforge::is_cf_id(&project_id) || curseforge::is_cf_id(&version_id) {
        let key = secrets::get_curseforge_api_key(&state.paths)
            .ok_or_else(|| "Не задан API-ключ CurseForge. Добавьте ключ в Настройках.".to_string())?;
        curseforge::install_mod_with_deps(&key, &state.paths, &inst, &project_id, &version_id, &progress).await
    } else {
        modrinth::install_mod_with_deps(&state.paths, &inst, &project_id, &version_id, &progress).await
    };
    match res {
        Ok(_) => Ok(modrinth::read_installed_mods(&state.paths, &instance_id)),
        Err(e) => {
            let message = e.to_string();
            progress.fail("Установка не удалась", &message);
            Err(message)
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AutoFixModOutcome {
    installed: Vec<String>,
    mods: Vec<InstalledMod>,
}

#[tauri::command]
async fn auto_install_missing_mod(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    slug: String,
    task_id: String,
    target_version: Option<String>,
) -> Result<AutoFixModOutcome, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед установкой недостающего мода".into());
    }
    if state.runtime.lock().map(|g| g.launching.contains(&instance_id) || g.busy.contains(&instance_id)).unwrap_or(false) {
        return Err("Подождите завершения текущей операции с инстансом".into());
    }
    let progress = progress_for(&app, &task_id);
    let res = match target_version.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(ver) => resolve_version_with_fallback(&state.paths, &inst, &slug, ver, &progress).await,
        None => resolve_missing_with_fallback(&state.paths, &inst, &slug, &progress).await,
    };
    match res {
        Ok(installed) => Ok(AutoFixModOutcome {
            installed,
            mods: modrinth::read_installed_mods(&state.paths, &instance_id),
        }),
        Err(e) => {
            let message = e.to_string();
            progress.fail("Автоисправление не удалось", &message);
            Err(message)
        }
    }
}

#[tauri::command]
fn list_instance_mods(state: State<'_, AppState>, instance_id: String) -> Result<Vec<InstalledMod>, String> {
    if state.find_instance(&instance_id).is_none() {
        return Err("Инстанс не найден".into());
    }
    Ok(modrinth::read_installed_mods(&state.paths, &instance_id))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DisableModOutcome {
    moved_to: String,
    mods: Vec<InstalledMod>,
}

#[tauri::command]
async fn disable_mod(
    state: State<'_, AppState>,
    instance_id: String,
    filename: String,
) -> Result<DisableModOutcome, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед отключением мода".into());
    }
    if state.runtime.lock().map(|g| g.launching.contains(&instance_id) || g.busy.contains(&instance_id)).unwrap_or(false) {
        return Err("Подождите завершения текущей операции с инстансом".into());
    }
    let (moved_to, mods) = modrinth::disable_mod(&state.paths, &instance_id, &filename)
        .await
        .map_err(|e| e.to_string())?;
    Ok(DisableModOutcome { moved_to, mods })
}

#[tauri::command]
async fn remove_mod(
    state: State<'_, AppState>,
    instance_id: String,
    project_type: String,
    filename: String,
) -> Result<Vec<InstalledMod>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед удалением модов".into());
    }
    if state.runtime.lock().map(|g| g.launching.contains(&instance_id) || g.busy.contains(&instance_id)).unwrap_or(false) {
        return Err("Подождите завершения текущей операции с инстансом".into());
    }
    modrinth::remove_mod(&state.paths, &instance_id, &project_type, &filename)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_modpack_meta(state: State<'_, AppState>, instance_id: String) -> Option<ModpackMeta> {
    state.find_instance(&instance_id)?;
    modrinth::read_modpack_meta(&state.paths, &instance_id)
}

#[tauri::command]
async fn install_modpack(
    app: AppHandle,
    state: State<'_, AppState>,
    version_id: String,
    task_id: String,
) -> Result<BootstrapData, String> {
    let progress = progress_for(&app, &task_id);
    let result: AppResult<BootstrapData> = async {
        let plan = modrinth::resolve_modpack(&state.paths, &version_id, &progress).await?;
        let instance = {
            let guard = state.runtime.lock().map_err(|_| lock_err())?;
            let mut name = plan.name.clone();
            let mut counter = 2;
            while guard.store.instances.iter().any(|i| i.name == name) {
                let suffix = format!(" ({counter})");
                let base: String = plan.name.chars().take(60 - suffix.chars().count()).collect();
                name = format!("{base}{suffix}");
                counter += 1;
            }
            let settings = guard.store.settings.clone();
            Instance {
                id: Uuid::new_v4().to_string(),
                name,
                avatar: "default".into(),
                version_id: plan.mc_version.clone(),
                loader: plan.loader.clone(),
                loader_version: plan.loader_version.clone(),
                resolved_version_id: None,
                memory_mb: settings.default_memory_mb,
                created_at: Utc::now().to_rfc3339(),
                last_played: None,
                playtime_secs: 0,
                launch_count: 0,
                skin_id: None,
                optimize_jvm: settings.optimize_jvm,
                optimization: default_optimization_for_settings(&settings, None),
                custom_jvm_args: Vec::new(),
                resolution: None,
                notes: format!("Модпак «{}» · {}", plan.project_title, plan.version_number),
            }
        };
        let store_snapshot = {
            let guard = state.runtime.lock().map_err(|_| lock_err())?;
            let mut next = guard.store.clone();
            next.instances.push(instance.clone());
            next.settings.active_instance = Some(instance.id.clone());
            next
        };
        state.write_store(&store_snapshot)?;
        {
            let mut guard = state.runtime.lock().map_err(|_| lock_err())?;
            guard.store = store_snapshot;
        }
        if let Err(e) = modrinth::apply_modpack(&state.paths, &instance, &plan, &progress).await {
            if let Ok(mut guard) = state.runtime.lock() {
                guard.store.instances.retain(|i| i.id != instance.id);
                if guard.store.settings.active_instance.as_deref() == Some(instance.id.as_str()) {
                    guard.store.settings.active_instance = guard.store.instances.first().map(|i| i.id.clone());
                }
                let snapshot = guard.store.clone();
                drop(guard);
                let _ = state.write_store(&snapshot);
            }
            let _ = tokio::fs::remove_dir_all(state.paths.instance_dir(&instance.id)).await;
            return Err(e);
        }
        state.bootstrap()
    }
    .await;

    match result {
        Ok(data) => Ok(data),
        Err(e) => {
            let message = e.to_string();
            progress.fail("Установка модпака не удалась", &message);
            Err(message)
        }
    }
}

// ------------------------------ Skins ------------------------------

#[tauri::command]
async fn skins_search(
    state: State<'_, AppState>,
    mode: Option<String>,
    query: Option<String>,
    page: Option<u32>,
    limit: Option<u32>,
) -> Result<SkinSearchResult, String> {
    let paths = state.paths.clone();
    let active_hash = state
        .settings_snapshot()
        .active_skin
        .map(|s| s.hash);
    skins::search_skins(
        &paths,
        mode.as_deref().unwrap_or("trending7"),
        query.as_deref().unwrap_or(""),
        page.unwrap_or(1),
        limit.unwrap_or(24),
        active_hash.as_deref(),
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn skins_tags() -> Result<Vec<SkinTag>, String> {
    skins::fetch_skin_tags().await.map_err(|e| e.to_string())
}

#[tauri::command]
fn skins_list_saved(state: State<'_, AppState>) -> Vec<SavedSkin> {
    skins::read_saved_skins(&state.paths)
}

#[tauri::command]
async fn skins_read_data(state: State<'_, AppState>, id_or_hash: String) -> Result<String, String> {
    let paths = state.paths.clone();
    skins::read_skin_data_url(&paths, &id_or_hash)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn skins_save(
    state: State<'_, AppState>,
    hash: String,
    name: String,
    variant: Option<String>,
    source: Option<String>,
) -> Result<SavedSkin, String> {
    let paths = state.paths.clone();
    skins::save_skin_from_hash(
        &paths,
        &hash,
        &name,
        variant.as_deref().unwrap_or("classic"),
        source.as_deref().unwrap_or("crafty"),
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn skins_import(
    state: State<'_, AppState>,
    name: String,
    variant: Option<String>,
    png_base64: String,
) -> Result<SavedSkin, String> {
    let paths = state.paths.clone();
    skins::import_local_skin(
        &paths,
        &name,
        variant.as_deref().unwrap_or("classic"),
        &png_base64,
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn skins_delete(state: State<'_, AppState>, skin_id: String) -> Result<Vec<SavedSkin>, String> {
    let list = skins::delete_saved_skin(&state.paths, &skin_id).map_err(|e| e.to_string())?;
    let deleted_id = skin_id.trim().to_ascii_lowercase();
    let clear_active = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard
            .store
            .settings
            .active_skin
            .as_ref()
            .map(|a| a.id == deleted_id)
            .unwrap_or(false)
            || guard
                .store
                .instances
                .iter()
                .any(|i| i.skin_id.as_deref() == Some(deleted_id.as_str()))
    };
    if clear_active {
        let active_png = state.paths.skins_dir().join("active.png");
        let snapshot = {
            let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
            let mut next = guard.store.clone();
            if next.settings.active_skin.as_ref().map(|a| a.id == deleted_id).unwrap_or(false) {
                let _ = std::fs::remove_file(&active_png);
                next.settings.active_skin = None;
            }
            for inst in &mut next.instances {
                if inst.skin_id.as_deref() == Some(deleted_id.as_str()) {
                    inst.skin_id = None;
                }
            }
            next
        };
        if state.write_store(&snapshot).is_ok() {
            if let Ok(mut guard) = state.runtime.lock() {
                guard.store = snapshot;
            }
        }
    }
    Ok(list)
}

#[tauri::command]
async fn skins_export(
    state: State<'_, AppState>,
    hash_or_id: String,
    name: String,
) -> Result<String, String> {
    let paths = state.paths.clone();
    skins::export_skin_to_downloads(&paths, &hash_or_id, &name)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn skins_apply(
    state: State<'_, AppState>,
    hash_or_id: String,
    name: String,
    variant: Option<String>,
    source: Option<String>,
) -> Result<ApplySkinOutcome, String> {
    let paths = state.paths.clone();
    let variant_norm = skins::normalize_variant(variant.as_deref().unwrap_or("classic")).to_string();
    let bytes = skins::fetch_skin_png_bytes(&paths, &hash_or_id)
        .await
        .map_err(|e| e.to_string())?;

    let (session_opt, session_gen, settings) = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        (guard.session.clone(), guard.session_gen, guard.store.settings.clone())
    };

    let mut applied_online = false;
    if let Some(session) = session_opt {
        if session.kind == "microsoft" {
            let fresh = auth::ensure_fresh_session(session, &settings)
                .await
                .map_err(|e| e.to_string())?;
            skins::upload_skin_to_minecraft(&fresh.access_token, &variant_norm, &bytes)
                .await
                .map_err(|e| e.to_string())?;
            if let Ok(mut guard) = state.runtime.lock() {
                if guard.session_gen == session_gen {
                    guard.session = Some(fresh);
                }
            }
            applied_online = true;
        }
    }

    let saved = skins::save_skin_from_hash(
        &paths,
        &hash_or_id,
        &name,
        &variant_norm,
        source.as_deref().unwrap_or(""),
    )
    .await
    .map_err(|e| e.to_string())?;

    skins::write_active_skin_copy(&paths, &bytes).map_err(|e| e.to_string())?;
    let active_skin = ActiveSkin {
        id: saved.id,
        name: saved.name,
        hash: saved.hash,
        variant: variant_norm,
        source: saved.source,
        applied_at: Utc::now().to_rfc3339(),
        applied_online,
    };
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.active_skin = Some(active_skin.clone());
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = snapshot;
    }
    let message = if applied_online {
        "Скин загружен и применён в вашем Microsoft-аккаунте Minecraft.".to_string()
    } else {
        "Скин сохранён локально и автоматически подключится в одиночном мире при запуске игры (через ресурспак Perihel или CustomSkinLoader/OfflineSkins). Для отображения другим на онлайн-серверах нужен вход через Microsoft.".to_string()
    };
    Ok(ApplySkinOutcome {
        applied_online,
        active_skin,
        message,
    })
}

#[tauri::command]
fn skins_open_folder(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.paths.skins_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new(system_exe("explorer.exe"))
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть папку скинов: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        Err("Открытие папки поддерживается только в Windows-сборке".into())
    }
}

// ------------------------------ New Helios features ------------------------------

#[tauri::command]
async fn check_updates(state: State<'_, AppState>) -> Result<UpdateCheckResult, String> {
    let repo = state.settings_snapshot().update_repo;
    updates::check_for_updates(&repo)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_and_run_update(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    let repo = state.settings_snapshot().update_repo;
    let progress = progress_for(&app, &task_id);
    let installer = match updates::download_update_installer(&state.paths, &repo, &progress).await {
        Ok(p) => p,
        Err(e) => {
            let msg = e.to_string();
            progress.fail("Обновление не удалось", &msg);
            return Err(msg);
        }
    };
    #[cfg(windows)]
    {
        std::process::Command::new(&installer)
            .spawn()
            .map_err(|e| format!("Не удалось запустить установщик: {e}"))?;
        let app_handle = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(600)).await;
            app_handle.exit(0);
        });
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = installer;
        Err("Автоматический запуск установщика поддерживается только на Windows".into())
    }
}

#[tauri::command]
fn save_update_repo(state: State<'_, AppState>, repo: String) -> Result<BootstrapData, String> {
    let cleaned = to_err(updates::validate_repo(&repo))?;
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.update_repo = cleaned;
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = snapshot.clone();
    }
    discord_rpc::configure(
        snapshot.settings.discord_rpc_enabled,
        &snapshot.settings.effective_discord_client_id(),
    );
    if !snapshot.settings.discord_rpc_enabled {
        discord_rpc::clear();
    } else {
        let running_one = state.runtime.lock().ok().and_then(|g| {
            g.running.iter().next().and_then(|(id, game)| {
                g.store.instances.iter().find(|i| &i.id == id).map(|inst| (inst.name.clone(), inst.version_id.clone(), inst.loader.clone(), game.started_at))
            })
        });
        if let Some((name, ver, loader, started)) = running_one {
            discord_rpc::set_playing(&name, &ver, &loader, started);
        } else {
            discord_rpc::set_in_launcher();
        }
    }
    to_err(state.bootstrap())
}

#[tauri::command]
fn analyze_crash(state: State<'_, AppState>, instance_id: String) -> Result<CrashAnalysis, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let analysis = crash::analyze_instance_crash(&state.paths, &instance_id, &inst.loader);
    let settings = state.settings_snapshot();
    if settings.telemetry_enabled {
        let player = settings.stored_profile.as_ref().map(|p| p.name.as_str());
        if let Some(report) = telemetry::build_crash_report(&inst, &analysis, player) {
            telemetry::spawn_send_if_enabled(settings.telemetry_enabled, &settings.telemetry_url, report);
        }
    }
    Ok(analysis)
}

#[tauri::command]
async fn check_mod_updates(state: State<'_, AppState>, instance_id: String) -> Result<Vec<ModUpdateCandidate>, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let cf_key = secrets::get_curseforge_api_key(&state.paths);
    modrinth::check_mod_updates(&state.paths, &inst, cf_key.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn update_all_mods(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    task_id: String,
) -> Result<ModUpdateOutcome, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед обновлением модов".into());
    }
    if state.runtime.lock().map(|g| g.launching.contains(&instance_id) || g.busy.contains(&instance_id)).unwrap_or(false) {
        return Err("Подождите завершения текущей операции с инстансом".into());
    }
    let auto_backup = state.settings_snapshot().auto_backup_worlds;
    let cf_key = secrets::get_curseforge_api_key(&state.paths);
    let progress = progress_for(&app, &task_id);
    match modrinth::update_all_mods(&state.paths, &inst, auto_backup, cf_key.as_deref(), &progress).await {
        Ok(out) => Ok(out),
        Err(e) => {
            let msg = e.to_string();
            progress.fail("Не удалось обновить моды", &msg);
            Err(msg)
        }
    }
}

#[tauri::command]
fn list_mod_backups(state: State<'_, AppState>, instance_id: String) -> Result<Vec<ModBackupInfo>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    Ok(modrinth::list_mod_backups(&state.paths, &instance_id))
}

#[tauri::command]
fn rollback_mod_backup(
    state: State<'_, AppState>,
    instance_id: String,
    backup_id: String,
) -> Result<Vec<InstalledMod>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед откатом модов".into());
    }
    modrinth::rollback_mod_backup(&state.paths, &instance_id, &backup_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn install_preset_mods(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    presets: Vec<String>,
    task_id: String,
) -> Result<PresetOutcome, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let progress = progress_for(&app, &task_id);
    match modrinth::install_preset_mods(&state.paths, &inst, &presets, &progress).await {
        Ok(out) => Ok(out),
        Err(e) => {
            let msg = e.to_string();
            progress.fail("Установка пресетов не удалась", &msg);
            Err(msg)
        }
    }
}

#[tauri::command]
fn list_worlds(state: State<'_, AppState>, instance_id: String) -> Result<Vec<WorldInfo>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    Ok(worlds::list_worlds(&state.paths, &instance_id))
}

#[tauri::command]
async fn backup_world(
    state: State<'_, AppState>,
    instance_id: String,
    world_folder: String,
) -> Result<WorldBackup, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед созданием копии мира".into());
    }
    let paths = state.paths.clone();
    tokio::task::spawn_blocking(move || worlds::backup_world(&paths, &instance_id, &world_folder, "manual"))
        .await
        .map_err(|e| format!("Ошибка резервного копирования: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_world_backups(state: State<'_, AppState>, instance_id: String) -> Result<Vec<WorldBackup>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    Ok(worlds::list_world_backups(&state.paths, &instance_id))
}

#[tauri::command]
async fn restore_world_backup(
    state: State<'_, AppState>,
    instance_id: String,
    backup_id: String,
) -> Result<WorldInfo, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед восстановлением мира".into());
    }
    let paths = state.paths.clone();
    tokio::task::spawn_blocking(move || worlds::restore_world_backup(&paths, &instance_id, &backup_id))
        .await
        .map_err(|e| format!("Ошибка восстановления мира: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_world_backup(
    state: State<'_, AppState>,
    instance_id: String,
    backup_id: String,
) -> Result<Vec<WorldBackup>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    worlds::delete_world_backup(&state.paths, &instance_id, &backup_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_screenshots(state: State<'_, AppState>, instance_id: String) -> Result<Vec<ScreenshotInfo>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    Ok(worlds::list_screenshots(&state.paths, &instance_id))
}

#[tauri::command]
fn read_screenshot_data(
    state: State<'_, AppState>,
    instance_id: String,
    filename: String,
) -> Result<String, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    worlds::read_screenshot_data_url(&state.paths, &instance_id, &filename)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn copy_screenshot(
    state: State<'_, AppState>,
    instance_id: String,
    filename: String,
) -> Result<(), String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let path = worlds::screenshot_path(&state.paths, &instance_id, &filename).map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || system::copy_image_to_clipboard(&path))
        .await
        .map_err(|e| format!("Ошибка копирования: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_screenshot(
    state: State<'_, AppState>,
    instance_id: String,
    filename: String,
) -> Result<Vec<ScreenshotInfo>, String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    worlds::delete_screenshot(&state.paths, &instance_id, &filename)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_screenshots_folder(state: State<'_, AppState>, instance_id: String) -> Result<(), String> {
    state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let dir = state.paths.instance_dir(&instance_id).join("screenshots");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new(system_exe("explorer.exe"))
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть папку скриншотов: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        Err("Открытие папки поддерживается только в Windows-сборке".into())
    }
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
struct ServerSaveExtra {
    kind: Option<String>,
    notes: Option<String>,
    remote_id: Option<String>,
    panel_url: Option<String>,
    remote_dir: Option<String>,
    local_mods_dir: Option<String>,
    sftp_host: Option<String>,
    sftp_port: Option<u16>,
    sftp_user: Option<String>,
    sftp_key_path: Option<String>,
    local_software: Option<String>,
    local_mc_version: Option<String>,
    local_loader_version: Option<String>,
    local_memory_mb: Option<u32>,
    token: Option<String>,
    clear_token: Option<bool>,
}

fn normalize_server_kind(raw: Option<&str>) -> String {
    match raw.unwrap_or("companion").trim().to_ascii_lowercase().as_str() {
        "exaroton" => "exaroton".into(),
        "pterodactyl" => "pterodactyl".into(),
        "sftp" => "sftp".into(),
        "folder" => "folder".into(),
        "local" => "local".into(),
        _ => "companion".into(),
    }
}

fn find_server(state: &AppState, id: &str) -> Result<FavoriteServer, String> {
    state
        .runtime
        .lock()
        .map_err(|_| lock_err().to_string())?
        .store
        .settings
        .servers
        .iter()
        .find(|s| s.id == id)
        .cloned()
        .ok_or_else(|| "Сервер не найден".to_string())
}

#[tauri::command]
fn save_server(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    address: String,
    instance_id: Option<String>,
    extra: Option<ServerSaveExtra>,
) -> Result<BootstrapData, String> {
    let clean_name = name.trim().to_string();
    if clean_name.is_empty() || clean_name.chars().count() > 48 {
        return Err("Название сервера должно быть от 1 до 48 символов".into());
    }
    let ext = extra.unwrap_or_default();
    let kind = normalize_server_kind(ext.kind.as_deref());
    let addr_in = if address.trim().is_empty() && kind == "local" {
        "127.0.0.1:25565".to_string()
    } else {
        address
    };
    let (_, _, normalized) = servers::parse_server_address(&addr_in).map_err(|e| e.to_string())?;
    let panel_url = match ext.panel_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(u) => Some(remote_hosts::validate_panel_url(u).map_err(|e| e.to_string())?),
        None => None,
    };
    let remote_dir = match ext.remote_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(d) => Some(remote_hosts::validate_remote_dir(Some(d)).map_err(|e| e.to_string())?),
        None => None,
    };
    let inst_ref = instance_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let clean_opt = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

    let saved_id;
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        if let Some(target_id) = id.as_deref().filter(|s| !s.is_empty()) {
            if let Some(existing) = next.settings.servers.iter_mut().find(|s| s.id == target_id) {
                existing.name = clean_name;
                existing.address = normalized;
                existing.instance_id = inst_ref;
                if ext.kind.is_some() {
                    existing.kind = kind;
                }
                if ext.notes.is_some() {
                    existing.notes = ext.notes.unwrap_or_default().chars().take(240).collect();
                }
                if ext.remote_id.is_some() {
                    existing.remote_id = clean_opt(ext.remote_id);
                }
                if ext.panel_url.is_some() {
                    existing.panel_url = panel_url;
                }
                if ext.remote_dir.is_some() {
                    existing.remote_dir = remote_dir;
                }
                if ext.local_mods_dir.is_some() {
                    existing.local_mods_dir = clean_opt(ext.local_mods_dir);
                }
                if ext.sftp_host.is_some() {
                    existing.sftp_host = clean_opt(ext.sftp_host);
                }
                if ext.sftp_port.is_some() {
                    existing.sftp_port = ext.sftp_port.map(|p| p.clamp(1, 65535));
                }
                if ext.sftp_user.is_some() {
                    existing.sftp_user = clean_opt(ext.sftp_user);
                }
                if ext.sftp_key_path.is_some() {
                    existing.sftp_key_path = clean_opt(ext.sftp_key_path);
                }
                if ext.local_software.is_some() {
                    existing.local_software = clean_opt(ext.local_software);
                }
                if ext.local_mc_version.is_some() {
                    existing.local_mc_version = clean_opt(ext.local_mc_version);
                }
                if ext.local_loader_version.is_some() {
                    existing.local_loader_version = clean_opt(ext.local_loader_version);
                }
                if ext.local_memory_mb.is_some() {
                    existing.local_memory_mb = ext.local_memory_mb.map(|m| m.clamp(512, 16384));
                }
                saved_id = existing.id.clone();
            } else {
                return Err("Сервер не найден".into());
            }
        } else {
            if next.settings.servers.len() >= 40 {
                return Err("Можно сохранить не более 40 серверов".into());
            }
            let new_id = Uuid::new_v4().to_string();
            saved_id = new_id.clone();
            next.settings.servers.push(FavoriteServer {
                id: new_id,
                name: clean_name,
                address: normalized,
                instance_id: inst_ref,
                kind,
                notes: ext.notes.unwrap_or_default().chars().take(240).collect(),
                remote_id: clean_opt(ext.remote_id),
                panel_url,
                remote_dir,
                local_mods_dir: clean_opt(ext.local_mods_dir),
                sftp_host: clean_opt(ext.sftp_host),
                sftp_port: ext.sftp_port.map(|p| p.clamp(1, 65535)),
                sftp_user: clean_opt(ext.sftp_user),
                sftp_key_path: clean_opt(ext.sftp_key_path),
                local_software: clean_opt(ext.local_software),
                local_mc_version: clean_opt(ext.local_mc_version),
                local_loader_version: clean_opt(ext.local_loader_version),
                local_memory_mb: ext.local_memory_mb.map(|m| m.clamp(512, 16384)),
                has_token: false,
                cached_manifest_at: None,
            });
        }
        next
    };

    if ext.clear_token.unwrap_or(false) {
        let _ = secrets::delete_server_token(&state.paths, &saved_id);
    } else if let Some(tok) = ext.token.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        secrets::set_server_token(&state.paths, &saved_id, tok).map_err(|e| e.to_string())?;
    }

    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = snapshot.clone();
    }
    discord_rpc::configure(
        snapshot.settings.discord_rpc_enabled,
        &snapshot.settings.effective_discord_client_id(),
    );
    if !snapshot.settings.discord_rpc_enabled {
        discord_rpc::clear();
    } else {
        let running_one = state.runtime.lock().ok().and_then(|g| {
            g.running.iter().next().and_then(|(id, game)| {
                g.store.instances.iter().find(|i| &i.id == id).map(|inst| (inst.name.clone(), inst.version_id.clone(), inst.loader.clone(), game.started_at))
            })
        });
        if let Some((name, ver, loader, started)) = running_one {
            discord_rpc::set_playing(&name, &ver, &loader, started);
        } else {
            discord_rpc::set_in_launcher();
        }
    }
    to_err(state.bootstrap())
}

#[tauri::command]
async fn delete_server(state: State<'_, AppState>, id: String) -> Result<BootstrapData, String> {
    // Stop running local server if present
    let running_pid = {
        state
            .runtime
            .lock()
            .ok()
            .and_then(|mut g| g.local_servers.remove(&id).map(|s| s.pid))
    };
    #[cfg(windows)]
    if let Some(pid) = running_pid {
        let _ = tokio::process::Command::new(system_exe("taskkill.exe"))
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000)
            .output()
            .await;
    }
    let _ = secrets::delete_server_token(&state.paths, &id);
    server_sync::delete_cached_manifest(&state.paths, &id);

    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.servers.retain(|s| s.id != id);
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = snapshot.clone();
    }
    discord_rpc::configure(
        snapshot.settings.discord_rpc_enabled,
        &snapshot.settings.effective_discord_client_id(),
    );
    if !snapshot.settings.discord_rpc_enabled {
        discord_rpc::clear();
    } else {
        let running_one = state.runtime.lock().ok().and_then(|g| {
            g.running.iter().next().and_then(|(id, game)| {
                g.store.instances.iter().find(|i| &i.id == id).map(|inst| (inst.name.clone(), inst.version_id.clone(), inst.loader.clone(), game.started_at))
            })
        });
        if let Some((name, ver, loader, started)) = running_one {
            discord_rpc::set_playing(&name, &ver, &loader, started);
        } else {
            discord_rpc::set_in_launcher();
        }
    }
    to_err(state.bootstrap())
}

#[tauri::command]
async fn ping_server(address: String) -> ServerPingResult {
    servers::ping_server(address).await
}

#[tauri::command]
async fn exaroton_list_account_servers(
    state: State<'_, AppState>,
    token: Option<String>,
    server_id: Option<String>,
) -> Result<Vec<ExarotonServerSummary>, String> {
    let tok = match token.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => t.to_string(),
        None => {
            let sid = server_id.unwrap_or_default();
            secrets::get_server_token(&state.paths, &sid)
                .ok_or_else(|| "Введите API-токен exaroton".to_string())?
        }
    };
    remote_hosts::exaroton_list_servers(&tok)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn server_remote_status(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<RemoteServerStatus, String> {
    let srv = find_server(&state, &server_id)?;
    if srv.kind == "local" {
        let running_opt = state
            .runtime
            .lock()
            .ok()
            .and_then(|g| g.local_servers.get(&server_id).map(|r| r.started_at));
        let props = local_server::read_properties(&state.paths, &server_id).unwrap_or_default();
        let uptime = running_opt.map(|st| Utc::now().timestamp().saturating_sub(st) as u64);
        let online = running_opt.is_some();
        let mut ping_online = false;
        let mut players_on = 0;
        let mut players_max = props.max_players as u64;
        if online {
            let p = servers::ping_server(format!("127.0.0.1:{}", props.server_port)).await;
            ping_online = p.online;
            players_on = p.players_online;
            if p.players_max > 0 {
                players_max = p.players_max;
            }
        }
        return Ok(RemoteServerStatus {
            state: if ping_online {
                "online".into()
            } else if online {
                "starting".into()
            } else {
                "offline".into()
            },
            online: ping_online,
            players_online: players_on,
            players_max,
            software: srv.local_software.unwrap_or_else(|| "vanilla".into()),
            version: srv.local_mc_version.unwrap_or_default(),
            motd: props.motd,
            address: format!("127.0.0.1:{}", props.server_port),
            uptime_secs: uptime,
            ..Default::default()
        });
    }
    remote_hosts::remote_status(&state.paths, &srv)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn server_power(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    signal: String,
) -> Result<(), String> {
    let srv = find_server(&state, &server_id)?;
    let sig = remote_hosts::validate_power_signal(&signal).map_err(|e| e.to_string())?;
    if srv.kind == "local" {
        return local_server_power_inner(&app, &state, &srv, sig).await;
    }
    remote_hosts::remote_power(&state.paths, &srv, sig)
        .await
        .map_err(|e| e.to_string())
}

async fn stop_local_server_inner(
    state: &State<'_, AppState>,
    server_id: &str,
    graceful: bool,
) -> Result<(), String> {
    let entry = state
        .runtime
        .lock()
        .map_err(|_| lock_err().to_string())?
        .local_servers
        .get(server_id)
        .map(|r| (r.pid, r.stdin.clone()));
    let Some((pid, stdin_opt)) = entry else {
        return Ok(());
    };
    if graceful {
        if let Some(stdin_arc) = stdin_opt {
            let mut guard = stdin_arc.lock().await;
            let _ = guard.write_all(b"stop\n").await;
            let _ = guard.flush().await;
        }
        for _ in 0..20 {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            let still_running = state
                .runtime
                .lock()
                .map(|g| g.local_servers.contains_key(server_id))
                .unwrap_or(false);
            if !still_running {
                return Ok(());
            }
        }
    }
    #[cfg(windows)]
    {
        let _ = tokio::process::Command::new(system_exe("taskkill.exe"))
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000)
            .output()
            .await;
    }
    if let Ok(mut g) = state.runtime.lock() {
        g.local_servers.remove(server_id);
    }
    Ok(())
}

async fn local_server_power_inner(
    app: &AppHandle,
    state: &State<'_, AppState>,
    srv: &FavoriteServer,
    signal: &str,
) -> Result<(), String> {
    if signal == "stop" || signal == "kill" {
        return stop_local_server_inner(state, &srv.id, signal == "stop").await;
    }

    if signal == "restart" {
        stop_local_server_inner(state, &srv.id, true).await?;
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    }

    // Start local server
    if state
        .runtime
        .lock()
        .map(|g| g.local_servers.contains_key(&srv.id))
        .unwrap_or(false)
    {
        return Err("Локальный сервер уже запущен".into());
    }
    if !local_server::local_server_jar_exists(&state.paths, &srv.id) {
        return Err("Ядро server.jar ещё не скачано — нажмите «Подготовить сервер»".into());
    }
    if !local_server::is_eula_accepted(&state.paths, &srv.id) {
        return Err("Примите Minecraft EULA в настройках локального сервера".into());
    }
    let mc_ver = srv.local_mc_version.as_deref().unwrap_or("1.21.1");
    let custom_java = state.settings_snapshot().java_path;
    let progress = progress_for(app, &format!("srv-java-{}", srv.id));
    let java = local_server::resolve_java_for_local_server(
        &state.paths,
        custom_java.as_deref(),
        mc_ver,
        &progress,
    )
    .await
    .map_err(|e| e.to_string())?;

    let mem = srv.local_memory_mb.unwrap_or(2048).clamp(512, 16384);
    let cwd = state.paths.local_server_dir(&srv.id);
    let mut cmd = tokio::process::Command::new(&java.java_exe);
    cmd.args([
        format!("-Xms{}M", (mem / 2).max(512)),
        format!("-Xmx{mem}M"),
        "-jar".into(),
        "server.jar".into(),
        "nogui".into(),
    ])
    .current_dir(&cwd)
    .stdin(std::process::Stdio::piped())
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Не удалось запустить локальный сервер: {e}"))?;
    let pid = child.id().unwrap_or(0);
    let stdin_arc = child
        .stdin
        .take()
        .map(|s| std::sync::Arc::new(tokio::sync::Mutex::new(s)));
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let logs = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));

    {
        let mut g = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        g.local_servers.insert(
            srv.id.clone(),
            RunningLocalServer {
                pid,
                started_at: Utc::now().timestamp(),
                stdin: stdin_arc,
                logs: logs.clone(),
            },
        );
    }

    let app_out = app.clone();
    let sid_out = srv.id.clone();
    let logs_out = logs.clone();
    if let Some(so) = stdout {
        tokio::spawn(async move {
            let mut lines = BufReader::new(so).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(mut buf) = logs_out.lock() {
                    buf.push(line.clone());
                    if buf.len() > 400 {
                        buf.remove(0);
                    }
                }
                let _ = app_out.emit("server-log", json!({ "serverId": sid_out, "line": line }));
            }
        });
    }
    let app_err = app.clone();
    let sid_err = srv.id.clone();
    let logs_err = logs.clone();
    if let Some(se) = stderr {
        tokio::spawn(async move {
            let mut lines = BufReader::new(se).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(mut buf) = logs_err.lock() {
                    buf.push(line.clone());
                    if buf.len() > 400 {
                        buf.remove(0);
                    }
                }
                let _ = app_err.emit("server-log", json!({ "serverId": sid_err, "line": line }));
            }
        });
    }
    let app_exit = app.clone();
    let sid_exit = srv.id.clone();
    let state_arc = app.clone();
    tokio::spawn(async move {
        let status = child.wait().await;
        if let Some(st) = state_arc.try_state::<AppState>() {
            if let Ok(mut g) = st.runtime.lock() {
                g.local_servers.remove(&sid_exit);
            }
        }
        let code = status.ok().and_then(|s| s.code());
        let _ = app_exit.emit("server-exit", json!({ "serverId": sid_exit, "code": code }));
    });
    Ok(())
}

#[tauri::command]
async fn server_send_command(
    state: State<'_, AppState>,
    server_id: String,
    command: String,
) -> Result<String, String> {
    let srv = find_server(&state, &server_id)?;
    if srv.kind == "local" {
        let trimmed = command.trim();
        if trimmed.is_empty() || trimmed.len() > 512 || trimmed.chars().any(|c| c == '\n' || c == '\r' || c == '\0') {
            return Err("Введите корректную команду".into());
        }
        let stdin_arc = state
            .runtime
            .lock()
            .map_err(|_| lock_err().to_string())?
            .local_servers
            .get(&server_id)
            .and_then(|r| r.stdin.clone())
            .ok_or_else(|| "Локальный сервер сейчас не запущен".to_string())?;
        let mut g = stdin_arc.lock().await;
        g.write_all(format!("{trimmed}\n").as_bytes())
            .await
            .map_err(|e| format!("Не удалось отправить команду: {e}"))?;
        let _ = g.flush().await;
        return Ok("Команда отправлена".into());
    }
    remote_hosts::remote_command(&state.paths, &srv, &command)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn server_read_log(state: State<'_, AppState>, server_id: String) -> Result<String, String> {
    let srv = find_server(&state, &server_id)?;
    if srv.kind == "local" {
        let mem_lines = state
            .runtime
            .lock()
            .ok()
            .and_then(|g| g.local_servers.get(&server_id).and_then(|r| r.logs.lock().ok().map(|v| v.clone())));
        let lines = match mem_lines {
            Some(v) if !v.is_empty() => v,
            _ => local_server::local_server_logs_tail(&state.paths, &server_id, 250),
        };
        return Ok(lines.join("\n"));
    }
    remote_hosts::remote_read_log(&state.paths, &srv)
        .await
        .map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ServerSyncView {
    manifest: Option<ServerManifest>,
    diff: Option<ModSyncDiff>,
    client_count: usize,
    server_count: usize,
    error: Option<String>,
}

#[tauri::command]
async fn server_sync_diff(
    state: State<'_, AppState>,
    server_id: String,
    instance_id: String,
    source: Option<String>,
) -> Result<ServerSyncView, String> {
    let srv = find_server(&state, &server_id)?;
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Выберите инстанс для сравнения".to_string())?;
    let client_manifest = server_sync::build_instance_manifest(&state.paths, &inst, &inst.name, true, true).await;
    let src_mode = source.unwrap_or_else(|| "auto".into());

    let manifest = if src_mode == "cached" || (src_mode == "auto" && srv.kind == "companion") {
        server_sync::load_cached_manifest(&state.paths, &server_id)
    } else {
        match remote_hosts::remote_list_mods(&state.paths, &srv).await {
            Ok(names) => {
                let m = server_sync::manifest_from_filenames(&srv.name, names, &srv.kind);
                let _ = server_sync::save_cached_manifest(&state.paths, &server_id, &m);
                let snapshot = {
                    let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
                    let mut next = guard.store.clone();
                    if let Some(slot) = next.settings.servers.iter_mut().find(|s| s.id == server_id) {
                        slot.cached_manifest_at = Some(m.created_at.clone());
                    }
                    next
                };
                let _ = state.write_store(&snapshot);
                if let Ok(mut g) = state.runtime.lock() {
                    g.store = snapshot;
                }
                Some(m)
            }
            Err(e) => {
                return Ok(ServerSyncView {
                    manifest: server_sync::load_cached_manifest(&state.paths, &server_id),
                    diff: None,
                    client_count: client_manifest.mods.len(),
                    server_count: 0,
                    error: Some(e.to_string()),
                });
            }
        }
    };

    let diff = manifest
        .as_ref()
        .map(|m| server_sync::compute_sync_diff(&client_manifest.mods, &m.mods));
    let server_count = manifest.as_ref().map(|m| m.mods.len()).unwrap_or(0);
    Ok(ServerSyncView {
        manifest,
        diff,
        client_count: client_manifest.mods.len(),
        server_count,
        error: None,
    })
}

#[tauri::command]
async fn server_import_manifest(
    state: State<'_, AppState>,
    server_id: String,
) -> Result<Option<ServerManifest>, String> {
    let _ = find_server(&state, &server_id)?;
    let chosen = tokio::task::spawn_blocking(|| {
        system::pick_open_file_dialog(
            "Импорт списка модов сервера",
            "Манифест или сборка (*.json;*.mrpack)|*.json;*.mrpack|Все файлы (*.*)|*.*",
        )
    })
    .await
    .map_err(|e| format!("Ошибка диалога: {e}"))?
    .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let manifest = server_sync::import_manifest_from_file(std::path::Path::new(&path_str))
        .map_err(|e| e.to_string())?;
    server_sync::save_cached_manifest(&state.paths, &server_id, &manifest)
        .map_err(|e| e.to_string())?;
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        if let Some(slot) = next.settings.servers.iter_mut().find(|s| s.id == server_id) {
            slot.cached_manifest_at = Some(manifest.created_at.clone());
        }
        next
    };
    let _ = state.write_store(&snapshot);
    if let Ok(mut g) = state.runtime.lock() {
        g.store = snapshot;
    }
    Ok(Some(manifest))
}

#[tauri::command]
async fn server_export_manifest(
    state: State<'_, AppState>,
    instance_id: String,
    server_name: String,
) -> Result<Option<String>, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let default_name = format!("{}-server-mods.json", inst.name);
    let chosen = tokio::task::spawn_blocking(move || {
        system::pick_save_file_dialog(
            "Экспорт манифеста модов сервера",
            "JSON манифест (*.json)|*.json",
            "json",
            &default_name,
        )
    })
    .await
    .map_err(|e| format!("Ошибка диалога: {e}"))?
    .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let manifest = server_sync::build_instance_manifest(&state.paths, &inst, &server_name, false, true).await;
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    crate::core::paths::atomic_write_bytes(std::path::Path::new(&path_str), &bytes)
        .map_err(|e| e.to_string())?;
    Ok(Some(path_str))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExportServerZipOutcome {
    path: String,
    included: usize,
    skipped_client: usize,
}

#[tauri::command]
async fn server_export_mods_zip(
    state: State<'_, AppState>,
    instance_id: String,
    server_name: String,
) -> Result<Option<ExportServerZipOutcome>, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let default_name = format!("{}-server-mods.zip", inst.name);
    let chosen = tokio::task::spawn_blocking(move || {
        system::pick_save_file_dialog(
            "Сохранить архив серверных модов",
            "ZIP архив (*.zip)|*.zip",
            "zip",
            &default_name,
        )
    })
    .await
    .map_err(|e| format!("Ошибка диалога: {e}"))?
    .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let (included, skipped_client) = server_sync::export_server_mods_zip(
        &state.paths,
        &inst,
        &server_name,
        std::path::Path::new(&path_str),
    )
    .await
    .map_err(|e| e.to_string())?;
    Ok(Some(ExportServerZipOutcome {
        path: path_str,
        included,
        skipped_client,
    }))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ServerBatchOutcome {
    ok: Vec<String>,
    failed: Vec<String>,
}

#[tauri::command]
async fn server_upload_mods(
    state: State<'_, AppState>,
    server_id: String,
    instance_id: String,
    filenames: Vec<String>,
) -> Result<ServerBatchOutcome, String> {
    let srv = find_server(&state, &server_id)?;
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let mods_dir = state.paths.instance_dir(&inst.id).join("mods");
    let mut ok = Vec::new();
    let mut failed = Vec::new();
    for raw in filenames.into_iter().take(120) {
        let Ok(safe) = crate::core::paths::sanitize_filename(&raw) else {
            failed.push(format!("{raw}: некорректное имя"));
            continue;
        };
        let path = mods_dir.join(&safe);
        if !path.is_file() {
            failed.push(format!("{safe}: файл не найден"));
            continue;
        }
        match remote_hosts::remote_upload_mod(&state.paths, &srv, &path).await {
            Ok(()) => ok.push(safe),
            Err(e) => failed.push(format!("{safe}: {e}")),
        }
    }
    Ok(ServerBatchOutcome { ok, failed })
}

#[tauri::command]
async fn server_delete_mod(
    state: State<'_, AppState>,
    server_id: String,
    filename: String,
) -> Result<(), String> {
    let srv = find_server(&state, &server_id)?;
    remote_hosts::remote_delete_mod(&state.paths, &srv, &filename)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn server_install_missing_on_client(
    app: AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    queries: Vec<String>,
    task_id: String,
) -> Result<ServerBatchOutcome, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед установкой модов".into());
    }
    let progress = progress_for(&app, &task_id);
    let mut ok = Vec::new();
    let mut failed = Vec::new();
    for q in queries.into_iter().take(60) {
        match resolve_missing_with_fallback(&state.paths, &inst, &q, &progress).await {
            Ok(installed) => {
                if let Some(first) = installed.first() {
                    ok.push(first.clone());
                } else {
                    ok.push(q);
                }
            }
            Err(e) => failed.push(format!("{q}: {e}")),
        }
    }
    Ok(ServerBatchOutcome { ok, failed })
}

#[tauri::command]
async fn server_preflight_check(
    state: State<'_, AppState>,
    server_id: String,
    instance_id: String,
) -> Result<server_sync::PreflightReport, String> {
    let srv = find_server(&state, &server_id)?;
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    Ok(server_sync::run_preflight_check(&state.paths, &srv, &inst).await)
}

#[tauri::command]
fn server_analyze_kick(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<KickDiagnosis, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let diag = server_sync::analyze_kick_log(&state.paths, &instance_id, &inst.loader);
    let settings = state.settings_snapshot();
    if settings.telemetry_enabled {
        let player = settings.stored_profile.as_ref().map(|p| p.name.as_str());
        if let Some(report) = telemetry::build_kick_report(&inst, &diag, player) {
            telemetry::spawn_send_if_enabled(settings.telemetry_enabled, &settings.telemetry_url, report);
        }
    }
    Ok(diag)
}

#[tauri::command]
fn save_telemetry_settings(
    state: State<'_, AppState>,
    enabled: bool,
    notice_seen: Option<bool>,
) -> Result<BootstrapData, String> {
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.telemetry_enabled = enabled;
        next.settings.telemetry_notice_seen = notice_seen.unwrap_or(true);
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = snapshot.clone();
    }
    discord_rpc::configure(
        snapshot.settings.discord_rpc_enabled,
        &snapshot.settings.effective_discord_client_id(),
    );
    if !snapshot.settings.discord_rpc_enabled {
        discord_rpc::clear();
    } else {
        let running_one = state.runtime.lock().ok().and_then(|g| {
            g.running.iter().next().and_then(|(id, game)| {
                g.store.instances.iter().find(|i| &i.id == id).map(|inst| (inst.name.clone(), inst.version_id.clone(), inst.loader.clone(), game.started_at))
            })
        });
        if let Some((name, ver, loader, started)) = running_one {
            discord_rpc::set_playing(&name, &ver, &loader, started);
        } else {
            discord_rpc::set_in_launcher();
        }
    }
    to_err(state.bootstrap())
}

#[tauri::command]
fn preview_telemetry_sample(
    state: State<'_, AppState>,
    instance_id: Option<String>,
) -> telemetry::TelemetryReport {
    let inst = instance_id.and_then(|id| state.find_instance(&id));
    telemetry::sample_report(inst.as_ref())
}

#[tauri::command]
async fn pick_folder_for_server(title: Option<String>) -> Result<Option<String>, String> {
    let t = title.unwrap_or_else(|| "Выберите папку модов сервера".into());
    tokio::task::spawn_blocking(move || system::pick_folder_dialog(&t))
        .await
        .map_err(|e| format!("Ошибка выбора папки: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_ssh_key_file() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(|| {
        system::pick_open_file_dialog(
            "Выберите приватный SSH-ключ",
            "SSH ключи (*.pem;*.key;id_*)|*.pem;*.key;id_*|Все файлы (*.*)|*.*",
        )
    })
    .await
    .map_err(|e| format!("Ошибка диалога: {e}"))?
    .map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LocalServerInfo {
    jar_ready: bool,
    eula_accepted: bool,
    running: bool,
    pid: Option<u32>,
    properties: ServerProperties,
    dir: String,
}

#[tauri::command]
fn local_server_get_info(state: State<'_, AppState>, server_id: String) -> Result<LocalServerInfo, String> {
    let _ = find_server(&state, &server_id)?;
    let (running, pid) = state
        .runtime
        .lock()
        .ok()
        .and_then(|g| g.local_servers.get(&server_id).map(|r| (true, Some(r.pid))))
        .unwrap_or((false, None));
    Ok(LocalServerInfo {
        jar_ready: local_server::local_server_jar_exists(&state.paths, &server_id),
        eula_accepted: local_server::is_eula_accepted(&state.paths, &server_id),
        running,
        pid,
        properties: local_server::read_properties(&state.paths, &server_id).unwrap_or_default(),
        dir: state.paths.local_server_dir(&server_id).to_string_lossy().to_string(),
    })
}

#[tauri::command]
async fn local_server_prepare(
    state: State<'_, AppState>,
    server_id: String,
    software: String,
    mc_version: String,
    loader_version: Option<String>,
    accept_eula: bool,
) -> Result<String, String> {
    let _ = find_server(&state, &server_id)?;
    if !accept_eula {
        return Err("Нужно принять Minecraft EULA (https://aka.ms/MinecraftEULA)".into());
    }
    let label = local_server::download_local_server_jar(
        &state.paths,
        &server_id,
        &software,
        &mc_version,
        loader_version.as_deref(),
    )
    .await
    .map_err(|e| e.to_string())?;
    local_server::write_eula(&state.paths, &server_id, true).map_err(|e| e.to_string())?;
    let props = local_server::read_properties(&state.paths, &server_id).unwrap_or_default();
    local_server::write_properties(&state.paths, &server_id, &props).map_err(|e| e.to_string())?;
    Ok(label)
}

#[tauri::command]
fn local_server_save_props(
    state: State<'_, AppState>,
    server_id: String,
    props: ServerProperties,
    accept_eula: Option<bool>,
) -> Result<ServerProperties, String> {
    let _ = find_server(&state, &server_id)?;
    local_server::write_properties(&state.paths, &server_id, &props).map_err(|e| e.to_string())?;
    if let Some(eula) = accept_eula {
        local_server::write_eula(&state.paths, &server_id, eula).map_err(|e| e.to_string())?;
    }
    local_server::read_properties(&state.paths, &server_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn local_server_backup_world(state: State<'_, AppState>, server_id: String) -> Result<String, String> {
    let _ = find_server(&state, &server_id)?;
    local_server::backup_local_server_world(&state.paths, &server_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn local_server_open_folder(state: State<'_, AppState>, server_id: String) -> Result<(), String> {
    let _ = find_server(&state, &server_id)?;
    let dir = state.paths.local_server_dir(&server_id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        std::process::Command::new(system_exe("explorer.exe"))
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть папку сервера: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        Err("Открытие папки поддерживается только в Windows-сборке".into())
    }
}

#[tauri::command]
async fn cleanup_scan_mods(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<ModCleanupReport, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let servers = state.settings_snapshot().servers;
    Ok(mod_cleanup::scan_instance_cleanup(&state.paths, &inst, &servers).await)
}

#[tauri::command]
fn cleanup_apply_mods(
    state: State<'_, AppState>,
    instance_id: String,
    items: Vec<CleanupActionItem>,
) -> Result<CleanupApplyOutcome, String> {
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед очисткой модов".into());
    }
    if state.find_instance(&instance_id).is_none() {
        return Err("Инстанс не найден".into());
    }
    mod_cleanup::apply_mod_cleanup(&state.paths, &instance_id, items).map_err(|e| e.to_string())
}

#[tauri::command]
fn cleanup_restore_mod(
    state: State<'_, AppState>,
    instance_id: String,
    stored_name: String,
) -> Result<CleanupRestoreOutcome, String> {
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед восстановлением мода".into());
    }
    if state.find_instance(&instance_id).is_none() {
        return Err("Инстанс не найден".into());
    }
    mod_cleanup::restore_disabled_mod(&state.paths, &instance_id, &stored_name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn cleanup_delete_disabled(
    state: State<'_, AppState>,
    instance_id: String,
    stored_names: Vec<String>,
) -> Result<Vec<DisabledModRecord>, String> {
    if state.find_instance(&instance_id).is_none() {
        return Err("Инстанс не найден".into());
    }
    mod_cleanup::delete_disabled_mods(&state.paths, &instance_id, stored_names)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn export_instance_mrpack(
    state: State<'_, AppState>,
    instance_id: String,
    include_worlds: bool,
) -> Result<Option<String>, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    if state.is_running(&instance_id) {
        return Err("Закройте игру перед экспортом сборки".into());
    }
    let default_name = inst.name.clone();
    let chosen = tokio::task::spawn_blocking(move || system::pick_mrpack_save_dialog(&default_name))
        .await
        .map_err(|e| format!("Ошибка диалога сохранения: {e}"))?
        .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let out_path = std::path::PathBuf::from(&path_str);
    modrinth::export_instance_mrpack(&state.paths, &inst, out_path, include_worlds)
        .await
        .map_err(|e| e.to_string())?;
    Ok(Some(path_str))
}

#[tauri::command]
async fn import_instance_mrpack(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Option<BootstrapData>, String> {
    let chosen = tokio::task::spawn_blocking(system::pick_mrpack_open_dialog)
        .await
        .map_err(|e| format!("Ошибка диалога выбора файла: {e}"))?
        .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let progress = progress_for(&app, &task_id);
    let result: AppResult<BootstrapData> = async {
        let plan = modrinth::resolve_local_mrpack(std::path::Path::new(&path_str))?;
        let instance = {
            let guard = state.runtime.lock().map_err(|_| lock_err())?;
            let mut name = plan.name.clone();
            let mut counter = 2;
            while guard.store.instances.iter().any(|i| i.name == name) {
                let suffix = format!(" ({counter})");
                let base: String = plan.name.chars().take(60 - suffix.chars().count()).collect();
                name = format!("{base}{suffix}");
                counter += 1;
            }
            let settings = guard.store.settings.clone();
            Instance {
                id: Uuid::new_v4().to_string(),
                name,
                avatar: "default".into(),
                version_id: plan.mc_version.clone(),
                loader: plan.loader.clone(),
                loader_version: plan.loader_version.clone(),
                resolved_version_id: None,
                memory_mb: settings.default_memory_mb,
                created_at: Utc::now().to_rfc3339(),
                last_played: None,
                playtime_secs: 0,
                launch_count: 0,
                skin_id: None,
                optimize_jvm: settings.optimize_jvm,
                optimization: default_optimization_for_settings(&settings, None),
                custom_jvm_args: Vec::new(),
                resolution: None,
                notes: if plan.summary.trim().is_empty() {
                    "Импортировано из файла .mrpack".to_string()
                } else {
                    plan.summary.chars().take(600).collect()
                },
            }
        };
        let store_snapshot = {
            let guard = state.runtime.lock().map_err(|_| lock_err())?;
            let mut next = guard.store.clone();
            next.instances.push(instance.clone());
            next.settings.active_instance = Some(instance.id.clone());
            next
        };
        state.write_store(&store_snapshot)?;
        {
            let mut guard = state.runtime.lock().map_err(|_| lock_err())?;
            guard.store = store_snapshot;
        }
        if let Err(e) = modrinth::apply_modpack(&state.paths, &instance, &plan, &progress).await {
            if let Ok(mut guard) = state.runtime.lock() {
                guard.store.instances.retain(|i| i.id != instance.id);
                if guard.store.settings.active_instance.as_deref() == Some(instance.id.as_str()) {
                    guard.store.settings.active_instance = guard.store.instances.first().map(|i| i.id.clone());
                }
                let snapshot = guard.store.clone();
                drop(guard);
                let _ = state.write_store(&snapshot);
            }
            let _ = tokio::fs::remove_dir_all(state.paths.instance_dir(&instance.id)).await;
            return Err(e);
        }
        state.bootstrap()
    }
    .await;
    match result {
        Ok(data) => Ok(Some(data)),
        Err(e) => {
            let msg = e.to_string();
            progress.fail("Импорт сборки не удался", &msg);
            Err(msg)
        }
    }
}

fn resolve_existing_java_for_instance(
    paths: &Paths,
    settings: &crate::core::models::Settings,
    instance: &Instance,
) -> (Option<std::path::PathBuf>, Option<u32>) {
    if let Some(custom) = settings.java_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = std::path::PathBuf::from(custom);
        let exe = if p.is_file() {
            Some(p)
        } else {
            let cand = p.join("bin").join("java.exe");
            if cand.is_file() { Some(cand) } else { None }
        };
        if let Some(e) = exe {
            return (Some(e), None);
        }
    }
    let major = crate::core::versions::infer_java_major(&instance.version_id);
    let comp = crate::core::versions::runtime_component_for(major);
    if crate::core::java::runtime_ready(paths, comp) {
        return (
            Some(crate::core::java::runtime_java_exe(paths, comp)),
            Some(major),
        );
    }
    (None, Some(major))
}

#[tauri::command]
fn get_instance_optimization(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<InstanceOptimizationReport, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let settings = state.settings_snapshot();
    let (java_exe, jvm_major) = resolve_existing_java_for_instance(&state.paths, &settings, &inst);
    Ok(optimizer::build_report(
        &state.paths,
        &inst,
        java_exe.as_deref(),
        jvm_major,
    ))
}

#[tauri::command]
fn preview_instance_optimization(
    state: State<'_, AppState>,
    instance_id: String,
    config: OptimizationConfig,
) -> Result<InstanceOptimizationReport, String> {
    let mut inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let level = config.effective_level(inst.optimize_jvm);
    inst.optimization = config;
    inst.optimization.level = Some(level);
    inst.optimize_jvm = level != OptimizationLevel::Off;
    let settings = state.settings_snapshot();
    let (java_exe, jvm_major) = resolve_existing_java_for_instance(&state.paths, &settings, &inst);
    Ok(optimizer::build_report(
        &state.paths,
        &inst,
        java_exe.as_deref(),
        jvm_major,
    ))
}

#[tauri::command]
fn apply_instance_optimization(
    state: State<'_, AppState>,
    instance_id: String,
    config: OptimizationConfig,
) -> Result<ApplyOptimizationResult, String> {
    if state.is_running(&instance_id) {
        return Err("Закройте Minecraft перед применением оптимизации и правкой options.txt.".into());
    }
    let settings = state.settings_snapshot();
    let (result, snapshot) = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let slot = guard
            .store
            .instances
            .iter_mut()
            .find(|i| i.id == instance_id)
            .ok_or_else(|| "Инстанс не найден".to_string())?;
        let (java_exe, jvm_major) = resolve_existing_java_for_instance(&state.paths, &settings, slot);
        let res = to_err(optimizer::apply_instance_optimization(
            &state.paths,
            slot,
            config,
            java_exe.as_deref(),
            jvm_major,
        ))?;
        (res, guard.store.clone())
    };
    to_err(state.write_store(&snapshot))?;
    Ok(result)
}

#[tauri::command]
fn rollback_instance_optimization(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<RollbackOptimizationResult, String> {
    if state.is_running(&instance_id) {
        return Err("Закройте Minecraft перед откатом настроек.".into());
    }
    let settings = state.settings_snapshot();
    let (result, snapshot) = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let slot = guard
            .store
            .instances
            .iter_mut()
            .find(|i| i.id == instance_id)
            .ok_or_else(|| "Инстанс не найден".to_string())?;
        let (java_exe, jvm_major) = resolve_existing_java_for_instance(&state.paths, &settings, slot);
        let res = to_err(optimizer::rollback_instance_optimization(
            &state.paths,
            slot,
            java_exe.as_deref(),
            jvm_major,
        ))?;
        (res, guard.store.clone())
    };
    to_err(state.write_store(&snapshot))?;
    Ok(result)
}

#[tauri::command]
fn set_instance_skin(
    state: State<'_, AppState>,
    instance_id: String,
    skin_id: Option<String>,
) -> Result<BootstrapData, String> {
    let cleaned = match skin_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => Some(crate::core::paths::safe_id(s).map_err(|e| e.to_string())?),
        None => None,
    };
    let snapshot = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let slot = guard
            .store
            .instances
            .iter_mut()
            .find(|i| i.id == instance_id)
            .ok_or_else(|| "Инстанс не найден".to_string())?;
        slot.skin_id = cleaned;
        guard.store.clone()
    };
    to_err(state.write_store(&snapshot))?;
    to_err(state.bootstrap())
}

// ------------------------------ External launcher import, CF zip, share packs & Discord RPC ------------------------------

#[tauri::command]
fn discord_rpc_status() -> DiscordRpcStatus {
    discord_rpc::status()
}

#[tauri::command]
async fn discover_external_launchers() -> Result<ExternalDiscoveryResult, String> {
    tokio::task::spawn_blocking(launcher_import::discover_external_launchers)
        .await
        .map_err(|e| format!("Ошибка поиска лаунчеров: {e}"))
}

#[tauri::command]
async fn scan_custom_launcher_folder(path: Option<String>) -> Result<Option<ExternalDiscoveryResult>, String> {
    let target = match path.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(p) => p,
        None => {
            let picked = tokio::task::spawn_blocking(|| {
                system::pick_folder_dialog("Выберите папку лаунчера или инстанса (Prism / Freesm / Modrinth / .minecraft)")
            })
            .await
            .map_err(|e| format!("Ошибка диалога: {e}"))?
            .map_err(|e| e.to_string())?;
            let Some(p) = picked else {
                return Ok(None);
            };
            p
        }
    };
    let res = tokio::task::spawn_blocking(move || launcher_import::scan_custom_external_folder(std::path::Path::new(&target)))
        .await
        .map_err(|e| format!("Ошибка сканирования папки: {e}"))?
        .map_err(|e| e.to_string())?;
    Ok(Some(res))
}

#[tauri::command]
fn import_offline_profile(
    state: State<'_, AppState>,
    username: String,
    uuid: String,
    license_confirmed: bool,
) -> Result<crate::core::models::AccountView, String> {
    let (session, stored) = auth::offline_profile_with_uuid(&username, Some(&uuid), license_confirmed)
        .map_err(|e| e.to_string())?;
    let snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.settings.stored_profile = Some(stored);
        next.settings.offline_license_confirmed = true;
        next
    };
    to_err(state.write_store(&snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.session = Some(session.clone());
        guard.session_gen = guard.session_gen.wrapping_add(1);
        guard.pending_device = None;
        guard.store = snapshot;
    }
    Ok(session.view())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportExternalOutcome {
    bootstrap: BootstrapData,
    summary: launcher_import::ExternalImportSummary,
}

#[tauri::command]
async fn import_external_instance(
    app: AppHandle,
    state: State<'_, AppState>,
    opts: ImportExternalOptions,
    task_id: String,
) -> Result<ImportExternalOutcome, String> {
    let raw_name = opts.name.trim();
    if raw_name.is_empty() {
        return Err("Укажите название сборки".into());
    }
    let mc_version = crate::core::paths::safe_id(&opts.mc_version)
        .map_err(|_| "Укажите корректную версию Minecraft (например 1.20.1)".to_string())?;
    let loader = opts.loader.trim().to_ascii_lowercase();
    if !valid_loader(&loader) {
        return Err("Неизвестный загрузчик".into());
    }
    let loader_version = opts
        .loader_version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|v| crate::core::paths::safe_id(v).ok());

    let instance = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut name: String = raw_name.chars().take(60).collect();
        let mut counter = 2;
        while guard.store.instances.iter().any(|i| i.name == name) {
            let suffix = format!(" ({counter})");
            let base: String = raw_name.chars().take(60 - suffix.chars().count()).collect();
            name = format!("{base}{suffix}");
            counter += 1;
        }
        let settings = guard.store.settings.clone();
        Instance {
            id: Uuid::new_v4().to_string(),
            name,
            avatar: "default".into(),
            version_id: mc_version,
            loader: loader.clone(),
            loader_version: if loader == "vanilla" { None } else { loader_version },
            resolved_version_id: None,
            memory_mb: settings.default_memory_mb,
            created_at: Utc::now().to_rfc3339(),
            last_played: None,
            playtime_secs: 0,
            launch_count: 0,
            skin_id: None,
            optimize_jvm: settings.optimize_jvm,
            optimization: default_optimization_for_settings(&settings, None),
            custom_jvm_args: Vec::new(),
            resolution: None,
            notes: if opts.source_label.trim().is_empty() {
                "Перенесено из другого лаунчера".into()
            } else {
                format!("Перенесено из {}", opts.source_label.trim())
            },
        }
    };
    let progress = progress_for(&app, &task_id);
    let summary = match launcher_import::copy_external_instance(&state.paths, &instance.id, &opts, &progress).await {
        Ok(s) => s,
        Err(e) => {
            let _ = tokio::fs::remove_dir_all(state.paths.instance_dir(&instance.id)).await;
            progress.fail("Перенос сборки не удался", &e.to_string());
            return Err(e.to_string());
        }
    };
    let snapshot = {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store.instances.push(instance.clone());
        guard.store.settings.active_instance = Some(instance.id.clone());
        guard.store.clone()
    };
    to_err(state.write_store(&snapshot))?;
    let bootstrap = to_err(state.bootstrap())?;
    Ok(ImportExternalOutcome { bootstrap, summary })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportModpackAutoOutcome {
    kind: String, // "mrpack" | "curseforge"
    bootstrap: BootstrapData,
    #[serde(skip_serializing_if = "Option::is_none")]
    cf_report: Option<CfModpackInstallReport>,
}

#[tauri::command]
async fn import_modpack_auto(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Option<ImportModpackAutoOutcome>, String> {
    let chosen = tokio::task::spawn_blocking(|| {
        system::pick_open_file_dialog(
            "Импорт модпака (.mrpack или CurseForge .zip)",
            "Модпаки (*.mrpack;*.zip)|*.mrpack;*.zip|Все файлы (*.*)|*.*",
        )
    })
    .await
    .map_err(|e| format!("Ошибка диалога: {e}"))?
    .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let archive_path = std::path::PathBuf::from(&path_str);
    let progress = progress_for(&app, &task_id);

    if cf_modpack::is_curseforge_modpack(&archive_path) {
        let result: AppResult<ImportModpackAutoOutcome> = async {
            let plan = cf_modpack::resolve_local_cf_zip(&archive_path)?;
            let instance = {
                let guard = state.runtime.lock().map_err(|_| lock_err())?;
                let mut name = plan.name.clone();
                let mut counter = 2;
                while guard.store.instances.iter().any(|i| i.name == name) {
                    let suffix = format!(" ({counter})");
                    let base: String = plan.name.chars().take(60 - suffix.chars().count()).collect();
                    name = format!("{base}{suffix}");
                    counter += 1;
                }
                let settings = guard.store.settings.clone();
                Instance {
                    id: Uuid::new_v4().to_string(),
                    name,
                    avatar: "default".into(),
                    version_id: plan.mc_version.clone(),
                    loader: plan.loader.clone(),
                    loader_version: plan.loader_version.clone(),
                    resolved_version_id: None,
                    memory_mb: settings.default_memory_mb,
                    created_at: Utc::now().to_rfc3339(),
                    last_played: None,
                    playtime_secs: 0,
                    launch_count: 0,
                    skin_id: None,
                    optimize_jvm: settings.optimize_jvm,
                    optimization: default_optimization_for_settings(&settings, None),
                    custom_jvm_args: Vec::new(),
                    resolution: None,
                    notes: if plan.author.is_empty() {
                        "Импортировано из CurseForge (.zip)".into()
                    } else {
                        format!("Автор: {} · CurseForge (.zip)", plan.author)
                    },
                }
            };
            let store_snapshot = {
                let guard = state.runtime.lock().map_err(|_| lock_err())?;
                let mut next = guard.store.clone();
                next.instances.push(instance.clone());
                next.settings.active_instance = Some(instance.id.clone());
                next
            };
            state.write_store(&store_snapshot)?;
            {
                let mut guard = state.runtime.lock().map_err(|_| lock_err())?;
                guard.store = store_snapshot;
            }
            let cf_key = secrets::get_curseforge_api_key(&state.paths);
            match cf_modpack::apply_cf_modpack(&state.paths, &instance, &plan, cf_key.as_deref(), &progress).await {
                Ok(report) => Ok(ImportModpackAutoOutcome {
                    kind: "curseforge".into(),
                    bootstrap: state.bootstrap()?,
                    cf_report: Some(report),
                }),
                Err(e) => {
                    if let Ok(mut guard) = state.runtime.lock() {
                        guard.store.instances.retain(|i| i.id != instance.id);
                        if guard.store.settings.active_instance.as_deref() == Some(instance.id.as_str()) {
                            guard.store.settings.active_instance = guard.store.instances.first().map(|i| i.id.clone());
                        }
                        let snap = guard.store.clone();
                        drop(guard);
                        let _ = state.write_store(&snap);
                    }
                    let _ = tokio::fs::remove_dir_all(state.paths.instance_dir(&instance.id)).await;
                    Err(e)
                }
            }
        }
        .await;
        return match result {
            Ok(out) => Ok(Some(out)),
            Err(e) => {
                progress.fail("Импорт модпака CurseForge не удался", &e.to_string());
                Err(e.to_string())
            }
        };
    }

    // Fallback: Modrinth .mrpack
    let plan = modrinth::resolve_local_mrpack(&archive_path).map_err(|e| {
        progress.fail("Импорт модпака не удался", &e.to_string());
        e.to_string()
    })?;
    let instance = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut name = plan.name.clone();
        let mut counter = 2;
        while guard.store.instances.iter().any(|i| i.name == name) {
            let suffix = format!(" ({counter})");
            let base: String = plan.name.chars().take(60 - suffix.chars().count()).collect();
            name = format!("{base}{suffix}");
            counter += 1;
        }
        let settings = guard.store.settings.clone();
        Instance {
            id: Uuid::new_v4().to_string(),
            name,
            avatar: "default".into(),
            version_id: plan.mc_version.clone(),
            loader: plan.loader.clone(),
            loader_version: plan.loader_version.clone(),
            resolved_version_id: None,
            memory_mb: settings.default_memory_mb,
            created_at: Utc::now().to_rfc3339(),
            last_played: None,
            playtime_secs: 0,
            launch_count: 0,
            skin_id: None,
            optimize_jvm: settings.optimize_jvm,
            optimization: default_optimization_for_settings(&settings, None),
            custom_jvm_args: Vec::new(),
            resolution: None,
            notes: if plan.summary.trim().is_empty() {
                "Импортировано из файла .mrpack".to_string()
            } else {
                plan.summary.chars().take(600).collect()
            },
        }
    };
    let store_snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.instances.push(instance.clone());
        next.settings.active_instance = Some(instance.id.clone());
        next
    };
    to_err(state.write_store(&store_snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = store_snapshot;
    }
    if let Err(e) = modrinth::apply_modpack(&state.paths, &instance, &plan, &progress).await {
        if let Ok(mut guard) = state.runtime.lock() {
            guard.store.instances.retain(|i| i.id != instance.id);
            if guard.store.settings.active_instance.as_deref() == Some(instance.id.as_str()) {
                guard.store.settings.active_instance = guard.store.instances.first().map(|i| i.id.clone());
            }
            let snap = guard.store.clone();
            drop(guard);
            let _ = state.write_store(&snap);
        }
        let _ = tokio::fs::remove_dir_all(state.paths.instance_dir(&instance.id)).await;
        progress.fail("Импорт .mrpack не удался", &e.to_string());
        return Err(e.to_string());
    }
    Ok(Some(ImportModpackAutoOutcome {
        kind: "mrpack".into(),
        bootstrap: to_err(state.bootstrap())?,
        cf_report: None,
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareExportCodeOutcome {
    code: String,
    mod_count: usize,
    modrinth_count: usize,
    curseforge_count: usize,
    unknown_count: usize,
}

#[tauri::command]
async fn share_export_code(
    state: State<'_, AppState>,
    instance_id: String,
    server_id: Option<String>,
) -> Result<ShareExportCodeOutcome, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let server = server_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .and_then(|sid| {
            state
                .settings_snapshot()
                .servers
                .into_iter()
                .find(|s| s.id == sid)
                .map(|s| ShareServer { name: s.name, address: s.address })
        });
    let pack = share_pack::build_share_pack(&state.paths, &inst, server)
        .await
        .map_err(|e| e.to_string())?;
    let code = share_pack::encode_share_code(&pack).map_err(|e| e.to_string())?;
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
    Ok(ShareExportCodeOutcome {
        code,
        mod_count: pack.mods.len(),
        modrinth_count: mr,
        curseforge_count: cf,
        unknown_count: unk,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareExportFileOutcome {
    path: String,
    size_bytes: u64,
    mod_count: usize,
    config_count: usize,
}

#[tauri::command]
async fn share_export_file(
    state: State<'_, AppState>,
    instance_id: String,
    server_id: Option<String>,
    include_configs: bool,
) -> Result<Option<ShareExportFileOutcome>, String> {
    let inst = state
        .find_instance(&instance_id)
        .ok_or_else(|| "Инстанс не найден".to_string())?;
    let safe_base: String = inst
        .name
        .chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect::<String>()
        .trim_matches(|c: char| c == ' ' || c == '.')
        .to_string();
    let default_name = format!(
        "{}.hpack",
        if safe_base.is_empty() { "helios-pack" } else { &safe_base }
    );
    let chosen = tokio::task::spawn_blocking(move || {
        system::pick_save_file_dialog(
            "Сохранить лёгкий файл сборки (.hpack)",
            "Сборка Perihel (*.hpack)|*.hpack",
            "hpack",
            &default_name,
        )
    })
    .await
    .map_err(|e| format!("Ошибка диалога: {e}"))?
    .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let server = server_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .and_then(|sid| {
            state
                .settings_snapshot()
                .servers
                .into_iter()
                .find(|s| s.id == sid)
                .map(|s| ShareServer { name: s.name, address: s.address })
        });
    let pack = share_pack::build_share_pack(&state.paths, &inst, server)
        .await
        .map_err(|e| e.to_string())?;
    let paths_c = state.paths.clone();
    let inst_c = inst.clone();
    let pack_c = pack.clone();
    let path_c = std::path::PathBuf::from(&path_str);
    let (size_bytes, config_count) = tokio::task::spawn_blocking(move || {
        share_pack::write_share_file(&paths_c, &inst_c, &pack_c, include_configs, &path_c)
    })
    .await
    .map_err(|e| format!("Ошибка записи файла: {e}"))?
    .map_err(|e| e.to_string())?;
    Ok(Some(ShareExportFileOutcome {
        path: path_str,
        size_bytes,
        mod_count: pack.mods.len(),
        config_count,
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareFilePreviewOutcome {
    path: String,
    preview: SharePackPreview,
}

#[tauri::command]
fn share_preview_code(code: String) -> Result<SharePackPreview, String> {
    share_pack::preview_from_code(&code).map_err(|e| e.to_string())
}

#[tauri::command]
async fn share_preview_file() -> Result<Option<ShareFilePreviewOutcome>, String> {
    let chosen = tokio::task::spawn_blocking(|| {
        system::pick_open_file_dialog(
            "Открыть файл сборки Perihel (.hpack)",
            "Сборка Perihel (*.hpack;*.zip)|*.hpack;*.zip|Все файлы (*.*)|*.*",
        )
    })
    .await
    .map_err(|e| format!("Ошибка диалога: {e}"))?
    .map_err(|e| e.to_string())?;
    let Some(path_str) = chosen else {
        return Ok(None);
    };
    let preview = share_pack::preview_from_file(std::path::Path::new(&path_str)).map_err(|e| e.to_string())?;
    Ok(Some(ShareFilePreviewOutcome { path: path_str, preview }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareImportOutcome {
    bootstrap: BootstrapData,
    report: ShareImportReport,
}

#[tauri::command]
async fn share_import(
    app: AppHandle,
    state: State<'_, AppState>,
    code: Option<String>,
    file_path: Option<String>,
    custom_name: Option<String>,
    add_server: bool,
    task_id: String,
) -> Result<ShareImportOutcome, String> {
    let (pack, source_file) = if let Some(fp) = file_path.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        let pb = std::path::PathBuf::from(fp);
        let (p, _) = share_pack::read_share_file(&pb).map_err(|e| e.to_string())?;
        (p, Some(pb))
    } else if let Some(c) = code.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        (share_pack::decode_share_code(&c).map_err(|e| e.to_string())?, None)
    } else {
        return Err("Вставьте код сборки или выберите файл .hpack".into());
    };

    let raw_name = custom_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&pack.name);
    let instance = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut name: String = raw_name.chars().take(60).collect();
        let mut counter = 2;
        while guard.store.instances.iter().any(|i| i.name == name) {
            let suffix = format!(" ({counter})");
            let base: String = raw_name.chars().take(60 - suffix.chars().count()).collect();
            name = format!("{base}{suffix}");
            counter += 1;
        }
        let settings = guard.store.settings.clone();
        Instance {
            id: Uuid::new_v4().to_string(),
            name,
            avatar: "default".into(),
            version_id: pack.mc_version.clone(),
            loader: pack.loader.clone(),
            loader_version: pack.loader_version.clone(),
            resolved_version_id: None,
            memory_mb: settings.default_memory_mb,
            created_at: Utc::now().to_rfc3339(),
            last_played: None,
            playtime_secs: 0,
            launch_count: 0,
            skin_id: None,
            optimize_jvm: settings.optimize_jvm,
            optimization: default_optimization_for_settings(&settings, None),
            custom_jvm_args: Vec::new(),
            resolution: None,
            notes: if pack.notes.trim().is_empty() {
                "Установлено по коду / файлу Perihel".into()
            } else {
                pack.notes.clone()
            },
        }
    };

    let store_snapshot = {
        let guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        let mut next = guard.store.clone();
        next.instances.push(instance.clone());
        next.settings.active_instance = Some(instance.id.clone());
        next
    };
    to_err(state.write_store(&store_snapshot))?;
    {
        let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
        guard.store = store_snapshot;
    }

    let progress = progress_for(&app, &task_id);
    let cf_key = secrets::get_curseforge_api_key(&state.paths);
    let mut report = match share_pack::install_share_pack(
        &state.paths,
        &instance,
        &pack,
        source_file.as_deref(),
        cf_key.as_deref(),
        &progress,
    )
    .await
    {
        Ok(r) => r,
        Err(e) => {
            if let Ok(mut guard) = state.runtime.lock() {
                guard.store.instances.retain(|i| i.id != instance.id);
                if guard.store.settings.active_instance.as_deref() == Some(instance.id.as_str()) {
                    guard.store.settings.active_instance = guard.store.instances.first().map(|i| i.id.clone());
                }
                let snap = guard.store.clone();
                drop(guard);
                let _ = state.write_store(&snap);
            }
            let _ = tokio::fs::remove_dir_all(state.paths.instance_dir(&instance.id)).await;
            progress.fail("Установка сборки не удалась", &e.to_string());
            return Err(e.to_string());
        }
    };

    if add_server {
        if let Some(srv) = &pack.server {
            let pair = vec![(srv.name.clone(), srv.address.clone())];
            let _ = servers_dat::merge_into_instance(&state.paths, &instance.id, &pair);
            let updated_store = {
                let mut guard = state.runtime.lock().map_err(|_| lock_err().to_string())?;
                let exists = guard
                    .store
                    .settings
                    .servers
                    .iter()
                    .any(|s| s.address.eq_ignore_ascii_case(&srv.address));
                if !exists {
                    guard.store.settings.servers.push(FavoriteServer {
                        id: Uuid::new_v4().to_string(),
                        name: srv.name.clone(),
                        address: srv.address.clone(),
                        instance_id: Some(instance.id.clone()),
                        kind: "companion".into(),
                        ..Default::default()
                    });
                    report.server_added = true;
                }
                guard.store.clone()
            };
            let _ = state.write_store(&updated_store);
        }
    }

    Ok(ShareImportOutcome {
        bootstrap: to_err(state.bootstrap())?,
        report,
    })
}

// ------------------------------ App entry ------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let base = Paths::default_base();
    let state = AppState::load(base).expect("не удалось инициализировать хранилище Perihel");
    crate::core::http::init_verified_cache(&state.paths.cache_dir());
    let init_settings = state.settings_snapshot();
    discord_rpc::configure(
        init_settings.discord_rpc_enabled,
        &init_settings.effective_discord_client_id(),
    );
    if init_settings.discord_rpc_enabled {
        discord_rpc::set_in_launcher();
    }
    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            window_control,
            open_external,
            open_instance_folder,
            create_instance,
            update_instance,
            delete_instance,
            duplicate_instance,
            set_active_instance,
            get_versions,
            get_loader_versions,
            auth_start_device,
            auth_poll_device,
            auth_offline,
            auth_logout,
            save_settings,
            save_ms_client_id,
            launch_instance,
            stop_game,
            read_game_log,
            modrinth_search,
            modrinth_project,
            modrinth_versions,
            curseforge_status,
            save_curseforge_key,
            test_curseforge_key,
            delete_curseforge_key,
            install_mod,
            auto_install_missing_mod,
            list_instance_mods,
            disable_mod,
            remove_mod,
            get_modpack_meta,
            install_modpack,
            skins_search,
            skins_tags,
            skins_list_saved,
            skins_read_data,
            skins_save,
            skins_import,
            skins_delete,
            skins_export,
            skins_apply,
            skins_open_folder,
            check_updates,
            download_and_run_update,
            save_update_repo,
            analyze_crash,
            check_mod_updates,
            update_all_mods,
            list_mod_backups,
            rollback_mod_backup,
            install_preset_mods,
            list_worlds,
            backup_world,
            list_world_backups,
            restore_world_backup,
            delete_world_backup,
            list_screenshots,
            read_screenshot_data,
            copy_screenshot,
            delete_screenshot,
            open_screenshots_folder,
            save_server,
            delete_server,
            ping_server,
            exaroton_list_account_servers,
            server_remote_status,
            server_power,
            server_send_command,
            server_read_log,
            server_sync_diff,
            server_import_manifest,
            server_export_manifest,
            server_export_mods_zip,
            server_upload_mods,
            server_delete_mod,
            server_install_missing_on_client,
            server_preflight_check,
            server_analyze_kick,
            pick_folder_for_server,
            pick_ssh_key_file,
            local_server_get_info,
            local_server_prepare,
            local_server_save_props,
            local_server_backup_world,
            local_server_open_folder,
            cleanup_scan_mods,
            cleanup_apply_mods,
            cleanup_restore_mod,
            cleanup_delete_disabled,
            save_telemetry_settings,
            preview_telemetry_sample,
            export_instance_mrpack,
            import_instance_mrpack,
            import_modpack_auto,
            discover_external_launchers,
            scan_custom_launcher_folder,
            import_offline_profile,
            import_external_instance,
            share_export_code,
            share_export_file,
            share_preview_code,
            share_preview_file,
            share_import,
            discord_rpc_status,
            set_instance_skin,
            get_instance_optimization,
            preview_instance_optimization,
            apply_instance_optimization,
            rollback_instance_optimization
        ])
        .run(tauri::generate_context!())
        .expect("критическая ошибка при запуске Perihel");
}
