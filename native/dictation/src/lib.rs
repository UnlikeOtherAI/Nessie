#[cfg(feature = "capture")]
pub mod capture;
mod core;
mod engine;
#[cfg(feature = "capture")]
pub mod insertion;
mod model;
mod service;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use sherpa_onnx::OfflineRecognizer;
use std::{
    fs,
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
}
#[derive(Clone)]
pub struct Dictation {
    directory: PathBuf,
    inner: Arc<Mutex<Inner>>,
    engine: Arc<Mutex<Option<OfflineRecognizer>>>,
    core: Arc<Mutex<Result<core::Core, String>>>,
}
impl Dictation {
    pub fn new(directory: PathBuf) -> Self {
        let manifest = model::manifest();
        let mut system = sysinfo::System::new();
        system.refresh_memory();
        let eligible = cfg!(any(target_arch = "aarch64", target_arch = "x86_64"))
            && system.total_memory() >= manifest.minimum_memory_bytes;
        let core = core::Core::open(&directory);
        let this = Self {
            core: Arc::new(Mutex::new(core)),
            directory,
            engine: Arc::new(Mutex::new(None)),
            inner: Arc::new(Mutex::new(Inner {
                status: Status {
                    phase: if eligible { "missing" } else { "unsupported" }.into(),
                    total_bytes: manifest.files.iter().map(|f| f.bytes).sum(),
                    downloaded_bytes: 0,
                    enabled: false,
                    error: None,
                    service_url: None,
                },
                service: None,
            })),
        };
        // Revalidate cached bytes and load off the UI thread. No network request
        // is made on launch, and an incomplete install never becomes ready.
        if eligible && this.directory.join("installed").exists() {
            this.inner.lock().unwrap().status.phase = "checking".into();
            let copy = this.clone();
            thread::spawn(move || {
                let valid = model::manifest()
                    .files
                    .iter()
                    .all(|f| model::verified(&copy.directory.join(&f.name), f));
                if valid {
                    copy.finish_load();
                } else {
                    copy.fail("integrity");
                }
            });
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
        self.with_core(|core| core.settings())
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
    fn finish_load(&self) {
        match engine::load(&self.directory) {
            Ok(engine) => {
                if fs::write(self.directory.join("installed"), b"1").is_err() {
                    self.fail("storage");
                    return;
                }
                let enabled = match self.with_core(|core| {
                    core.ready()?;
                    core.settings()
                }) {
                    Ok(settings) => settings["enabled"].as_bool().unwrap_or(false),
                    Err(_) => {
                        self.fail("storage");
                        return;
                    }
                };
                *self.engine.lock().unwrap() = Some(engine);
                let mut inner = self.inner.lock().unwrap();
                inner.status.phase = "ready".into();
                inner.status.enabled = enabled;
                inner.status.error = None;
                inner.status.downloaded_bytes = inner.status.total_bytes;
            }
            Err(reason) => self.fail(&reason),
        }
    }
    pub fn download(&self) -> Result<Status, String> {
        {
            let mut inner = self.inner.lock().unwrap();
            if matches!(
                inner.status.phase.as_str(),
                "downloading" | "checking" | "ready"
            ) {
                return Ok(inner.status.clone());
            }
            if inner.status.phase == "unsupported" {
                return Err("unsupported".into());
            }
            fs::create_dir_all(&self.directory).map_err(|_| "storage")?;
            let disks = sysinfo::Disks::new_with_refreshed_list();
            let disk = disks
                .iter()
                .filter(|d| self.directory.starts_with(d.mount_point()))
                .max_by_key(|d| d.mount_point().components().count())
                .ok_or("storage")?;
            if disk.available_space() < model::manifest().required_free_bytes {
                return Err("storage".into());
            }
            inner.status.phase = "downloading".into();
            inner.status.downloaded_bytes = 0;
            inner.status.error = None;
        }
        let copy = self.clone();
        thread::spawn(move || {
            let outcome = model::install(&copy.directory, |bytes| {
                copy.inner.lock().unwrap().status.downloaded_bytes = bytes;
            });
            match outcome {
                Ok(()) => {
                    copy.inner.lock().unwrap().status.phase = "checking".into();
                    copy.finish_load();
                }
                Err(reason) => copy.fail(&reason),
            }
        });
        Ok(self.status())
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
    pub fn transcribe(&self, audio: &str) -> Result<String, String> {
        if audio.len() > 2_346_668 {
            return Err("audio".into());
        }
        // No inference queue: both the composer and local API compete for one
        // bounded recognition slot instead of multiplying model memory.
        let engine = self.engine.try_lock().map_err(|_| "busy")?;
        if !self.inner.lock().unwrap().status.enabled {
            return Err("not_ready".into());
        }
        let pcm = STANDARD.decode(audio).map_err(|_| "audio")?;
        self.with_core(|core| core.transcribe(&pcm, engine.as_ref().ok_or("not_ready")?))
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
