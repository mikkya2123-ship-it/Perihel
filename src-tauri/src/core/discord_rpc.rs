use serde::Serialize;
use serde_json::{json, Value};
use std::sync::mpsc::{self, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DiscordRpcStatus {
    pub enabled: bool,
    pub configured: bool,
    pub connected: bool,
    /// "disabled" | "missing_client_id" | "discord_not_running" | "connected"
    pub state: String,
    pub detail: String,
}

#[derive(Clone, Debug)]
pub struct PresenceActivity {
    pub details: String,
    pub state_text: String,
    pub start_epoch: i64,
}

enum RpcCmd {
    Configure {
        enabled: bool,
        client_id: String,
    },
    SetActivity(Option<PresenceActivity>),
    Clear,
}

struct RpcShared {
    enabled: bool,
    configured: bool,
    connected: bool,
    state: String,
    detail: String,
}

impl Default for RpcShared {
    fn default() -> Self {
        Self {
            enabled: false,
            configured: false,
            connected: false,
            state: "disabled".into(),
            detail: String::new(),
        }
    }
}

struct RpcHandle {
    tx: Sender<RpcCmd>,
    shared: std::sync::Arc<Mutex<RpcShared>>,
}

static HANDLE: OnceLock<RpcHandle> = OnceLock::new();

#[cfg(windows)]
mod ipc {
    use super::*;
    use std::fs::{File, OpenOptions};
    use std::io::{Read, Write};

    pub struct DiscordPipe {
        file: File,
    }

    impl DiscordPipe {
        pub fn connect() -> Option<Self> {
            for idx in 0..10 {
                let path = format!(r"\\.\pipe\discord-ipc-{idx}");
                if let Ok(file) = OpenOptions::new().read(true).write(true).open(&path) {
                    return Some(Self { file });
                }
            }
            None
        }

        pub fn send(&mut self, opcode: u32, payload: &Value) -> std::io::Result<()> {
            let body = serde_json::to_vec(payload)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
            let mut frame = Vec::with_capacity(8 + body.len());
            frame.extend_from_slice(&opcode.to_le_bytes());
            frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
            frame.extend_from_slice(&body);
            self.file.write_all(&frame)?;
            self.file.flush()?;
            Ok(())
        }

        pub fn read_reply(&mut self) -> std::io::Result<(u32, Value)> {
            let mut hdr = [0u8; 8];
            self.file.read_exact(&mut hdr)?;
            let op = u32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
            let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
            if len > 256 * 1024 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Discord IPC frame too large",
                ));
            }
            let mut buf = vec![0u8; len];
            self.file.read_exact(&mut buf)?;
            let val = serde_json::from_slice(&buf).unwrap_or(Value::Null);
            Ok((op, val))
        }

        pub fn handshake(&mut self, client_id: &str) -> std::io::Result<()> {
            self.send(0, &json!({ "v": 1, "client_id": client_id }))?;
            let (op, val) = self.read_reply()?;
            if op == 2 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::ConnectionAborted,
                    format!("Discord closed IPC: {val}"),
                ));
            }
            Ok(())
        }

        pub fn set_activity(&mut self, activity: Option<&PresenceActivity>) -> std::io::Result<()> {
            let act_val = match activity {
                Some(a) => json!({
                    "details": a.details,
                    "state": a.state_text,
                    "timestamps": { "start": a.start_epoch },
                    "assets": {
                        "large_text": "Perihel Launcher"
                    }
                }),
                None => Value::Null,
            };
            let payload = json!({
                "cmd": "SET_ACTIVITY",
                "args": {
                    "pid": std::process::id(),
                    "activity": act_val,
                },
                "nonce": uuid::Uuid::new_v4().to_string(),
            });
            self.send(1, &payload)
        }

        pub fn close(&mut self) {
            let _ = self.send(2, &json!({}));
        }
    }
}

fn valid_discord_client_id(raw: &str) -> bool {
    let s = raw.trim();
    (15..=24).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

fn update_shared(shared: &std::sync::Arc<Mutex<RpcShared>>, enabled: bool, configured: bool, connected: bool, state: &str, detail: &str) {
    if let Ok(mut g) = shared.lock() {
        g.enabled = enabled;
        g.configured = configured;
        g.connected = connected;
        g.state = state.to_string();
        g.detail = detail.to_string();
    }
}

fn ensure_worker() -> &'static RpcHandle {
    HANDLE.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<RpcCmd>();
        let shared = std::sync::Arc::new(Mutex::new(RpcShared::default()));
        let shared_w = shared.clone();

        std::thread::Builder::new()
            .name("helios-discord-rpc".into())
            .spawn(move || {
                let mut enabled = false;
                let mut client_id = String::new();
                let mut current_activity: Option<PresenceActivity> = None;
                let mut last_attempt = Instant::now() - Duration::from_secs(60);
                #[cfg(windows)]
                let mut pipe: Option<ipc::DiscordPipe> = None;

                loop {
                    match rx.recv_timeout(Duration::from_secs(4)) {
                        Ok(RpcCmd::Configure { enabled: en, client_id: cid }) => {
                            let changed_id = cid.trim() != client_id;
                            enabled = en;
                            client_id = cid.trim().to_string();
                            #[cfg(windows)]
                            if !enabled || changed_id || !valid_discord_client_id(&client_id) {
                                if let Some(mut p) = pipe.take() {
                                    let _ = p.set_activity(None);
                                    p.close();
                                }
                            }
                            if !enabled {
                                update_shared(&shared_w, false, valid_discord_client_id(&client_id), false, "disabled", "");
                                continue;
                            }
                            if !valid_discord_client_id(&client_id) {
                                update_shared(&shared_w, true, false, false, "missing_client_id", "");
                                continue;
                            }
                            last_attempt = Instant::now() - Duration::from_secs(60);
                        }
                        Ok(RpcCmd::SetActivity(act)) => {
                            current_activity = act;
                            #[cfg(windows)]
                            if let Some(p) = pipe.as_mut() {
                                if p.set_activity(current_activity.as_ref()).is_err() {
                                    pipe = None;
                                    update_shared(&shared_w, enabled, valid_discord_client_id(&client_id), false, "discord_not_running", "");
                                } else if let Some(a) = &current_activity {
                                    update_shared(&shared_w, enabled, true, true, "connected", &a.details);
                                }
                            }
                        }
                        Ok(RpcCmd::Clear) => {
                            current_activity = None;
                            #[cfg(windows)]
                            if let Some(p) = pipe.as_mut() {
                                let _ = p.set_activity(None);
                            }
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }

                    if !enabled {
                        continue;
                    }
                    if !valid_discord_client_id(&client_id) {
                        update_shared(&shared_w, true, false, false, "missing_client_id", "");
                        continue;
                    }

                    #[cfg(windows)]
                    {
                        if pipe.is_none() && last_attempt.elapsed() >= Duration::from_secs(8) {
                            last_attempt = Instant::now();
                            match ipc::DiscordPipe::connect() {
                                Some(mut p) => match p.handshake(&client_id) {
                                    Ok(()) => {
                                        let _ = p.set_activity(current_activity.as_ref());
                                        let det = current_activity.as_ref().map(|a| a.details.as_str()).unwrap_or("");
                                        update_shared(&shared_w, true, true, true, "connected", det);
                                        pipe = Some(p);
                                    }
                                    Err(err) => {
                                        let msg = err.to_string();
                                        let st = if msg.contains("4000") || msg.contains("Invalid Client ID") {
                                            "missing_client_id"
                                        } else {
                                            "discord_not_running"
                                        };
                                        update_shared(&shared_w, true, st != "missing_client_id", false, st, "");
                                    }
                                },
                                None => {
                                    update_shared(&shared_w, true, true, false, "discord_not_running", "");
                                }
                            }
                        }
                    }
                    #[cfg(not(windows))]
                    {
                        let _ = &last_attempt;
                        update_shared(&shared_w, true, true, false, "discord_not_running", "");
                    }
                }
            })
            .expect("discord rpc thread");

        RpcHandle { tx, shared }
    })
}

pub fn configure(enabled: bool, client_id: &str) {
    let h = ensure_worker();
    let _ = h.tx.send(RpcCmd::Configure {
        enabled,
        client_id: client_id.trim().to_string(),
    });
}

pub fn set_in_launcher() {
    let h = ensure_worker();
    let _ = h.tx.send(RpcCmd::SetActivity(Some(PresenceActivity {
        details: "В лаунчере Perihel".into(),
        state_text: "Выбирает сборку".into(),
        start_epoch: chrono::Utc::now().timestamp(),
    })));
}

pub fn set_playing(instance_name: &str, version_id: &str, loader: &str, started_at: i64) {
    let h = ensure_worker();
    let clean_loader = match loader.trim().to_ascii_lowercase().as_str() {
        "fabric" => "Fabric",
        "forge" => "Forge",
        "neoforge" => "NeoForge",
        "quilt" => "Quilt",
        _ => "Vanilla",
    };
    let name: String = instance_name.trim().chars().take(64).collect();
    let _ = h.tx.send(RpcCmd::SetActivity(Some(PresenceActivity {
        details: format!("Играет в Perihel · {name}"),
        state_text: format!("Minecraft {version_id} · {clean_loader}"),
        start_epoch: started_at,
    })));
}

pub fn clear() {
    let h = ensure_worker();
    let _ = h.tx.send(RpcCmd::Clear);
}

pub fn status() -> DiscordRpcStatus {
    let h = ensure_worker();
    let g = h.shared.lock().ok();
    match g {
        Some(s) => DiscordRpcStatus {
            enabled: s.enabled,
            configured: s.configured,
            connected: s.connected,
            state: s.state.clone(),
            detail: s.detail.clone(),
        },
        None => DiscordRpcStatus {
            enabled: false,
            configured: false,
            connected: false,
            state: "disabled".into(),
            detail: String::new(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_discord_snowflake_ids() {
        assert!(valid_discord_client_id("123456789012345678"));
        assert!(!valid_discord_client_id(""));
        assert!(!valid_discord_client_id("abc123456789012345"));
        assert!(!valid_discord_client_id("12345"));
    }
}
