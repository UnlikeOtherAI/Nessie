#[cfg(feature = "capture")]
mod audio_level;
#[cfg(feature = "capture")]
pub mod capture;
mod catalog;
mod catalog_feed;
#[cfg(target_os = "macos")]
mod cloud;
mod core;
mod engine;
#[cfg(feature = "capture")]
pub mod insertion;
mod model;
#[cfg(feature = "capture")]
pub mod note_capture;
mod resume;
mod service;

use base64::{engine::general_purpose::STANDARD, Engine};
use engine::Engine as SpeechEngine;
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    thread,
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub enabled: bool,
    pub error: Option<String>,
    pub service_url: Option<String>,
}
struct Inner {
    status: Status,
    service: Option<service::Service>,
    downloads: std::collections::BTreeMap<String, Status>,
}
#[derive(Clone)]
pub struct Dictation {
    #[cfg(target_os = "macos")]
    cloud: Arc<cloud::HistorySync>,
    catalog: Arc<std::sync::RwLock<Vec<catalog::Entry>>>,
    directory: PathBuf,
    note_active: Arc<std::sync::atomic::AtomicBool>,
    inner: Arc<Mutex<Inner>>,
    engine: Arc<Mutex<Option<SpeechEngine>>>,
    core: Arc<Mutex<Result<core::Core, String>>>,
}
impl Dictation {
    pub fn new(directory: PathBuf) -> Self {
        let core = core::Core::open(&directory);
        let selected = core
            .as_ref()
            .ok()
            .and_then(|c| c.settings().ok())
            .and_then(|s| s["activeModel"].as_str().map(str::to_owned))
            .unwrap_or(catalog::DEFAULT.into());
        let pins = core
            .as_ref()
            .ok()
            .and_then(|c| c.library("modelPins", &serde_json::json!({})).ok())
            .and_then(|value| serde_json::from_value::<Vec<catalog::Entry>>(value).ok())
            .unwrap_or_default();
        let catalogue = catalog_feed::start(&directory, pins);
        let manifest = catalog::resolve(&catalogue, &selected);
        let reselected = manifest.id != selected;
        let selected = manifest.id.clone();
        let mut system = sysinfo::System::new();
        system.refresh_memory();
        let eligible = cfg!(any(target_arch = "aarch64", target_arch = "x86_64"))
            && catalog::fits_memory(system.total_memory(), manifest.minimum_memory_bytes);
        let this = Self {
            core: Arc::new(Mutex::new(core)),
            #[cfg(target_os = "macos")]
            cloud: Arc::new(cloud::HistorySync::start(&directory)),
            catalog: catalogue,
            directory,
            note_active: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            engine: Arc::new(Mutex::new(None)),
            inner: Arc::new(Mutex::new(Inner {
                status: Status {
                    phase: if eligible { "missing" } else { "unsupported" }.into(),
                    total_bytes: manifest.total_bytes,
                    downloaded_bytes: 0,
                    enabled: false,
                    error: None,
                    service_url: None,
                },
                service: None,
                downloads: std::collections::BTreeMap::new(),
            })),
        };
        // Revalidate selected GGUF bytes before enabling inference. Legacy ONNX
        // files remain untouched; history stays in the same database.
        if reselected {
            let _ = this.library("modelSelect", &serde_json::json!({ "id": selected }));
        }
        if eligible
            && this.model_directory(&manifest).join("installed").exists()
        {
            this.inner.lock().unwrap().status.phase = "checking".into();
            let copy = this.clone();
            thread::spawn(move || {
                if let Err(reason) = copy.model_use(&selected) {
                    copy.fail(&reason);
                }
            });
        }
        if eligible {
            this.resume_requested();
        }
        this
    }
    fn with_core<T>(
        &self,
        operation: impl FnOnce(&core::Core) -> Result<T, String>,
    ) -> Result<T, String> {
        let core = self.core.lock().map_err(|_| "runtime")?;
        operation(core.as_ref().map_err(Clone::clone)?)
    }
    pub fn settings(&self) -> Result<serde_json::Value, String> {
        let value = self.with_core(|core| core.settings())?;
        #[cfg(target_os = "macos")]
        let value = {
            let mut value = value;
            value["historySync"] = serde_json::json!(self.cloud.status());
            value
        };
        Ok(value)
    }
    pub fn library(
        &self,
        action: &str,
        payload: &serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        self.with_core(|core| core.library(action, payload))
    }
    pub fn reserve_note(&self) -> Result<(), String> {
        let _engine = self.engine.try_lock().map_err(|_| "busy")?;
        if !self.status().enabled {
            return Err("not_ready".into());
        }
        self.note_active
            .compare_exchange(
                false,
                true,
                std::sync::atomic::Ordering::SeqCst,
                std::sync::atomic::Ordering::SeqCst,
            )
            .map_err(|_| "note_active")?;
        Ok(())
    }
    pub fn release_note(&self) {
        self.note_active
            .store(false, std::sync::atomic::Ordering::SeqCst);
    }
    pub fn transcribe_note(&self, pcm: &[u8], id: u64) -> Result<String, String> {
        // Wait out a request that took the slot just before the note started.
        let mut engine = self.engine.lock().map_err(|_| "runtime")?;
        if !self.status().enabled {
            return Err("not_ready".into());
        }
        let text = engine::transcribe(engine.as_mut().ok_or("not_ready")?, pcm)?;
        let value = self.library(
            "noteAppend",
            &serde_json::json!({
                "id": id, "text": text, "seconds": pcm.len() / 32000,
            }),
        )?;
        Ok(value["text"].as_str().unwrap_or_default().to_owned())
    }
    pub fn history(&self) -> Result<serde_json::Value, String> {
        self.with_core(|core| core.history())
    }
    pub fn clear_history(&self) -> Result<(), String> {
        self.with_core(|core| core.clear())
    }
    pub fn retain_history(&self, value: bool) -> Result<(), String> {
        self.with_core(|core| core.retain(value))
    }
    pub fn set_shortcut(&self, value: &str) -> Result<(), String> {
        self.with_core(|core| core.shortcut(value))
    }
    pub fn status(&self) -> Status {
        self.inner.lock().unwrap().status.clone()
    }
    fn fail(&self, reason: &str) {
        let mut inner = self.inner.lock().unwrap();
        inner.status.phase = "error".into();
        inner.status.error = Some(reason.into());
        inner.status.enabled = false;
    }
    pub fn download(&self) -> Result<Status, String> {
        let status = self.status();
        if matches!(status.phase.as_str(), "ready" | "downloading" | "checking") {
            return Ok(status);
        }
        self.model_download(&self.selected()?.id, true)
    }
    pub fn set_enabled(&self, enabled: bool) -> Result<Status, String> {
        let mut inner = self.inner.lock().unwrap();
        if inner.status.phase != "ready" {
            return Err("not_ready".into());
        }
        self.with_core(|core| core.enable(enabled))?;
        if !enabled {
            inner.service = None;
            inner.status.service_url = None;
        }
        inner.status.enabled = enabled;
        Ok(inner.status.clone())
    }
    pub fn begin_transcription(&self, count: usize) -> Result<u64, String> {
        self.with_core(|core| core.begin(count))
    }
    pub fn cancel_transcription(&self, session: u64) -> Result<(), String> {
        self.with_core(|core| core.cancel(session))
    }
    pub fn transcribe(&self, audio: &str) -> Result<String, String> {
        self.transcribe_session(audio, None)
    }
    pub fn transcribe_session(&self, audio: &str, admitted: Option<u64>) -> Result<String, String> {
        // A recording note owns the engine; check before touching the slot so a
        // brief failed attempt can never make the note's next segment "busy".
        if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("note_active".into());
        }
        // No inference queue: both the composer and local API compete for one
        // bounded recognition slot instead of multiplying model memory.
        let engine = self.engine.try_lock().map_err(|_| "busy")?;
        self.recognize(engine, audio, admitted)
    }
    /// The person has already stopped speaking: wait for the one recognition
    /// slot instead of discarding their audio because another caller holds it.
    pub fn transcribe_queued(&self, audio: &str) -> Result<String, String> {
        if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("note_active".into());
        }
        let engine = self.engine.lock().map_err(|_| "runtime")?;
        let pcm_samples = STANDARD.decode(audio).map_err(|_| "audio")?.len() / 2;
        // Another caller may hold an admitted core session it can no longer use;
        // it releases that session when its own attempt fails.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        let session = loop {
            match self.begin_transcription(pcm_samples) {
                Err(reason) if reason == "busy" && std::time::Instant::now() < deadline => {
                    thread::sleep(std::time::Duration::from_millis(100))
                }
                outcome => break outcome?,
            }
        };
        self.recognize(engine, audio, Some(session))
    }
    fn recognize(
        &self,
        mut engine: std::sync::MutexGuard<'_, Option<SpeechEngine>>,
        audio: &str,
        admitted: Option<u64>,
    ) -> Result<String, String> {
        let checked = (|| {
            if audio.len() > 2_346_668 {
                return Err("audio".to_owned());
            }
            if !self.inner.lock().unwrap().status.enabled {
                return Err("not_ready".into());
            }
            if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
                return Err("note_active".into());
            }
            let pcm = STANDARD.decode(audio).map_err(|_| "audio")?;
            if pcm.is_empty() || pcm.len() % 2 != 0 || engine.is_none() {
                return Err(if engine.is_none() { "not_ready" } else { "audio" }.into());
            }
            Ok(pcm)
        })();
        // An admitted core session left open would make every later admission "busy".
        let pcm = match checked {
            Ok(pcm) => pcm,
            Err(reason) => {
                if let Some(session) = admitted {
                    let _ = self.with_core(|core| core.cancel(session));
                }
                return Err(reason);
            }
        };
        let recognizer = engine.as_mut().ok_or("not_ready")?;
        let session = match admitted { Some(session) => session, None => self.begin_transcription(pcm.len() / 2)? };
        let outcome = engine::transcribe(recognizer, &pcm)
            .and_then(|text| self.with_core(|core| core.complete(session, &text)));
        if outcome.is_err() {
            let _ = self.with_core(|core| core.cancel(session));
        }
        outcome
    }
    pub fn set_service(&self, enabled: bool) -> Result<Status, String> {
        let mut inner = self.inner.lock().unwrap();
        if enabled && (!inner.status.enabled || inner.status.phase != "ready") {
            return Err("not_ready".into());
        }
        if enabled && inner.service.is_none() {
            let service = service::start(self.clone())?;
            inner.status.service_url = Some(service.url.clone());
            inner.service = Some(service);
        } else if !enabled {
            inner.service = None;
            inner.status.service_url = None;
        }
        Ok(inner.status.clone())
    }
    /// Deliberate reveal action only; never included in status broadcasts.
    pub fn service_token(&self) -> Result<String, String> {
        self.inner
            .lock()
            .unwrap()
            .service
            .as_ref()
            .map(|s| s.token.clone())
            .ok_or("service_off".into())
    }
}
