use crate::core::crash::CrashAnalysis;
use crate::core::models::{Instance, LAUNCHER_VERSION};
use crate::core::server_sync::KickDiagnosis;
use regex::Regex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

/// Default write-only endpoint for anonymized crash/kick reports (Supabase Edge Function for reliable RU/EU reachability).
/// Can also be overridden with `HELIOS_TELEMETRY_URL` env var or `settings.telemetryUrl`.
pub const DEFAULT_TELEMETRY_URL: &str = "https://oitrufyaqysmojkvnmro.supabase.co/functions/v1/report";
const MAX_LOG_TAIL_BYTES: usize = 16_000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryReport {
    pub event_kind: String,
    pub crash_kind: String,
    pub exit_code: Option<i32>,
    pub launcher_version: String,
    pub os: String,
    pub mc_version: Option<String>,
    pub loader: Option<String>,
    pub loader_version: Option<String>,
    pub headline: String,
    pub summary: Option<String>,
    pub missing_mods: Vec<String>,
    pub log_tail: Option<String>,
}

fn sent_cache() -> &'static Mutex<HashSet<String>> {
    static CACHE: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn validate_endpoint(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = reqwest::Url::parse(trimmed).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    let is_local_dev = matches!(host.as_str(), "127.0.0.1" | "localhost");
    if parsed.scheme() == "https" && parsed.username().is_empty() && parsed.password().is_none() {
        return Some(parsed.to_string());
    }
    if cfg!(debug_assertions) && is_local_dev && parsed.scheme() == "http" {
        return Some(parsed.to_string());
    }
    None
}

pub fn effective_endpoint(configured_url: &str) -> Option<String> {
    if let Some(u) = validate_endpoint(configured_url) {
        return Some(u);
    }
    if let Ok(env_url) = std::env::var("HELIOS_TELEMETRY_URL") {
        if let Some(u) = validate_endpoint(&env_url) {
            return Some(u);
        }
    }
    validate_endpoint(DEFAULT_TELEMETRY_URL)
}

fn truncate_tail_utf8(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut start = s.len() - max_bytes;
    while !s.is_char_boundary(start) {
        start += 1;
    }
    s[start..].to_string()
}

/// Scrubs user paths, player names, UUIDs, tokens, API keys, emails, IPs, and Aternos/exaroton hostnames.
pub fn scrub_text(raw: &str, player_name: Option<&str>) -> String {
    static RE_WIN_USER: OnceLock<Regex> = OnceLock::new();
    static RE_WIN_USER_SLASH: OnceLock<Regex> = OnceLock::new();
    static RE_POSIX_HOME: OnceLock<Regex> = OnceLock::new();
    static RE_JWT: OnceLock<Regex> = OnceLock::new();
    static RE_BEARER: OnceLock<Regex> = OnceLock::new();
    static RE_KEYS: OnceLock<Regex> = OnceLock::new();
    static RE_KV_SECRET: OnceLock<Regex> = OnceLock::new();
    static RE_EMAIL: OnceLock<Regex> = OnceLock::new();
    static RE_HOST: OnceLock<Regex> = OnceLock::new();
    static RE_IPV4: OnceLock<Regex> = OnceLock::new();
    static RE_UUID: OnceLock<Regex> = OnceLock::new();
    static RE_SETTING_USER: OnceLock<Regex> = OnceLock::new();
    static RE_GAME_PROFILE: OnceLock<Regex> = OnceLock::new();
    static RE_HELLO_NAME: OnceLock<Regex> = OnceLock::new();

    let mut out = raw.replace('\0', "");
    out = RE_WIN_USER
        .get_or_init(|| Regex::new(r#"(?i)[A-Za-z]:\\Users\\[^\\/:*?"<>|\r\n]+"#).unwrap())
        .replace_all(&out, r"C:\Users\<USER>")
        .into_owned();
    out = RE_WIN_USER_SLASH
        .get_or_init(|| Regex::new(r#"(?i)[A-Za-z]:/Users/[^\\/:*?"<>|\r\n]+"#).unwrap())
        .replace_all(&out, "C:/Users/<USER>")
        .into_owned();
    out = RE_POSIX_HOME
        .get_or_init(|| Regex::new(r#"/(?:home|Users)/[^/\s"']+"#).unwrap())
        .replace_all(&out, "/home/<USER>")
        .into_owned();
    out = RE_JWT
        .get_or_init(|| Regex::new(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b").unwrap())
        .replace_all(&out, "<JWT>")
        .into_owned();
    out = RE_BEARER
        .get_or_init(|| Regex::new(r"(?i)\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}").unwrap())
        .replace_all(&out, "$1 <TOKEN>")
        .into_owned();
    out = RE_KEYS
        .get_or_init(|| Regex::new(r"\b(?:sk|ghp|gho|ghu|ghs|xoxb|xoxp|AKIA|AIza)[A-Za-z0-9_-]{14,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b").unwrap())
        .replace_all(&out, "<SECRET>")
        .into_owned();
    out = RE_KV_SECRET
        .get_or_init(|| Regex::new(r#"(?i)((?:access[_-]?token|refresh[_-]?token|session[_-]?id|password|api[_-]?key|secret)\s*[:=]\s*["']?)[^\s"',;}]{6,}"#).unwrap())
        .replace_all(&out, "$1<REDACTED>")
        .into_owned();
    out = RE_EMAIL
        .get_or_init(|| Regex::new(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b").unwrap())
        .replace_all(&out, "<EMAIL>")
        .into_owned();
    out = RE_HOST
        .get_or_init(|| Regex::new(r"(?i)\b[a-z0-9-]+\.(?:aternos\.me|aternos\.host|exaroton\.me)(?::\d{1,5})?\b").unwrap())
        .replace_all(&out, "<SERVER_HOST>")
        .into_owned();
    out = RE_IPV4
        .get_or_init(|| Regex::new(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b").unwrap())
        .replace_all(&out, "<IP>")
        .into_owned();
    out = RE_UUID
        .get_or_init(|| Regex::new(r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b").unwrap())
        .replace_all(&out, "<UUID>")
        .into_owned();
    out = RE_SETTING_USER
        .get_or_init(|| Regex::new(r"(?i)(Setting user:\s*)[^\s\r\n]+").unwrap())
        .replace_all(&out, "$1<PLAYER>")
        .into_owned();
    out = RE_GAME_PROFILE
        .get_or_init(|| Regex::new(r"(?i)(GameProfile@[^\[]+\[id=[^,]*,name=)[^,\]]+").unwrap())
        .replace_all(&out, "$1<PLAYER>")
        .into_owned();
    out = RE_HELLO_NAME
        .get_or_init(|| Regex::new(r"(Hello\s+)[A-Za-z0-9_]{3,16}(!)").unwrap())
        .replace_all(&out, "$1<PLAYER>$2")
        .into_owned();

    if let Some(name) = player_name.map(str::trim).filter(|n| n.len() >= 3) {
        let lower_name = name.to_ascii_lowercase();
        let lower_out = out.to_ascii_lowercase();
        if lower_out.contains(&lower_name) {
            if let Ok(re_name) = Regex::new(&format!("(?i){}", regex::escape(name))) {
                out = re_name.replace_all(&out, "<PLAYER>").into_owned();
            }
        }
    }

    truncate_tail_utf8(&out, MAX_LOG_TAIL_BYTES)
}

fn current_os_tag() -> String {
    format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH)
}

pub fn build_crash_report(
    inst: &Instance,
    analysis: &CrashAnalysis,
    player_name: Option<&str>,
) -> Option<TelemetryReport> {
    if !analysis.found {
        return None;
    }
    let primary = analysis.issues.first()?;
    let missing_mods: Vec<String> = analysis
        .issues
        .iter()
        .filter(|i| i.fix_kind.as_deref() == Some("install_mod"))
        .filter_map(|i| i.fix_payload.clone())
        .take(20)
        .collect();
    Some(TelemetryReport {
        event_kind: "crash".into(),
        crash_kind: primary.id.clone(),
        exit_code: Some(1),
        launcher_version: LAUNCHER_VERSION.into(),
        os: current_os_tag(),
        mc_version: Some(inst.version_id.clone()),
        loader: Some(inst.loader.clone()),
        loader_version: inst.loader_version.clone(),
        headline: scrub_text(&primary.title, player_name).chars().take(180).collect(),
        summary: Some(scrub_text(&primary.summary, player_name).chars().take(400).collect()),
        missing_mods,
        log_tail: Some(scrub_text(&analysis.excerpt, player_name)),
    })
}

pub fn build_kick_report(
    inst: &Instance,
    diag: &KickDiagnosis,
    player_name: Option<&str>,
) -> Option<TelemetryReport> {
    if !diag.found || matches!(diag.kind.as_str(), "" | "none" | "ok") {
        return None;
    }
    let mut mods: Vec<String> = diag.missing_slugs.iter().cloned().collect();
    for vf in &diag.version_fixes {
        if !mods.contains(&vf.slug) {
            mods.push(vf.slug.clone());
        }
    }
    mods.truncate(20);
    Some(TelemetryReport {
        event_kind: "server_kick".into(),
        crash_kind: diag.kind.clone(),
        exit_code: None,
        launcher_version: LAUNCHER_VERSION.into(),
        os: current_os_tag(),
        mc_version: Some(inst.version_id.clone()),
        loader: Some(inst.loader.clone()),
        loader_version: inst.loader_version.clone(),
        headline: scrub_text(&diag.title, player_name).chars().take(180).collect(),
        summary: Some(scrub_text(&diag.summary, player_name).chars().take(400).collect()),
        missing_mods: mods,
        log_tail: Some(scrub_text(&diag.excerpt, player_name)),
    })
}

pub fn sample_report(inst: Option<&Instance>) -> TelemetryReport {
    TelemetryReport {
        event_kind: "crash".into(),
        crash_kind: "missing_mod".into(),
        exit_code: Some(1),
        launcher_version: LAUNCHER_VERSION.into(),
        os: current_os_tag(),
        mc_version: inst.map(|i| i.version_id.clone()).or_else(|| Some("1.20.1".into())),
        loader: inst.map(|i| i.loader.clone()).or_else(|| Some("forge".into())),
        loader_version: inst.and_then(|i| i.loader_version.clone()),
        headline: "Не хватает мода carry-on".into(),
        summary: Some("пример очищенного отчёта".into()),
        missing_mods: vec!["carry-on".into()],
        log_tail: Some(scrub_text(
            "Setting user: ExamplePlayer\nPath: C:\\Users\\ExampleUser\\AppData\\Roaming\\Perihel\\instances\\12345678-1234-1234-1234-1234567890ab\nServer: example.aternos.me:25565 (192.168.1.10)\nError: Missing mod carryon",
            Some("ExamplePlayer"),
        )),
    }
}

fn report_dedup_key(report: &TelemetryReport) -> String {
    let mut h = Sha256::new();
    h.update(report.event_kind.as_bytes());
    h.update(b"|");
    h.update(report.crash_kind.as_bytes());
    h.update(b"|");
    h.update(report.mc_version.as_deref().unwrap_or("").as_bytes());
    h.update(b"|");
    h.update(report.headline.as_bytes());
    h.update(b"|");
    h.update(report.summary.as_deref().unwrap_or("").as_bytes());
    format!("{:x}", h.finalize())
}

/// Fire-and-forget sender. Silently skips if disabled, unconfigured, or already sent this session.
pub fn spawn_send_if_enabled(enabled: bool, configured_url: &str, report: TelemetryReport) {
    if !enabled {
        return;
    }
    let Some(endpoint) = effective_endpoint(configured_url) else {
        return;
    };
    let key = report_dedup_key(&report);
    {
        let Ok(mut guard) = sent_cache().lock() else {
            return;
        };
        if guard.len() > 256 {
            guard.clear();
        }
        if !guard.insert(key) {
            return;
        }
    }
    tauri::async_runtime::spawn(async move {
        let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
        else {
            return;
        };
        let _ = client.post(&endpoint).json(&report).send().await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrubs_paths_tokens_ips_uuids_hosts_and_player_names() {
        let raw = concat!(
            "Setting user: Misha123\n",
            "Dir: C:\\Users\\Misha\\AppData\\Roaming\\Helios\\instances\\12345678-1234-4234-8234-1234567890ab\n",
            "POSIX: /home/alice/.minecraft\n",
            "Token: sk_1234567890abcdefghijklmnop Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnopqrstuvwx\n",
            "api_key=supersecretvalue123 email=test@example.com\n",
            "Connecting to spookfish.aternos.host:27552 (31.163.133.160:61229)\n",
            "Hello Misha123! Misha123 lost connection"
        );
        let cleaned = scrub_text(raw, Some("Misha123"));
        assert!(!cleaned.contains("Misha"));
        assert!(!cleaned.contains("alice"));
        assert!(!cleaned.contains("sk_123456"));
        assert!(!cleaned.contains("eyJhbGci"));
        assert!(!cleaned.contains("supersecretvalue123"));
        assert!(!cleaned.contains("test@example.com"));
        assert!(!cleaned.contains("spookfish.aternos.host"));
        assert!(!cleaned.contains("31.163.133.160"));
        assert!(!cleaned.contains("12345678-1234-4234-8234-1234567890ab"));
        assert!(cleaned.contains("<USER>"));
        assert!(cleaned.contains("<PLAYER>"));
        assert!(cleaned.contains("<SERVER_HOST>"));
        assert!(cleaned.contains("<IP>"));
        assert!(cleaned.contains("<UUID>"));
    }

    #[test]
    fn validates_https_endpoint_and_truncates_utf8_safely() {
        assert!(validate_endpoint("https://helios-telemetry.vercel.app/api/report").is_some());
        assert!(validate_endpoint("http://evil.example.com/api/report").is_none());
        assert!(validate_endpoint("https://user:pass@example.com/api/report").is_none());
        assert!(validate_endpoint("").is_none());

        let cyr = "Ошибка".repeat(3000);
        let cut = truncate_tail_utf8(&cyr, MAX_LOG_TAIL_BYTES);
        assert!(cut.len() <= MAX_LOG_TAIL_BYTES);
        assert!(std::str::from_utf8(cut.as_bytes()).is_ok());
    }
}
