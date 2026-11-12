use super::super::authority::AuthorityFence;
use super::super::{emit_request, nonce, KelpieState};
use super::job::Job;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::os::windows::{io::AsRawHandle, process::CommandExt};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::time::Duration;
use tauri::{AppHandle, Manager};

pub struct Helper {
    pub nonce: String,
    pub subject: String,
    pub generation: u64,
    local_browser: bool,
    fence: Mutex<AuthorityFence>,
    input: Mutex<ChildStdin>,
    process: Mutex<Child>,
    pending: Mutex<HashMap<String, mpsc::Sender<i32>>>,
    stopped: AtomicBool,
    job: Job,
}
impl Helper {
    pub fn spawn(
        app: AppHandle,
        executable: &Path,
        nonce: String,
        subject: String,
        fence: String,
        generation: u64,
        local_browser: bool,
    ) -> Result<Arc<Self>, String> {
        let mut command = Command::new(executable);
        command
            .current_dir(
                executable
                    .parent()
                    .ok_or("Native browser directory unavailable")?,
            )
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(0x08000000);
        for name in [
            "SystemRoot",
            "WINDIR",
            "LOCALAPPDATA",
            "USERPROFILE",
            "APPDATA",
            "TEMP",
            "TMP",
            "PATH",
        ] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        let mut process = command
            .spawn()
            .map_err(|_| "Native browser process unavailable")?;
        let job = match Job::new(process.as_raw_handle()) {
            Ok(job) => job,
            Err(error) => {
                let _ = process.kill();
                let _ = process.wait();
                return Err(error);
            }
        };
        let input = process
            .stdin
            .take()
            .ok_or("Native browser input unavailable")?;
        let output = process
            .stdout
            .take()
            .ok_or("Native browser output unavailable")?;
        let helper = Arc::new(Self {
            nonce,
            subject,
            generation,
            local_browser,
            fence: Mutex::new(AuthorityFence::new(fence)),
            input: Mutex::new(input),
            process: Mutex::new(process),
            pending: Mutex::new(HashMap::new()),
            stopped: AtomicBool::new(false),
            job,
        });
        let reader = helper.clone();
        std::thread::spawn(move || reader.read(app, output));
        Ok(helper)
    }

    fn write(&self, value: &serde_json::Value) -> Result<(), String> {
        let text = serde_json::to_vec(value).map_err(|_| "Invalid native browser message")?;
        if text.len() > 24_576 {
            return Err("Native browser message too large".into());
        }
        let mut input = self
            .input
            .lock()
            .map_err(|_| "Native browser input unavailable")?;
        input
            .write_all(&(text.len() as u32).to_le_bytes())
            .and_then(|_| input.write_all(&text))
            .map_err(|_| "Native browser connection unavailable".into())
    }

    pub fn request(self: &Arc<Self>, value: serde_json::Value) -> Result<(), String> {
        if self.stopped.load(Ordering::SeqCst) {
            return Err("Native browser is closed".into());
        }
        let id = value
            .get("requestId")
            .and_then(|value| value.as_str())
            .ok_or("Invalid browser request")?
            .to_owned();
        let authority = value
            .get("authorityGeneration")
            .and_then(|value| value.as_u64())
            .ok_or("Invalid browser authority generation")?;
        let session = if self.local_browser {
            None
        } else {
            value
                .pointer("/grant/session")
                .and_then(|value| value.as_str())
        };
        let (sender, receiver) = mpsc::channel();
        {
            let mut pending = self
                .pending
                .lock()
                .map_err(|_| "Native browser queue unavailable")?;
            if pending.len() >= 8 || pending.contains_key(&id) {
                return Err("Native browser is busy".into());
            }
            if !self
                .fence
                .lock()
                .map_err(|_| "Native browser state unavailable")?
                .advance(authority, session)
            {
                return Err("Native browser authorization changed".into());
            }
            pending.insert(id.clone(), sender);
        }
        if self.write(&value).is_err() {
            self.stop();
            return Err("Native browser connection unavailable".into());
        }
        let status = receiver
            .recv_timeout(Duration::from_secs(20))
            .unwrap_or(504);
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(&id);
        }
        if status == 0 {
            Ok(())
        } else {
            let authority_only = matches!(
                value.get("action").and_then(|value| value.as_str()),
                Some("authorize" | "session" | "deauthorize" | "reject")
            );
            // A superseded command must not close the retained local browser.
            if status != 409 && (!self.local_browser || !authority_only) {
                self.stop();
            }
            Err(format!("Native browser request failed ({status})"))
        }
    }

    fn read(self: Arc<Self>, app: AppHandle, mut output: impl Read) {
        loop {
            let mut prefix = [0; 4];
            if output.read_exact(&mut prefix).is_err() {
                break;
            }
            let length = u32::from_le_bytes(prefix) as usize;
            if length == 0 || length > 2_048 {
                break;
            }
            let mut bytes = vec![0; length];
            if output.read_exact(&mut bytes).is_err() {
                break;
            }
            let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
                break;
            };
            match value.get("event").and_then(|value| value.as_str()) {
                Some("result") => {
                    let id = value.get("requestId").and_then(|value| value.as_str());
                    let status = value.get("status").and_then(|value| value.as_i64());
                    if let (Some(id), Some(status)) = (id, status) {
                        if status != 0 && !(400..=599).contains(&status) {
                            break;
                        }
                        if let Ok(mut pending) = self.pending.lock() {
                            if let Some(sender) = pending.remove(id) {
                                let _ = sender.send(status as i32);
                            }
                        }
                    }
                }
                Some("request") => {
                    let Some(message) = value.get("message") else {
                        break;
                    };
                    let fence = self
                        .fence
                        .lock()
                        .ok()
                        .map(|value| value.session().to_owned());
                    if message.get("nonce").and_then(|value| value.as_str()) != Some(&self.nonce)
                        || message.get("session").and_then(|value| value.as_str())
                            != fence.as_deref()
                        || self.stopped.load(Ordering::SeqCst)
                    {
                        continue;
                    }
                    emit_request(&app, message.clone());
                }
                Some("closed") => break,
                _ => break,
            }
        }
        self.stop();
        let _ = self.wait_for_exit();
        let state = app.state::<KelpieState>();
        if let Ok(mut current) = state.helper.lock() {
            if current
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &self))
            {
                *current = None;
            }
        };
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    // Only blocking workers call this; a new CEF process must not race the old profile lock.
    pub fn wait_for_exit(&self) -> Result<(), String> {
        self.process
            .lock()
            .map_err(|_| "Native browser process unavailable")?
            .wait()
            .map_err(|_| "Native browser could not close")?;
        self.job.stop();
        Ok(())
    }

    pub fn stop(self: &Arc<Self>) {
        if self.stopped.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Ok(mut pending) = self.pending.lock() {
            for (_, sender) in pending.drain() {
                let _ = sender.send(401);
            }
        }
        let deadline = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            deadline.job.stop();
        });
        let closing = self.clone();
        std::thread::spawn(move || {
            let _ = closing.write(
                &serde_json::json!({"type":"nessie:kelpie", "protocolVersion":1,
                "nonce":closing.nonce, "requestId":nonce(), "action":"retire"}),
            );
        });
    }
}
