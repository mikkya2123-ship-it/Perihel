use crate::core::error::{AppError, AppResult};
use crate::core::models::Instance;
use crate::core::paths::Paths;
use crate::core::system::{detect_system_memory, SystemMemoryInfo};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

// ---------------------------------------------------------------------------
// Public configuration & report models
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum OptimizationLevel {
    Off,
    Min,
    #[default]
    Balanced,
    Max,
}

impl OptimizationLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Min => "min",
            Self::Balanced => "balanced",
            Self::Max => "max",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "off" | "none" | "disabled" => Self::Off,
            "min" | "minimal" | "low" => Self::Min,
            "max" | "maximum" | "high" | "potato" => Self::Max,
            _ => Self::Balanced,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum GcMode {
    #[default]
    Auto,
    G1gc,
    Zgc,
    Parallel,
}

impl GcMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::G1gc => "g1gc",
            Self::Zgc => "zgc",
            Self::Parallel => "parallel",
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OptimizationConfig {
    /// None means legacy instance (falls back to `instance.optimize_jvm`: true -> Balanced, false -> Off).
    #[serde(default)]
    pub level: Option<OptimizationLevel>,
    #[serde(default)]
    pub gc_mode: GcMode,
    #[serde(default = "default_true")]
    pub tune_options: bool,
    #[serde(default = "default_true")]
    pub force_discrete_gpu: bool,
    #[serde(default = "default_true")]
    pub process_boost: bool,
    #[serde(default = "default_true")]
    pub sleep_launcher: bool,
    #[serde(default)]
    pub applied_options_at: Option<String>,
    #[serde(default)]
    pub applied_options_level: Option<OptimizationLevel>,
}

impl Default for OptimizationConfig {
    fn default() -> Self {
        Self {
            level: None,
            gc_mode: GcMode::Auto,
            tune_options: true,
            force_discrete_gpu: true,
            process_boost: true,
            sleep_launcher: true,
            applied_options_at: None,
            applied_options_level: None,
        }
    }
}

impl OptimizationConfig {
    pub fn effective_level(&self, legacy_optimize_jvm: bool) -> OptimizationLevel {
        match self.level {
            Some(lvl) => lvl,
            None => {
                if legacy_optimize_jvm {
                    OptimizationLevel::Balanced
                } else {
                    OptimizationLevel::Off
                }
            }
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vram_mb: u64,
    pub is_discrete: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub cpu_name: String,
    pub logical_cores: u32,
    pub hybrid_cpu_likely: bool,
    pub memory: SystemMemoryInfo,
    pub gpus: Vec<GpuInfo>,
    pub has_discrete_gpu: bool,
    pub disk_free_gb: u64,
    pub recommended_level: OptimizationLevel,
    pub recommendation_reason_ru: String,
    pub recommendation_reason_en: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JvmPlan {
    pub level: OptimizationLevel,
    pub requested_gc: GcMode,
    pub resolved_gc: String,
    pub initial_mb: u32,
    pub max_mb: u32,
    pub jvm_major: u32,
    pub pre_touch: bool,
    pub flags: Vec<String>,
    pub skipped_due_to_custom: bool,
    pub note_ru: Option<String>,
    pub note_en: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OptionChange {
    pub key: String,
    pub label_ru: String,
    pub label_en: String,
    pub before: Option<String>,
    pub after: String,
    pub impact: String, // "high" | "medium" | "low"
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuditFinding {
    pub severity: String, // "good" | "info" | "warn"
    pub title_ru: String,
    pub title_en: String,
    pub detail_ru: String,
    pub detail_en: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessBoostResult {
    pub attempted: bool,
    pub priority_applied: Option<String>,
    pub power_throttling_disabled: bool,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LastLaunchReport {
    pub timestamp: String,
    pub level: OptimizationLevel,
    pub gc_mode: String,
    pub initial_mb: u32,
    pub max_mb: u32,
    pub jvm_major: u32,
    pub flag_count: usize,
    pub gpu_pref_status: String,
    pub process_boost: ProcessBoostResult,
    pub sleep_launcher: bool,
    pub options_tuned: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstanceOptimizationReport {
    pub instance_id: String,
    pub effective_level: OptimizationLevel,
    pub config: OptimizationConfig,
    pub hardware: HardwareProfile,
    pub mod_count: usize,
    pub has_optifine: bool,
    pub jvm_plan: JvmPlan,
    pub options_file_exists: bool,
    pub has_options_backup: bool,
    pub options_changes: Vec<OptionChange>,
    pub java_exe: Option<String>,
    pub gpu_pref_status: String, // "high_performance" | "power_saving" | "system_default" | "unsupported"
    pub has_gpu_backup: bool,
    pub findings: Vec<AuditFinding>,
    pub last_launch: Option<LastLaunchReport>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ApplyOptimizationResult {
    pub options_changed: usize,
    pub options_backed_up: bool,
    pub gpu_pref_applied: bool,
    pub gpu_pref_status: String,
    pub report: InstanceOptimizationReport,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RollbackOptimizationResult {
    pub options_restored: bool,
    pub gpu_restored: bool,
    pub report: InstanceOptimizationReport,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct GpuBackupFile {
    /// Map of normalized exe path -> prior raw registry string (None if value did not exist).
    entries: HashMap<String, Option<String>>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct InstanceOptimizerMeta {
    #[serde(default)]
    last_launch: Option<LastLaunchReport>,
    #[serde(default)]
    last_options_backup_at: Option<String>,
}

// ---------------------------------------------------------------------------
// Paths & persistence helpers
// ---------------------------------------------------------------------------

fn instance_opt_dir(paths: &Paths, instance_id: &str) -> PathBuf {
    paths.instance_dir(instance_id).join(".helios").join("optimizer")
}

fn options_txt_path(paths: &Paths, instance_id: &str) -> PathBuf {
    paths.instance_dir(instance_id).join("options.txt")
}

fn options_backup_path(paths: &Paths, instance_id: &str) -> PathBuf {
    instance_opt_dir(paths, instance_id).join("options.txt.bak")
}

fn instance_meta_path(paths: &Paths, instance_id: &str) -> PathBuf {
    instance_opt_dir(paths, instance_id).join("meta.json")
}

fn global_gpu_backup_path(paths: &Paths) -> PathBuf {
    paths.base.join("optimizer").join("gpu_pref_backup.json")
}

fn read_meta(paths: &Paths, instance_id: &str) -> InstanceOptimizerMeta {
    let p = instance_meta_path(paths, instance_id);
    std::fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_meta(paths: &Paths, instance_id: &str, meta: &InstanceOptimizerMeta) -> AppResult<()> {
    let dir = instance_opt_dir(paths, instance_id);
    std::fs::create_dir_all(&dir)?;
    let bytes = serde_json::to_vec_pretty(meta)?;
    std::fs::write(instance_meta_path(paths, instance_id), bytes)?;
    Ok(())
}

pub fn save_last_launch_report(paths: &Paths, instance_id: &str, report: LastLaunchReport) {
    let mut meta = read_meta(paths, instance_id);
    meta.last_launch = Some(report);
    let _ = write_meta(paths, instance_id, &meta);
}

fn read_gpu_backups(paths: &Paths) -> GpuBackupFile {
    std::fs::read_to_string(global_gpu_backup_path(paths))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_gpu_backups(paths: &Paths, bak: &GpuBackupFile) -> AppResult<()> {
    let p = global_gpu_backup_path(paths);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(p, serde_json::to_vec_pretty(bak)?)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Hardware detection (fast Win32 / registry, zero subprocess spawns)
// ---------------------------------------------------------------------------

fn is_discrete_gpu_name(name: &str) -> bool {
    let l = name.to_ascii_lowercase();
    if l.contains("microsoft basic") || l.contains("remote desktop") || l.contains("virtual") {
        return false;
    }
    if l.contains("nvidia")
        || l.contains("geforce")
        || l.contains("rtx ")
        || l.contains("gtx ")
        || l.contains("quadro")
        || l.contains("intel(r) arc")
        || l.contains("intel arc")
    {
        return true;
    }
    if l.contains("radeon rx")
        || l.contains("radeon pro")
        || l.contains("radeon(tm) rx")
        || l.contains("radeon(tm) pro")
    {
        return true;
    }
    false
}

fn is_hybrid_cpu_name(name: &str) -> bool {
    let l = name.to_ascii_lowercase();
    // Intel 12th–14th gen Core i* & Core Ultra families use P+E hybrid architecture
    if l.contains("core ultra") || l.contains("core(tm) ultra") {
        return true;
    }
    if l.contains("intel") {
        for gen in ["12th gen", "13th gen", "14th gen", "i5-12", "i7-12", "i9-12", "i5-13", "i7-13", "i9-13", "i5-14", "i7-14", "i9-14", "i3-12", "i3-13", "i3-14"] {
            if l.contains(gen) {
                return true;
            }
        }
    }
    false
}

pub fn recommend_level(cores: u32, total_mb: u64, has_discrete_gpu: bool) -> (OptimizationLevel, &'static str, &'static str) {
    if total_mb <= 8192 || (!has_discrete_gpu && cores <= 6) {
        (
            OptimizationLevel::Max,
            "До 8 ГБ ОЗУ или встроенная графика — «Максимальное» даст самый заметный прирост FPS и плавности.",
            "8 GB RAM or integrated graphics — Maximum yields the biggest FPS and smoothness boost.",
        )
    } else if has_discrete_gpu && total_mb >= 24576 && cores >= 12 {
        (
            OptimizationLevel::Balanced,
            "Мощный ПК: «Баланс» уберёт микрофризы через настройку GC и Win32 без урезания картинки.",
            "Strong PC: Balanced removes micro-stutters via GC and Win32 tuning without sacrificing visuals.",
        )
    } else {
        (
            OptimizationLevel::Balanced,
            "Оптимальный выбор под ваш ПК: настройка GC, приоритет процесса, дискретная видеокарта и тихие правки options.txt.",
            "Best fit for your PC: GC tuning, process priority, discrete GPU routing, and safe options.txt tweaks.",
        )
    }
}

pub fn detect_hardware(game_dir: &Path) -> HardwareProfile {
    let memory = detect_system_memory();
    let logical_cores = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(4);
    let cpu_name = detect_cpu_name();
    let hybrid_cpu_likely = is_hybrid_cpu_name(&cpu_name);
    let gpus = detect_gpus();
    let has_discrete_gpu = gpus.iter().any(|g| g.is_discrete);
    let disk_free_gb = detect_disk_free_gb(game_dir);
    let (recommended_level, reason_ru, reason_en) =
        recommend_level(logical_cores, memory.total_mb, has_discrete_gpu);

    HardwareProfile {
        cpu_name,
        logical_cores,
        hybrid_cpu_likely,
        memory,
        gpus,
        has_discrete_gpu,
        disk_free_gb,
        recommended_level,
        recommendation_reason_ru: reason_ru.to_string(),
        recommendation_reason_en: reason_en.to_string(),
    }
}

#[cfg(windows)]
mod win {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    pub type HKEY = isize;
    pub type HANDLE = isize;
    pub const HKEY_LOCAL_MACHINE: HKEY = 0x8000_0002u32 as i32 as isize;
    pub const HKEY_CURRENT_USER: HKEY = 0x8000_0001u32 as i32 as isize;
    pub const KEY_READ: u32 = 0x20019;
    pub const KEY_WRITE: u32 = 0x20006;
    pub const REG_SZ: u32 = 1;
    pub const REG_QWORD: u32 = 11;
    pub const REG_BINARY: u32 = 3;
    pub const ERROR_SUCCESS: i32 = 0;

    pub const PROCESS_SET_INFORMATION: u32 = 0x0200;
    pub const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    pub const ABOVE_NORMAL_PRIORITY_CLASS: u32 = 0x0000_8000;
    pub const HIGH_PRIORITY_CLASS: u32 = 0x0000_0080;
    pub const PROCESS_POWER_THROTTLING_INFO_CLASS: u32 = 4;
    pub const PROCESS_POWER_THROTTLING_CURRENT_VERSION: u32 = 1;
    pub const PROCESS_POWER_THROTTLING_EXECUTION_SPEED: u32 = 0x1;

    #[repr(C)]
    pub struct ProcessPowerThrottlingState {
        pub version: u32,
        pub control_mask: u32,
        pub state_mask: u32,
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(hkey: HKEY, sub_key: *const u16, options: u32, sam: u32, result: *mut HKEY) -> i32;
        fn RegCreateKeyExW(
            hkey: HKEY,
            sub_key: *const u16,
            reserved: u32,
            class: *const u16,
            options: u32,
            sam: u32,
            sec: *const std::ffi::c_void,
            result: *mut HKEY,
            disposition: *mut u32,
        ) -> i32;
        fn RegQueryValueExW(
            hkey: HKEY,
            val_name: *const u16,
            reserved: *mut u32,
            val_type: *mut u32,
            data: *mut u8,
            cb_data: *mut u32,
        ) -> i32;
        fn RegSetValueExW(
            hkey: HKEY,
            val_name: *const u16,
            reserved: u32,
            val_type: u32,
            data: *const u8,
            cb_data: u32,
        ) -> i32;
        fn RegDeleteValueW(hkey: HKEY, val_name: *const u16) -> i32;
        fn RegCloseKey(hkey: HKEY) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> HANDLE;
        fn SetPriorityClass(process: HANDLE, priority_class: u32) -> i32;
        fn SetProcessInformation(
            process: HANDLE,
            info_class: u32,
            info: *const std::ffi::c_void,
            size: u32,
        ) -> i32;
        fn CloseHandle(handle: HANDLE) -> i32;
        fn GetDiskFreeSpaceExW(
            dir: *const u16,
            free_avail: *mut u64,
            total: *mut u64,
            total_free: *mut u64,
        ) -> i32;
    }

    pub fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn reg_read_sz(root: HKEY, subkey: &str, name: &str) -> Option<String> {
        let mut h: HKEY = 0;
        let sk = to_wide(subkey);
        // SAFETY: `sk` is null-terminated UTF-16 and `h` is initialized.
        if unsafe { RegOpenKeyExW(root, sk.as_ptr(), 0, KEY_READ, &mut h) } != ERROR_SUCCESS {
            return None;
        }
        let vn = to_wide(name);
        let mut ty: u32 = 0;
        let mut len: u32 = 0;
        let rc = unsafe { RegQueryValueExW(h, vn.as_ptr(), std::ptr::null_mut(), &mut ty, std::ptr::null_mut(), &mut len) };
        if rc != ERROR_SUCCESS || ty != REG_SZ || len == 0 || len > 16384 {
            unsafe { RegCloseKey(h) };
            return None;
        }
        let mut buf = vec![0u8; len as usize];
        let rc2 = unsafe { RegQueryValueExW(h, vn.as_ptr(), std::ptr::null_mut(), &mut ty, buf.as_mut_ptr(), &mut len) };
        unsafe { RegCloseKey(h) };
        if rc2 != ERROR_SUCCESS {
            return None;
        }
        let u16s: Vec<u16> = buf[..len as usize]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|&v| v != 0)
            .collect();
        let val = String::from_utf16_lossy(&u16s).trim().to_string();
        if val.is_empty() { None } else { Some(val) }
    }

    pub fn reg_read_vram_bytes(root: HKEY, subkey: &str) -> u64 {
        let mut h: HKEY = 0;
        let sk = to_wide(subkey);
        if unsafe { RegOpenKeyExW(root, sk.as_ptr(), 0, KEY_READ, &mut h) } != ERROR_SUCCESS {
            return 0;
        }
        let mut result = 0u64;
        for name in ["HardwareInformation.qwMemorySize", "HardwareInformation.MemorySize"] {
            let vn = to_wide(name);
            let mut ty: u32 = 0;
            let mut buf = [0u8; 8];
            let mut len: u32 = 8;
            let rc = unsafe { RegQueryValueExW(h, vn.as_ptr(), std::ptr::null_mut(), &mut ty, buf.as_mut_ptr(), &mut len) };
            if rc == ERROR_SUCCESS {
                if ty == REG_QWORD && len == 8 {
                    result = u64::from_le_bytes(buf);
                    break;
                } else if ty == REG_BINARY && len == 8 {
                    result = u64::from_le_bytes(buf);
                    break;
                } else if ty == REG_BINARY && len == 4 {
                    result = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as u64;
                    break;
                }
            }
        }
        unsafe { RegCloseKey(h) };
        result
    }

    pub fn reg_write_hkcu_sz(subkey: &str, name: &str, value: &str) -> Result<(), String> {
        let mut h: HKEY = 0;
        let sk = to_wide(subkey);
        let rc = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                sk.as_ptr(),
                0,
                std::ptr::null(),
                0,
                KEY_WRITE,
                std::ptr::null(),
                &mut h,
                std::ptr::null_mut(),
            )
        };
        if rc != ERROR_SUCCESS {
            return Err(format!("RegCreateKeyExW failed: {rc}"));
        }
        let vn = to_wide(name);
        let val_w = to_wide(value);
        let byte_len = (val_w.len() * 2) as u32;
        let rc2 = unsafe {
            RegSetValueExW(h, vn.as_ptr(), 0, REG_SZ, val_w.as_ptr() as *const u8, byte_len)
        };
        unsafe { RegCloseKey(h) };
        if rc2 != ERROR_SUCCESS {
            return Err(format!("RegSetValueExW failed: {rc2}"));
        }
        Ok(())
    }

    pub fn reg_delete_hkcu_val(subkey: &str, name: &str) -> Result<(), String> {
        let mut h: HKEY = 0;
        let sk = to_wide(subkey);
        if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, sk.as_ptr(), 0, KEY_WRITE, &mut h) } != ERROR_SUCCESS {
            return Ok(());
        }
        let vn = to_wide(name);
        let rc = unsafe { RegDeleteValueW(h, vn.as_ptr()) };
        unsafe { RegCloseKey(h) };
        // ERROR_FILE_NOT_FOUND (2) is fine during rollback.
        if rc != ERROR_SUCCESS && rc != 2 {
            return Err(format!("RegDeleteValueW failed: {rc}"));
        }
        Ok(())
    }

    pub fn disk_free_gb(path: &Path) -> u64 {
        let probe = if path.exists() {
            path
        } else {
            path.ancestors().find(|a| a.exists()).unwrap_or_else(|| Path::new("C:\\"))
        };
        let w = to_wide(&probe.to_string_lossy());
        let mut free_avail = 0u64;
        let mut total = 0u64;
        let mut total_free = 0u64;
        let ok = unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut free_avail, &mut total, &mut total_free) };
        if ok == 0 {
            0
        } else {
            free_avail / (1024 * 1024 * 1024)
        }
    }

    pub fn boost_pid(pid: u32, high: bool) -> (Option<String>, bool, Option<String>) {
        // SAFETY: Opens only the child Minecraft PID we just spawned, with minimal access flags.
        let handle = unsafe { OpenProcess(PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if handle == 0 {
            return (None, false, Some("Не удалось открыть процесс Minecraft для настройки приоритета".into()));
        }
        let prio_val = if high { HIGH_PRIORITY_CLASS } else { ABOVE_NORMAL_PRIORITY_CLASS };
        let prio_ok = unsafe { SetPriorityClass(handle, prio_val) } != 0;
        let state = ProcessPowerThrottlingState {
            version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            control_mask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            state_mask: 0, // 0 disables EcoQoS / execution speed throttling
        };
        let throttle_ok = unsafe {
            SetProcessInformation(
                handle,
                PROCESS_POWER_THROTTLING_INFO_CLASS,
                &state as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<ProcessPowerThrottlingState>() as u32,
            )
        } != 0;
        unsafe { CloseHandle(handle) };
        let prio_label = if prio_ok {
            Some(if high { "high".to_string() } else { "above_normal".to_string() })
        } else {
            None
        };
        let err = if !prio_ok && !throttle_ok {
            Some("Windows отклонил изменение приоритета и Power Throttling".into())
        } else {
            None
        };
        (prio_label, throttle_ok, err)
    }
}

#[cfg(windows)]
fn detect_cpu_name() -> String {
    win::reg_read_sz(
        win::HKEY_LOCAL_MACHINE,
        r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
        "ProcessorNameString",
    )
    .unwrap_or_else(|| "Unknown CPU".to_string())
}

#[cfg(not(windows))]
fn detect_cpu_name() -> String {
    "Unknown CPU".to_string()
}

#[cfg(windows)]
fn detect_gpus() -> Vec<GpuInfo> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for idx in 0..16 {
        let key = format!(r"SYSTEM\CurrentControlSet\Control\Class\{{4d36e968-e325-11ce-bfc1-08002be10318}}\{idx:04}");
        let Some(name) = win::reg_read_sz(win::HKEY_LOCAL_MACHINE, &key, "DriverDesc") else {
            continue;
        };
        let l = name.to_ascii_lowercase();
        if l.contains("microsoft basic") || l.contains("remote desktop") || l.contains("parsec") {
            continue;
        }
        if !seen.insert(l) {
            continue;
        }
        let vram_bytes = win::reg_read_vram_bytes(win::HKEY_LOCAL_MACHINE, &key);
        let vram_mb = vram_bytes / (1024 * 1024);
        let is_discrete = is_discrete_gpu_name(&name) || vram_mb >= 3072;
        out.push(GpuInfo {
            name,
            vram_mb,
            is_discrete,
        });
    }
    out.sort_by_key(|g| (!g.is_discrete, std::cmp::Reverse(g.vram_mb)));
    out
}

#[cfg(not(windows))]
fn detect_gpus() -> Vec<GpuInfo> {
    Vec::new()
}

#[cfg(windows)]
fn detect_disk_free_gb(path: &Path) -> u64 {
    win::disk_free_gb(path)
}

#[cfg(not(windows))]
fn detect_disk_free_gb(_path: &Path) -> u64 {
    0
}

// ---------------------------------------------------------------------------
// Windows DirectX High-Performance GPU routing (per-user, fully reversible)
// ---------------------------------------------------------------------------

const GPU_PREFS_KEY: &str = r"Software\Microsoft\DirectX\UserGpuPreferences";

fn normalize_exe_key(exe: &Path) -> String {
    exe.to_string_lossy().replace('/', "\\")
}

#[cfg(windows)]
pub fn gpu_pref_status(exe: &Path) -> String {
    let key = normalize_exe_key(exe);
    match win::reg_read_sz(win::HKEY_CURRENT_USER, GPU_PREFS_KEY, &key) {
        Some(raw) => {
            if raw.contains("GpuPreference=2") {
                "high_performance".to_string()
            } else if raw.contains("GpuPreference=1") {
                "power_saving".to_string()
            } else {
                "system_default".to_string()
            }
        }
        None => "system_default".to_string(),
    }
}

#[cfg(not(windows))]
pub fn gpu_pref_status(_exe: &Path) -> String {
    "unsupported".to_string()
}

#[cfg(windows)]
pub fn ensure_discrete_gpu_pref(paths: &Paths, exe: &Path) -> AppResult<bool> {
    if !exe.exists() {
        return Ok(false);
    }
    let key = normalize_exe_key(exe);
    let current = win::reg_read_sz(win::HKEY_CURRENT_USER, GPU_PREFS_KEY, &key);
    if current.as_deref().is_some_and(|s| s.contains("GpuPreference=2")) {
        return Ok(false); // already set
    }
    let mut bak = read_gpu_backups(paths);
    bak.entries.entry(key.clone()).or_insert_with(|| current.clone());
    let _ = write_gpu_backups(paths, &bak);

    // Preserve any other semicolon options in the entry (e.g. AutoHDREnable).
    let next_val = match current {
        Some(existing) if !existing.trim().is_empty() => {
            let mut parts: Vec<String> = existing
                .split(';')
                .map(str::trim)
                .filter(|p| !p.is_empty() && !p.starts_with("GpuPreference="))
                .map(str::to_string)
                .collect();
            parts.push("GpuPreference=2".to_string());
            format!("{};", parts.join(";"))
        }
        _ => "GpuPreference=2;".to_string(),
    };
    win::reg_write_hkcu_sz(GPU_PREFS_KEY, &key, &next_val)
        .map_err(|e| AppError::msg(format!("Не удалось назначить дискретную видеокарту в Windows: {e}")))?;
    Ok(true)
}

#[cfg(not(windows))]
pub fn ensure_discrete_gpu_pref(_paths: &Paths, _exe: &Path) -> AppResult<bool> {
    Ok(false)
}

#[cfg(windows)]
pub fn restore_gpu_pref(paths: &Paths, exe: &Path) -> AppResult<bool> {
    let key = normalize_exe_key(exe);
    let mut bak = read_gpu_backups(paths);
    let Some(prev) = bak.entries.remove(&key) else {
        return Ok(false);
    };
    match prev {
        Some(raw) => win::reg_write_hkcu_sz(GPU_PREFS_KEY, &key, &raw)
            .map_err(|e| AppError::msg(format!("Не удалось восстановить настройку GPU: {e}")))?,
        None => win::reg_delete_hkcu_val(GPU_PREFS_KEY, &key)
            .map_err(|e| AppError::msg(format!("Не удалось сбросить настройку GPU: {e}")))?,
    }
    let _ = write_gpu_backups(paths, &bak);
    Ok(true)
}

#[cfg(not(windows))]
pub fn restore_gpu_pref(_paths: &Paths, _exe: &Path) -> AppResult<bool> {
    Ok(false)
}

fn has_gpu_backup_for(paths: &Paths, exe: Option<&Path>) -> bool {
    let Some(p) = exe else { return false };
    let key = normalize_exe_key(p);
    read_gpu_backups(paths).entries.contains_key(&key)
}

// ---------------------------------------------------------------------------
// Real Win32 Process Boost (scoped ONLY to the child PID Helios spawned)
// ---------------------------------------------------------------------------

#[cfg(windows)]
pub fn apply_process_boost(pid: u32, level: OptimizationLevel, enabled: bool) -> ProcessBoostResult {
    if !enabled || matches!(level, OptimizationLevel::Off | OptimizationLevel::Min) {
        return ProcessBoostResult {
            attempted: false,
            priority_applied: None,
            power_throttling_disabled: false,
            error: None,
        };
    }
    let high = matches!(level, OptimizationLevel::Max);
    let (priority_applied, power_throttling_disabled, error) = win::boost_pid(pid, high);
    ProcessBoostResult {
        attempted: true,
        priority_applied,
        power_throttling_disabled,
        error,
    }
}

#[cfg(not(windows))]
pub fn apply_process_boost(_pid: u32, _level: OptimizationLevel, _enabled: bool) -> ProcessBoostResult {
    ProcessBoostResult {
        attempted: false,
        priority_applied: None,
        power_throttling_disabled: false,
        error: None,
    }
}

// ---------------------------------------------------------------------------
// Smart JVM & GC flag generator (honest, version-safe, zero snake-oil)
// ---------------------------------------------------------------------------

fn custom_args_specify_gc(custom_args: &[String]) -> bool {
    custom_args.iter().any(|raw| {
        raw.split_whitespace().any(|tok| {
            let l = tok.to_ascii_lowercase();
            l.starts_with("-xx:+use") && l.ends_with("gc")
        })
    })
}

fn g1_region_size_mb(memory_mb: u32) -> &'static str {
    if memory_mb >= 12288 {
        "16M"
    } else if memory_mb >= 4096 {
        "8M"
    } else {
        "4M"
    }
}

pub fn build_jvm_plan(
    instance: &Instance,
    jvm_major: u32,
    logical_cores: u32,
    available_mb: u64,
) -> JvmPlan {
    let cfg = &instance.optimization;
    let level = cfg.effective_level(instance.optimize_jvm);
    let memory = instance.memory_mb.clamp(512, 65536);
    let avail = available_mb.max(2048);

    // Smart initial heap sizing that avoids OS swap thrashing.
    let initial = match level {
        OptimizationLevel::Off | OptimizationLevel::Min => (memory / 4).clamp(256, 1024),
        OptimizationLevel::Balanced => {
            let target = (memory / 2).clamp(512, 2048);
            target.min((avail.saturating_sub(1536)).max(512) as u32)
        }
        OptimizationLevel::Max => {
            if (memory as u64) + 1536 <= avail {
                memory
            } else {
                (memory * 3 / 4)
                    .clamp(512, (avail.saturating_sub(1536)).max(512) as u32)
            }
        }
    };

    let custom_gc = custom_args_specify_gc(&instance.custom_jvm_args);
    let mut flags: Vec<String> = Vec::new();
    flags.push(format!("-Xms{initial}m"));
    flags.push(format!("-Xmx{memory}m"));

    if level == OptimizationLevel::Off {
        return JvmPlan {
            level,
            requested_gc: cfg.gc_mode,
            resolved_gc: "default".into(),
            initial_mb: initial,
            max_mb: memory,
            jvm_major,
            pre_touch: false,
            flags,
            skipped_due_to_custom: false,
            note_ru: Some("Оптимизация JVM выключена — передаются только -Xms и -Xmx.".into()),
            note_en: Some("JVM optimization is off — only -Xms and -Xmx are passed.".into()),
        };
    }

    flags.push("-Dfile.encoding=UTF-8".to_string());

    if custom_gc {
        return JvmPlan {
            level,
            requested_gc: cfg.gc_mode,
            resolved_gc: "custom".into(),
            initial_mb: initial,
            max_mb: memory,
            jvm_major,
            pre_touch: false,
            flags,
            skipped_due_to_custom: true,
            note_ru: Some("В ваших JVM-аргументах уже указан сборщик мусора — Perihel не стал его перезаписывать.".into()),
            note_en: Some("Your custom JVM arguments already select a GC — Perihel left it untouched.".into()),
        };
    }

    // Decide actual GC based on requested mode + Java version + RAM + cores.
    let mut note_ru: Option<String> = None;
    let mut note_en: Option<String> = None;
    let resolved_gc = match cfg.gc_mode {
        GcMode::G1gc => "g1gc",
        GcMode::Parallel => "parallel",
        GcMode::Zgc => {
            if jvm_major >= 21 && memory >= 3072 {
                "zgc"
            } else {
                note_ru = Some(if jvm_major < 21 {
                    format!("ZGC требует Java 21+, а у этой сборки Java {jvm_major} — применён тюненный G1GC.")
                } else {
                    "Для ZGC желательно от 3 ГБ ОЗУ — применён тюненный G1GC.".to_string()
                });
                note_en = Some(if jvm_major < 21 {
                    format!("ZGC requires Java 21+, this instance uses Java {jvm_major} — fell back to tuned G1GC.")
                } else {
                    "ZGC works best with 3+ GB RAM — fell back to tuned G1GC.".to_string()
                });
                "g1gc"
            }
        }
        GcMode::Auto => match level {
            OptimizationLevel::Min => {
                if logical_cores <= 2 && memory < 2560 {
                    "parallel"
                } else {
                    "g1gc"
                }
            }
            OptimizationLevel::Balanced => {
                if logical_cores <= 2 && memory < 2560 {
                    "parallel"
                } else {
                    "g1gc"
                }
            }
            OptimizationLevel::Max => {
                if jvm_major >= 21 && memory >= 4096 && logical_cores >= 4 {
                    "zgc"
                } else {
                    "g1gc"
                }
            }
            OptimizationLevel::Off => "default",
        },
    };

    let safe_pre_touch = (memory as u64) + 1536 <= avail
        && matches!(level, OptimizationLevel::Balanced | OptimizationLevel::Max);
    let region = g1_region_size_mb(memory);
    let parallel_threads = logical_cores.clamp(2, 16);
    let conc_threads = (parallel_threads / 4).max(1);

    match resolved_gc {
        "zgc" => {
            flags.push("-XX:+UseZGC".to_string());
            // Java 21 & 22 need `-XX:+ZGenerational`. Java 23 made it default (deprecated),
            // and Java 24 removed the flag completely — passing it on 24+ aborts JVM startup!
            if matches!(jvm_major, 21 | 22) {
                flags.push("-XX:+ZGenerational".to_string());
            }
            if safe_pre_touch {
                flags.push("-XX:+AlwaysPreTouch".to_string());
            }
            flags.push("-XX:+DisableExplicitGC".to_string());
            flags.push("-XX:+PerfDisableSharedMem".to_string());
            if logical_cores >= 8 {
                flags.push(format!("-XX:ConcGCThreads={}", (logical_cores / 4).clamp(2, 6)));
            }
            flags.push("-XX:ReservedCodeCacheSize=512M".to_string());
            if note_ru.is_none() {
                note_ru = Some(if jvm_major >= 23 {
                    "Generational ZGC (по умолчанию в Java 23+) — минимальные паузы и ровный frametime.".into()
                } else {
                    "Generational ZGC (Java 21/22) — минимальные паузы и ровный frametime.".into()
                });
                note_en = Some(if jvm_major >= 23 {
                    "Generational ZGC (default in Java 23+) — ultra-low pauses and smooth frametime.".into()
                } else {
                    "Generational ZGC (Java 21/22) — ultra-low pauses and smooth frametime.".into()
                });
            }
        }
        "parallel" => {
            flags.push("-XX:+UseParallelGC".to_string());
            flags.push(format!("-XX:ParallelGCThreads={}", logical_cores.clamp(1, 4)));
            flags.push("-XX:+DisableExplicitGC".to_string());
            flags.push("-XX:+PerfDisableSharedMem".to_string());
            if note_ru.is_none() {
                note_ru = Some("ParallelGC выбран для малого числа ядер/ОЗУ — меньше накладных расходов.".into());
                note_en = Some("ParallelGC selected for low core count/RAM — lower collector overhead.".into());
            }
        }
        _ => {
            flags.push("-XX:+UseG1GC".to_string());
            flags.push("-XX:+ParallelRefProcEnabled".to_string());
            flags.push("-XX:+DisableExplicitGC".to_string());
            flags.push("-XX:+PerfDisableSharedMem".to_string());
            match level {
                OptimizationLevel::Min => {
                    flags.push("-XX:MaxGCPauseMillis=150".to_string());
                    if jvm_major >= 17 {
                        flags.push(format!("-XX:G1HeapRegionSize={region}"));
                    }
                }
                OptimizationLevel::Balanced | OptimizationLevel::Max => {
                    let pause_ms = if level == OptimizationLevel::Max { 60 } else { 120 };
                    flags.push(format!("-XX:MaxGCPauseMillis={pause_ms}"));
                    flags.push("-XX:+UnlockExperimentalVMOptions".to_string());
                    if safe_pre_touch {
                        flags.push("-XX:+AlwaysPreTouch".to_string());
                    }
                    flags.push(format!("-XX:G1HeapRegionSize={region}"));
                    flags.push("-XX:G1NewSizePercent=30".to_string());
                    flags.push("-XX:G1MaxNewSizePercent=40".to_string());
                    flags.push("-XX:G1ReservePercent=15".to_string());
                    flags.push("-XX:G1HeapWastePercent=5".to_string());
                    flags.push("-XX:G1MixedGCCountTarget=4".to_string());
                    flags.push("-XX:InitiatingHeapOccupancyPercent=15".to_string());
                    flags.push("-XX:G1MixedGCLiveThresholdPercent=90".to_string());
                    flags.push("-XX:G1RSetUpdatingPauseTimePercent=5".to_string());
                    flags.push("-XX:SurvivorRatio=32".to_string());
                    flags.push("-XX:MaxTenuringThreshold=1".to_string());
                    if jvm_major >= 17 {
                        flags.push("-XX:+UseStringDeduplication".to_string());
                        flags.push(format!("-XX:ParallelGCThreads={parallel_threads}"));
                        flags.push(format!("-XX:ConcGCThreads={conc_threads}"));
                        flags.push("-XX:ReservedCodeCacheSize=512M".to_string());
                    }
                }
                OptimizationLevel::Off => {}
            }
        }
    }

    JvmPlan {
        level,
        requested_gc: cfg.gc_mode,
        resolved_gc: resolved_gc.to_string(),
        initial_mb: initial,
        max_mb: memory,
        jvm_major,
        pre_touch: safe_pre_touch && resolved_gc != "parallel",
        flags,
        skipped_due_to_custom: false,
        note_ru,
        note_en,
    }
}

// ---------------------------------------------------------------------------
// Minecraft version parser & version-aware `options.txt` tuner
// ---------------------------------------------------------------------------

/// Parses "(major, minor)" from ids like "1.21.4", "1.12.2", "1.20.1-forge-...", "26.1".
fn parse_mc_minor(version_id: &str) -> (u32, u32) {
    let base = version_id.split('-').next().unwrap_or(version_id).trim();
    let mut parts = base.split('.').filter_map(|p| p.parse::<u32>().ok());
    let a = parts.next().unwrap_or(1);
    let b = parts.next().unwrap_or(20);
    // Mojang 2026+ calver (e.g. 26.1) is strictly newer than 1.21.x.
    if a >= 25 {
        (a, b)
    } else {
        (a, b)
    }
}

fn is_mc_at_least(version_id: &str, target_minor: u32, target_patch: u32) -> bool {
    let base = version_id.split('-').next().unwrap_or(version_id).trim();
    let nums: Vec<u32> = base.split('.').filter_map(|p| p.parse::<u32>().ok()).collect();
    if nums.is_empty() {
        return true;
    }
    if nums[0] >= 25 {
        return true;
    }
    let maj = nums[0];
    let min = nums.get(1).copied().unwrap_or(0);
    let pat = nums.get(2).copied().unwrap_or(0);
    (maj, min, pat) >= (1, target_minor, target_patch)
}

fn parse_options_map(content: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in content.lines() {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim();
            if !key.is_empty() {
                map.insert(key.to_string(), v.trim().to_string());
            }
        }
    }
    map
}

fn desired_options(
    level: OptimizationLevel,
    version_id: &str,
    existing: &HashMap<String, String>,
) -> Vec<(&'static str, String, &'static str, &'static str, &'static str)> {
    // Returns (key, desired_value, label_ru, label_en, impact)
    if matches!(level, OptimizationLevel::Off | OptimizationLevel::Min) {
        return Vec::new();
    }
    let mut out = Vec::new();
    let (_, _) = parse_mc_minor(version_id);
    let v1_13 = is_mc_at_least(version_id, 13, 0);
    let v1_16 = is_mc_at_least(version_id, 16, 0);
    let v1_18 = is_mc_at_least(version_id, 18, 0);
    let v1_20_5 = is_mc_at_least(version_id, 20, 5);

    let cur_int = |k: &str| existing.get(k).and_then(|s| s.parse::<i32>().ok());
    let cur_f32 = |k: &str| existing.get(k).and_then(|s| s.parse::<f32>().ok());

    match level {
        OptimizationLevel::Balanced => {
            if cur_int("renderDistance").is_some_and(|v| v > 12) {
                out.push(("renderDistance", "12".into(), "Дальность прорисовки", "Render distance", "high"));
            }
            if v1_18 && cur_int("simulationDistance").map(|v| v > 8).unwrap_or(true) {
                out.push(("simulationDistance", "8".into(), "Дальность симуляции", "Simulation distance", "high"));
            }
            if existing.get("entityShadows").map(|s| s == "true").unwrap_or(true) {
                out.push(("entityShadows", "false".into(), "Тени под сущностями", "Entity shadows", "medium"));
            }
            if v1_13 && cur_int("biomeBlendRadius").map(|v| v > 2).unwrap_or(true) {
                out.push(("biomeBlendRadius", "2".into(), "Сглаживание биомов", "Biome blend radius", "medium"));
            }
            if v1_16 && cur_f32("entityDistanceScaling").map(|v| v > 0.85).unwrap_or(true) {
                out.push(("entityDistanceScaling", "0.85".into(), "Дальность сущностей", "Entity distance", "medium"));
            }
            if cur_int("particles").map(|v| v < 1).unwrap_or(true) {
                out.push(("particles", "1".into(), "Частицы (меньше)", "Particles (decreased)", "low"));
            }
            if v1_18 && cur_int("prioritizeChunkUpdates").map(|v| v != 0).unwrap_or(false) {
                out.push(("prioritizeChunkUpdates", "0".into(), "Обновление чанков (плавнее)", "Chunk builder (threaded)", "medium"));
            }
            if v1_20_5 && cur_int("menuBackgroundBlurriness").map(|v| v > 0).unwrap_or(false) {
                out.push(("menuBackgroundBlurriness", "0".into(), "Размытие фона меню", "Menu background blur", "low"));
            }
        }
        OptimizationLevel::Max => {
            if cur_int("renderDistance").map(|v| v > 8).unwrap_or(true) {
                out.push(("renderDistance", "8".into(), "Дальность прорисовки", "Render distance", "high"));
            }
            if v1_18 && cur_int("simulationDistance").map(|v| v > 6).unwrap_or(true) {
                out.push(("simulationDistance", "6".into(), "Дальность симуляции", "Simulation distance", "high"));
            }
            if v1_16 {
                if cur_int("graphicsMode").map(|v| v != 0).unwrap_or(true) {
                    out.push(("graphicsMode", "0".into(), "Графика (Быстрая)", "Graphics (Fast)", "high"));
                }
            } else if existing.get("fancyGraphics").map(|s| s != "false").unwrap_or(true) {
                out.push(("fancyGraphics", "false".into(), "Детальная графика", "Fancy graphics", "high"));
            }
            if existing.get("ao").map(|s| s != "false" && s != "0").unwrap_or(true) {
                let ao_val = if is_mc_at_least(version_id, 19, 4) { "false" } else { "0" };
                // Prefer preserving exact style if key already exists as boolean vs int.
                let val = match existing.get("ao").map(String::as_str) {
                    Some("true") | Some("false") => "false",
                    Some("0") | Some("1") | Some("2") => "0",
                    _ => ao_val,
                };
                out.push(("ao", val.into(), "Мягкое освещение", "Smooth lighting", "high"));
            }
            if existing.get("entityShadows").map(|s| s != "false").unwrap_or(true) {
                out.push(("entityShadows", "false".into(), "Тени под сущностями", "Entity shadows", "medium"));
            }
            if v1_16 && cur_f32("entityDistanceScaling").map(|v| v > 0.55).unwrap_or(true) {
                out.push(("entityDistanceScaling", "0.5".into(), "Дальность сущностей", "Entity distance", "high"));
            }
            if cur_int("particles").map(|v| v < 2).unwrap_or(true) {
                out.push(("particles", "2".into(), "Частицы (минимум)", "Particles (minimal)", "medium"));
            }
            if v1_13 && cur_int("biomeBlendRadius").map(|v| v > 0).unwrap_or(true) {
                out.push(("biomeBlendRadius", "0".into(), "Сглаживание биомов", "Biome blend radius", "medium"));
            }
            if cur_int("mipmapLevels").map(|v| v > 0).unwrap_or(true) {
                out.push(("mipmapLevels", "0".into(), "Уровни mipmap", "Mipmap levels", "medium"));
            }
            let cloud_key = if existing.contains_key("clouds") && !existing.contains_key("renderClouds") {
                "clouds"
            } else {
                "renderClouds"
            };
            let cloud_desired = if cloud_key == "clouds" {
                "false"
            } else if existing.get("renderClouds").is_some_and(|v| v.starts_with('"')) {
                "\"false\""
            } else if is_mc_at_least(version_id, 13, 0) {
                "\"false\""
            } else {
                "false"
            };
            if existing.get(cloud_key).map(|s| s != cloud_desired && s != "false" && s != "\"false\"").unwrap_or(true) {
                out.push((cloud_key, cloud_desired.into(), "Облака (выкл.)", "Clouds (off)", "medium"));
            }
            if existing.get("enableVsync").map(|s| s != "false").unwrap_or(true) {
                out.push(("enableVsync", "false".into(), "Вертикальная синхронизация", "VSync", "medium"));
            }
            if v1_18 && cur_int("prioritizeChunkUpdates").map(|v| v != 0).unwrap_or(true) {
                out.push(("prioritizeChunkUpdates", "0".into(), "Обновление чанков (плавнее)", "Chunk builder (threaded)", "medium"));
            }
            if v1_20_5 && cur_int("menuBackgroundBlurriness").map(|v| v > 0).unwrap_or(true) {
                out.push(("menuBackgroundBlurriness", "0".into(), "Размытие фона меню", "Menu background blur", "low"));
            }
        }
        OptimizationLevel::Off | OptimizationLevel::Min => {}
    }
    out
}

pub fn compute_options_diff(
    paths: &Paths,
    instance_id: &str,
    version_id: &str,
    level: OptimizationLevel,
) -> (bool, Vec<OptionChange>) {
    let opt_path = options_txt_path(paths, instance_id);
    let exists = opt_path.is_file();
    let content = std::fs::read_to_string(&opt_path).unwrap_or_default();
    let existing = parse_options_map(&content);
    let changes = desired_options(level, version_id, &existing)
        .into_iter()
        .filter_map(|(k, after, ru, en, impact)| {
            let before = existing.get(k).cloned();
            if before.as_deref() == Some(after.as_str()) {
                return None;
            }
            Some(OptionChange {
                key: k.to_string(),
                label_ru: ru.to_string(),
                label_en: en.to_string(),
                before,
                after,
                impact: impact.to_string(),
            })
        })
        .collect();
    (exists, changes)
}

/// Applies graphics-only keys while preserving line order, keybinds, audio, language, and unknown keys.
pub fn patch_options_text(original: &str, updates: &[OptionChange]) -> String {
    let newline = if original.contains("\r\n") { "\r\n" } else { "\n" };
    let update_map: HashMap<&str, &str> = updates
        .iter()
        .map(|u| (u.key.as_str(), u.after.as_str()))
        .collect();
    let mut written: HashSet<&str> = HashSet::new();
    let mut lines: Vec<String> = Vec::new();
    for raw_line in original.lines() {
        if let Some((k, _)) = raw_line.split_once(':') {
            let key = k.trim();
            if let Some(&new_val) = update_map.get(key) {
                lines.push(format!("{key}:{new_val}"));
                written.insert(key);
                continue;
            }
        }
        lines.push(raw_line.to_string());
    }
    for u in updates {
        if !written.contains(u.key.as_str()) {
            lines.push(format!("{}:{}", u.key, u.after));
        }
    }
    let mut out = lines.join(newline);
    if !out.is_empty() {
        out.push_str(newline);
    }
    out
}

fn apply_options_tuning(
    paths: &Paths,
    instance: &Instance,
    level: OptimizationLevel,
) -> AppResult<(usize, bool)> {
    let (_, changes) = compute_options_diff(paths, &instance.id, &instance.version_id, level);
    if changes.is_empty() {
        return Ok((0, false));
    }
    let opt_path = options_txt_path(paths, &instance.id);
    let backup_path = options_backup_path(paths, &instance.id);
    std::fs::create_dir_all(instance_opt_dir(paths, &instance.id))?;
    let mut backed_up = false;
    if !backup_path.exists() {
        // Save raw bytes so 1-click rollback restores the exact pre-Helios file (or empty marker if absent).
        let raw = if opt_path.is_file() {
            std::fs::read(&opt_path)?
        } else {
            Vec::new()
        };
        std::fs::write(&backup_path, raw)?;
        let mut meta = read_meta(paths, &instance.id);
        meta.last_options_backup_at = Some(Utc::now().to_rfc3339());
        let _ = write_meta(paths, &instance.id, &meta);
        backed_up = true;
    }
    let original = std::fs::read_to_string(&opt_path).unwrap_or_default();
    let updated = patch_options_text(&original, &changes);
    std::fs::create_dir_all(paths.instance_dir(&instance.id))?;
    std::fs::write(&opt_path, updated)?;
    Ok((changes.len(), backed_up))
}

fn restore_options_backup(paths: &Paths, instance_id: &str) -> AppResult<bool> {
    let backup_path = options_backup_path(paths, instance_id);
    if !backup_path.is_file() {
        return Ok(false);
    }
    let opt_path = options_txt_path(paths, instance_id);
    let raw = std::fs::read(&backup_path)?;
    if raw.is_empty() {
        let _ = std::fs::remove_file(&opt_path);
    } else {
        std::fs::write(&opt_path, raw)?;
    }
    let _ = std::fs::remove_file(&backup_path);
    Ok(true)
}

// ---------------------------------------------------------------------------
// Instance mod inspection & honest diagnostic audit
// ---------------------------------------------------------------------------

fn inspect_mods_dir(paths: &Paths, instance_id: &str) -> (usize, bool) {
    let dir = paths.instance_dir(instance_id).join("mods");
    let Ok(rd) = std::fs::read_dir(dir) else {
        return (0, false);
    };
    let mut count = 0usize;
    let mut optifine = false;
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if name.ends_with(".jar") {
            count += 1;
            if name.contains("optifine") {
                optifine = true;
            }
        }
    }
    (count, optifine)
}

fn expected_jvm_major(version_id: &str) -> u32 {
    crate::core::versions::infer_java_major(version_id)
}

fn build_audit(
    instance: &Instance,
    hw: &HardwareProfile,
    jvm_major: u32,
    mod_count: usize,
    has_optifine: bool,
    gpu_status: &str,
    options_changes: &[OptionChange],
) -> Vec<AuditFinding> {
    let mut findings = Vec::new();
    let cfg = &instance.optimization;
    let level = cfg.effective_level(instance.optimize_jvm);

    if hw.has_discrete_gpu && gpu_status != "high_performance" && gpu_status != "unsupported" {
        findings.push(AuditFinding {
            severity: "warn".into(),
            title_ru: "Для Java не назначена дискретная видеокарта".into(),
            title_en: "Discrete GPU is not pinned for Java".into(),
            detail_ru: "Windows может запускать Minecraft на встроенной графике. Включите «Дискретная видеокарта» и нажмите «Применить».".into(),
            detail_en: "Windows may run Minecraft on integrated graphics. Enable “Discrete GPU” and click Apply.".into(),
        });
    } else if hw.has_discrete_gpu && gpu_status == "high_performance" {
        findings.push(AuditFinding {
            severity: "good".into(),
            title_ru: "Java закреплена за дискретной видеокартой".into(),
            title_en: "Java is pinned to the discrete GPU".into(),
            detail_ru: "В Windows DirectX включён режим «Высокая производительность».".into(),
            detail_en: "Windows DirectX High Performance mode is active.".into(),
        });
    }

    if instance.memory_mb > hw.memory.safe_max_mb as u32 {
        findings.push(AuditFinding {
            severity: "warn".into(),
            title_ru: format!("Выделено слишком много ОЗУ ({} МБ)", instance.memory_mb),
            title_en: format!("Too much RAM allocated ({} MB)", instance.memory_mb),
            detail_ru: format!("Безопасный максимум для вашего ПК — {} МБ, иначе Windows начнёт свопить.", hw.memory.safe_max_mb),
            detail_en: format!("Safe maximum for this PC is {} MB before Windows starts swapping.", hw.memory.safe_max_mb),
        });
    } else if instance.loader == "vanilla" && instance.memory_mb > 6144 {
        findings.push(AuditFinding {
            severity: "info".into(),
            title_ru: "Для Vanilla хватит 4 ГБ ОЗУ".into(),
            title_en: "4 GB RAM is plenty for Vanilla".into(),
            detail_ru: format!("Сейчас стоит {} МБ — лишняя память может удлинять паузы GC.", instance.memory_mb),
            detail_en: format!("Currently set to {} MB — excess heap can increase GC pause duration.", instance.memory_mb),
        });
    } else if mod_count >= 50 && instance.memory_mb < 4096 {
        findings.push(AuditFinding {
            severity: "warn".into(),
            title_ru: format!("Мало ОЗУ для {mod_count} модов"),
            title_en: format!("Low RAM for {mod_count} mods"),
            detail_ru: "Рекомендуем выделить 4–6 ГБ в настройках инстанса, иначе возможны фризы и OutOfMemoryError.".into(),
            detail_en: "Allocate 4–6 GB in instance settings to avoid stutters and OutOfMemoryError.".into(),
        });
    }

    if hw.hybrid_cpu_likely && !cfg.process_boost {
        findings.push(AuditFinding {
            severity: "info".into(),
            title_ru: "Обнаружен гибридный CPU (P/E-ядра)".into(),
            title_en: "Hybrid CPU (P/E cores) detected".into(),
            detail_ru: "Отключение EcoQoS и повышенный приоритет процесса не дают Windows душить поток игры на слабых E-ядрах.".into(),
            detail_en: "Disabling EcoQoS and boosting priority prevents Windows from throttling the game onto efficiency cores.".into(),
        });
    }

    if has_optifine {
        findings.push(AuditFinding {
            severity: "info".into(),
            title_ru: "В сборке найден OptiFine".into(),
            title_en: "OptiFine detected in mods/".into(),
            detail_ru: "Если вы вручную настроили OptiFine, можно выключить «Тюнинг options.txt», чтобы сохранить его пресеты.".into(),
            detail_en: "If you tuned OptiFine manually, you can toggle off “options.txt tuning” to keep your presets.".into(),
        });
    }

    if level != OptimizationLevel::Off && !cfg.sleep_launcher {
        findings.push(AuditFinding {
            severity: "info".into(),
            title_ru: "Шейдеры лаунчера работают во время игры".into(),
            title_en: "Launcher shaders stay active during play".into(),
            detail_ru: "Включите «Усыплять Perihel во время игры», чтобы освободить GPU и видеопамять.".into(),
            detail_en: "Enable “Sleep Perihel during gameplay” to free up GPU and VRAM.".into(),
        });
    }

    if !options_changes.is_empty() && cfg.tune_options && matches!(level, OptimizationLevel::Balanced | OptimizationLevel::Max) {
        findings.push(AuditFinding {
            severity: "info".into(),
            title_ru: format!("Есть {} улучшений в options.txt", options_changes.len()),
            title_en: format!("{} options.txt improvements ready", options_changes.len()),
            detail_ru: "Нажмите «Применить профиль» — Perihel сделает резервную копию и поменяет только графику (бинд клавиш и звук не трогаем).".into(),
            detail_en: "Click “Apply profile” — Perihel backs up first and only adjusts graphics (keybinds and audio stay untouched).".into(),
        });
    }

    if jvm_major >= 21 && level == OptimizationLevel::Max {
        findings.push(AuditFinding {
            severity: "good".into(),
            title_ru: "Доступен Generational ZGC".into(),
            title_en: "Generational ZGC available".into(),
            detail_ru: "Свежая Java позволяет сгладить микрофризы от сборки мусора почти до нуля.".into(),
            detail_en: "Modern Java lets Generational ZGC cut GC stutter down to near zero.".into(),
        });
    }

    if hw.disk_free_gb > 0 && hw.disk_free_gb < 5 {
        findings.push(AuditFinding {
            severity: "warn".into(),
            title_ru: format!("Мало места на диске ({} ГБ)", hw.disk_free_gb),
            title_en: format!("Low disk space ({} GB)", hw.disk_free_gb),
            detail_ru: "Для стабильного свопа, кэша чанков и автокопий миров лучше держать хотя бы 5–10 ГБ свободно.".into(),
            detail_en: "Keep at least 5–10 GB free for stable swap, chunk caches, and world backups.".into(),
        });
    }

    findings
}

// ---------------------------------------------------------------------------
// High-level inspection, apply, and rollback operations
// ---------------------------------------------------------------------------

pub fn build_report(
    paths: &Paths,
    instance: &Instance,
    resolved_java_exe: Option<&Path>,
    resolved_jvm_major: Option<u32>,
) -> InstanceOptimizationReport {
    let hw = detect_hardware(&paths.instance_dir(&instance.id));
    let jvm_major = resolved_jvm_major.unwrap_or_else(|| expected_jvm_major(&instance.version_id));
    let effective_level = instance.optimization.effective_level(instance.optimize_jvm);
    let jvm_plan = build_jvm_plan(
        instance,
        jvm_major,
        hw.logical_cores,
        hw.memory.available_mb,
    );
    let (options_file_exists, options_changes) = compute_options_diff(
        paths,
        &instance.id,
        &instance.version_id,
        effective_level,
    );
    let (mod_count, has_optifine) = inspect_mods_dir(paths, &instance.id);
    let gpu_status = resolved_java_exe
        .map(gpu_pref_status)
        .unwrap_or_else(|| if cfg!(windows) { "system_default".into() } else { "unsupported".into() });
    let has_options_backup = options_backup_path(paths, &instance.id).is_file();
    let has_gpu_backup = has_gpu_backup_for(paths, resolved_java_exe);
    let meta = read_meta(paths, &instance.id);
    let findings = build_audit(
        instance,
        &hw,
        jvm_major,
        mod_count,
        has_optifine,
        &gpu_status,
        &options_changes,
    );

    InstanceOptimizationReport {
        instance_id: instance.id.clone(),
        effective_level,
        config: instance.optimization.clone(),
        hardware: hw,
        mod_count,
        has_optifine,
        jvm_plan,
        options_file_exists,
        has_options_backup,
        options_changes,
        java_exe: resolved_java_exe.map(|p| p.to_string_lossy().to_string()),
        gpu_pref_status: gpu_status,
        has_gpu_backup,
        findings,
        last_launch: meta.last_launch,
    }
}

pub fn apply_instance_optimization(
    paths: &Paths,
    instance: &mut Instance,
    new_cfg: OptimizationConfig,
    resolved_java_exe: Option<&Path>,
    resolved_jvm_major: Option<u32>,
) -> AppResult<ApplyOptimizationResult> {
    let level = new_cfg.effective_level(instance.optimize_jvm);
    instance.optimization = new_cfg.clone();
    instance.optimization.level = Some(level);
    instance.optimize_jvm = level != OptimizationLevel::Off;

    let mut options_changed = 0usize;
    let mut options_backed_up = false;
    if instance.optimization.tune_options && matches!(level, OptimizationLevel::Balanced | OptimizationLevel::Max) {
        let (cnt, bak) = apply_options_tuning(paths, instance, level)?;
        options_changed = cnt;
        options_backed_up = bak;
        if cnt > 0 {
            instance.optimization.applied_options_at = Some(Utc::now().to_rfc3339());
            instance.optimization.applied_options_level = Some(level);
        }
    }

    let mut gpu_pref_applied = false;
    if instance.optimization.force_discrete_gpu && level != OptimizationLevel::Off {
        if let Some(exe) = resolved_java_exe {
            gpu_pref_applied = ensure_discrete_gpu_pref(paths, exe).unwrap_or(false);
        }
    }

    let report = build_report(paths, instance, resolved_java_exe, resolved_jvm_major);
    let gpu_pref_status = report.gpu_pref_status.clone();
    Ok(ApplyOptimizationResult {
        options_changed,
        options_backed_up,
        gpu_pref_applied,
        gpu_pref_status,
        report,
    })
}

pub fn rollback_instance_optimization(
    paths: &Paths,
    instance: &mut Instance,
    resolved_java_exe: Option<&Path>,
    resolved_jvm_major: Option<u32>,
) -> AppResult<RollbackOptimizationResult> {
    let options_restored = restore_options_backup(paths, &instance.id)?;
    let gpu_restored = match resolved_java_exe {
        Some(exe) => restore_gpu_pref(paths, exe)?,
        None => false,
    };
    if options_restored {
        instance.optimization.applied_options_at = None;
        instance.optimization.applied_options_level = None;
    }
    let report = build_report(paths, instance, resolved_java_exe, resolved_jvm_major);
    Ok(RollbackOptimizationResult {
        options_restored,
        gpu_restored,
        report,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn sample_instance(ver: &str, mem: u32, level: OptimizationLevel) -> Instance {
        Instance {
            id: format!("opt-test-{}", Uuid::new_v4()),
            name: "Test".into(),
            avatar: "default".into(),
            version_id: ver.into(),
            loader: "fabric".into(),
            loader_version: Some("0.16.9".into()),
            resolved_version_id: None,
            memory_mb: mem,
            created_at: "2027-01-01T00:00:00Z".into(),
            last_played: None,
            playtime_secs: 0,
            launch_count: 0,
            skin_id: None,
            optimize_jvm: level != OptimizationLevel::Off,
            optimization: OptimizationConfig {
                level: Some(level),
                ..OptimizationConfig::default()
            },
            custom_jvm_args: Vec::new(),
            resolution: None,
            notes: String::new(),
        }
    }

    #[test]
    fn zgc_flag_adapts_cleanly_across_java_versions() {
        let inst = sample_instance("1.21.4", 6144, OptimizationLevel::Max);
        let j21 = build_jvm_plan(&inst, 21, 8, 12000);
        assert_eq!(j21.resolved_gc, "zgc");
        assert!(j21.flags.contains(&"-XX:+UseZGC".to_string()));
        assert!(j21.flags.contains(&"-XX:+ZGenerational".to_string()));

        let j24 = build_jvm_plan(&inst, 24, 8, 12000);
        assert_eq!(j24.resolved_gc, "zgc");
        assert!(j24.flags.contains(&"-XX:+UseZGC".to_string()));
        assert!(!j24.flags.contains(&"-XX:+ZGenerational".to_string()));

        let j17 = build_jvm_plan(&inst, 17, 8, 12000);
        assert_eq!(j17.resolved_gc, "g1gc");
        assert!(j17.flags.contains(&"-XX:+UseG1GC".to_string()));
        assert!(j17.flags.contains(&"-XX:G1HeapRegionSize=8M".to_string()));
    }

    #[test]
    fn custom_gc_arg_prevents_conflicting_flags() {
        let mut inst = sample_instance("1.20.1", 4096, OptimizationLevel::Max);
        inst.custom_jvm_args = vec!["-XX:+UseShenandoahGC".into()];
        let plan = build_jvm_plan(&inst, 21, 8, 12000);
        assert!(plan.skipped_due_to_custom);
        assert_eq!(plan.resolved_gc, "custom");
        assert!(!plan.flags.iter().any(|f| f.starts_with("-XX:+Use")));
    }

    #[test]
    fn options_patch_preserves_keybinds_audio_and_rolls_back() {
        let base = std::env::temp_dir().join(format!("helios-opt-{}", Uuid::new_v4()));
        let paths = Paths::new(base.clone());
        let mut inst = sample_instance("1.20.1", 4096, OptimizationLevel::Max);
        let dir = paths.instance_dir(&inst.id);
        std::fs::create_dir_all(&dir).unwrap();
        let original = "lang:ru_ru\nsoundCategory_master:0.5\nkey_key.jump:key.keyboard.space\nrenderDistance:20\nsimulationDistance:12\nentityShadows:true\ngraphicsMode:2\nao:true\nbiomeBlendRadius:5\nparticles:0\nrenderClouds:\"true\"\nenableVsync:true\n";
        std::fs::write(dir.join("options.txt"), original).unwrap();

        let cfg = inst.optimization.clone();
        let applied = apply_instance_optimization(&paths, &mut inst, cfg, None, Some(17)).unwrap();
        assert!(applied.options_backed_up);
        assert!(applied.options_changed >= 8);

        let patched = std::fs::read_to_string(dir.join("options.txt")).unwrap();
        assert!(patched.contains("lang:ru_ru"));
        assert!(patched.contains("soundCategory_master:0.5"));
        assert!(patched.contains("key_key.jump:key.keyboard.space"));
        assert!(patched.contains("renderDistance:8"));
        assert!(patched.contains("entityShadows:false"));
        assert!(patched.contains("graphicsMode:0"));

        let rb = rollback_instance_optimization(&paths, &mut inst, None, Some(17)).unwrap();
        assert!(rb.options_restored);
        let restored = std::fs::read_to_string(dir.join("options.txt")).unwrap();
        assert_eq!(restored, original);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn hardware_recommendation_matches_pc_tier() {
        assert_eq!(recommend_level(4, 8192, false).0, OptimizationLevel::Max);
        assert_eq!(recommend_level(8, 16384, true).0, OptimizationLevel::Balanced);
        assert_eq!(recommend_level(16, 32768, true).0, OptimizationLevel::Balanced);
    }
}
