#[cfg(feature = "capture")]
mod audio_level;
mod catalog;
mod catalog_feed;
#[cfg(target_os = "macos")]
mod cloud;
mod continuous;
mod core;
mod engine;
mod lan;
mod local_api;
#[cfg(feature = "capture")]
pub mod insertion;
#[cfg(feature = "capture")]
pub mod modifier_shortcut;
mod model;
mod resume;
pub mod segment;
#[cfg(feature = "capture")]
pub mod segment_capture;
mod pairing;
mod private_file;
pub mod receiver;
mod service;
pub mod sharing;
pub use continuous::{join as join_transcripts, DICTATION_SECONDS};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use engine::{Engine, Slot};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    thread,
    time::Duration,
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
    downloads: std::collections::BTreeMap<String, Status>,
    /// The running local API, kept apart from model progress so download
    /// snapshots replacing `status` can never hide a live listener.
    service_url: Option<String>,
}
impl Inner {
    fn snapshot(&self) -> Status {
        Status { service_url: self.service_url.clone(), ..self.status.clone() }
    }
}
#[derive(Clone)]
pub struct Dictation {
    #[cfg(target_os = "macos")]
    cloud: Arc<cloud::HistorySync>,
    catalog: Arc<std::sync::RwLock<Vec<catalog::Entry>>>,
    directory: PathBuf,
    note_active: Arc<std::sync::atomic::AtomicBool>,
    inner: Arc<Mutex<Inner>>,
    sharing: Arc<Mutex<sharing::Sharing>>,
    engine: Arc<Mutex<Slot<Engine>>>,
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
        let eligible = cfg!(any(target_arch = "aarch64", target_arch = "x86_64"))
            && catalog::fits_memory(catalog::total_memory_bytes(), manifest.minimum_memory_bytes);
        let this = Self {
            core: Arc::new(Mutex::new(core)),
            #[cfg(target_os = "macos")]
            cloud: Arc::new(cloud::HistorySync::start(&directory)),
            catalog: catalogue,
            directory,
            note_active: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            engine: Arc::new(Mutex::new(Slot::default())),
            sharing: Arc::default(),
            inner: Arc::new(Mutex::new(Inner {
                status: Status {
                    phase: if eligible { "missing" } else { "unsupported" }.into(),
                    total_bytes: manifest.total_bytes,
                    downloaded_bytes: 0,
                    enabled: false,
                    error: None,
                    service_url: None,
                },
                downloads: std::collections::BTreeMap::new(),
                service_url: None,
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
    /// The model selection survives eviction. An active decoder owns the slot
    /// until it has finished, and a recording note keeps it across segments.
    pub fn unload_if_idle(&self, max_idle: Duration) {
        if let Ok(mut slot) = self.engine.try_lock() {
            if !self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
                slot.evict_if_idle(max_idle);
            }
        }
    }
    fn decode_pcm(&self, slot: &mut Slot<Engine>, pcm: &[u8]) -> Result<String, String> {
        let engine = slot.acquire(engine::load).inspect_err(|reason| self.fail(reason))?;
        engine::transcribe(engine, pcm)
    }
    pub fn transcribe_note(&self, pcm: &[u8], id: u64) -> Result<String, String> {
        // Wait out a request that took the slot just before the note started.
        let mut engine = self.engine.lock().map_err(|_| "runtime")?;
        if !self.status().enabled {
            return Err("not_ready".into());
        }
        let text = self.decode_pcm(&mut engine, pcm)?;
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
        self.inner.lock().unwrap().snapshot()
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
        self.model_download(&self.selected()?.id, true)?;
        Ok(self.status())
    }
    pub fn set_enabled(&self, enabled: bool) -> Result<Status, String> {
        let mut inner = self.inner.lock().unwrap();
        if inner.status.phase != "ready" {
            return Err("not_ready".into());
        }
        // The local API keeps listening and answers "not_ready" while off.
        self.with_core(|core| core.enable(enabled))?;
        inner.status.enabled = enabled;
        let status = inner.snapshot();
        drop(inner);
        if !enabled {
            self.unload_if_idle(Duration::ZERO);
        }
        Ok(status)
    }
    pub fn begin_transcription(&self, count: usize) -> Result<u64, String> {
        self.with_core(|core| core.begin(count))
    }
    pub fn cancel_transcription(&self, session: u64) -> Result<(), String> {
        self.with_core(|core| core.cancel(session))
    }
    pub fn transcribe(&self, audio: &str) -> Result<String, String> {
        self.transcribe_session(audio, None, None)
    }
    /// `prefix` is the text of a continuous dictation's earlier segments; with
    /// it, an empty tail completes the admitted session with that text alone.
    pub fn transcribe_session(
        &self,
        audio: &str,
        admitted: Option<u64>,
        prefix: Option<&str>,
    ) -> Result<String, String> {
        // A recording note owns the engine; check before touching the slot so a
        // brief failed attempt can never make the note's next segment "busy".
        if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("note_active".into());
        }
        // No inference queue: both the composer and local API compete for one
        // bounded recognition slot instead of multiplying model memory.
        let engine = self.engine.try_lock().map_err(|_| "busy")?;
        self.recognize(engine, decode(audio), admitted, prefix)
    }
    fn recognize(
        &self,
        mut engine: std::sync::MutexGuard<'_, Slot<Engine>>,
        pcm: Result<Vec<u8>, String>,
        admitted: Option<u64>,
        prefix: Option<&str>,
    ) -> Result<String, String> {
        let checked = pcm.and_then(|pcm| {
            if !self.inner.lock().unwrap().status.enabled || !engine.selected() {
                return Err("not_ready".to_owned());
            }
            if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
                return Err("note_active".into());
            }
            if !pcm.len().is_multiple_of(2) || (pcm.is_empty() && prefix.is_none()) {
                return Err("audio".into());
            }
            Ok(pcm)
        });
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
        let session = match admitted { Some(session) => session, None => self.begin_transcription(pcm.len() / 2)? };
        let tail = if pcm.is_empty() { Ok(String::new()) } else { self.decode_pcm(&mut engine, &pcm) };
        let outcome = tail.and_then(|text| {
            let whole = continuous::join([prefix.unwrap_or_default(), text.as_str()]);
            self.with_core(|core| core.complete(session, &whole))
        });
        if outcome.is_err() {
            let _ = self.with_core(|core| core.cancel(session));
        }
        outcome
    }
}
/// One request carries at most the engine's 55 seconds of 16 kHz PCM.
fn decode(audio: &str) -> Result<Vec<u8>, String> {
    if audio.len() > 2_346_668 {
        return Err("audio".into());
    }
    STANDARD.decode(audio).map_err(|_| "audio".into())
}
#[cfg(test)]
mod status_tests {
    use super::{Inner, Status};
    fn row(phase: &str) -> Status {
        Status {
            phase: phase.into(),
            downloaded_bytes: 0,
            total_bytes: 1,
            enabled: false,
            error: None,
            service_url: None,
        }
    }
    #[test]
    fn download_progress_keeps_the_running_api_address() {
        let mut inner = Inner {
            status: row("ready"),
            downloads: Default::default(),
            service_url: Some("http://127.0.0.1:17861".into()),
        };
        inner.status = row("downloading");
        assert_eq!(
            inner.snapshot().service_url.as_deref(),
            Some("http://127.0.0.1:17861")
        );
    }
}
