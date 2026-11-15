use crate::{model, Dictation, Status};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::PathBuf};

pub const DEFAULT: &str = "parakeet-unified-en-0.6b-4b50b6dd862b";
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub url: String,
    pub total_bytes: u64,
    pub sha256: String,
    pub languages: Vec<String>,
    pub grades: BTreeMap<String, String>,
    pub seconds_per30s: Option<f64>,
    pub minimum_memory_bytes: u64,
}
/// Catalogue minimums name marketed memory; an "8 GB" machine reports less
/// usable memory than 8 GiB, so allow the usual shortfall.
pub fn fits_memory(reported: u64, minimum: u64) -> bool {
    reported >= minimum / 100 * 85
}
/// The same model republished with new bytes keeps its id before the hash.
fn base(id: &str) -> &str {
    id.rsplit_once('-')
        .filter(|(_, hash)| hash.len() == 12 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        .map_or(id, |(base, _)| base)
}
/// The saved model, its republished file, or the bundled default. A cached feed
/// that no longer lists the exact saved file must never strand setup.
pub(crate) fn resolve(catalog: &std::sync::RwLock<Vec<Entry>>, selected: &str) -> Entry {
    let mut items = catalog.write().unwrap();
    if let Some(found) = items.iter().find(|e| e.id == selected) {
        return found.clone();
    }
    let wanted = base(selected);
    if let Some(found) = items.iter().find(|e| base(&e.id) == wanted) {
        return found.clone();
    }
    let fallback = entry(DEFAULT).expect("bundled default model");
    if let Some(found) = items.iter().find(|e| base(&e.id) == base(DEFAULT)) {
        return found.clone();
    }
    items.push(fallback.clone());
    fallback
}
pub fn entries() -> Vec<Entry> {
    crate::catalog_feed::parse(include_bytes!("../catalog.json")).expect("bundled catalog")
}
pub fn entry(id: &str) -> Result<Entry, String> {
    entries()
        .into_iter()
        .find(|e| e.id == id)
        .ok_or("request".into())
}
impl Dictation {
    fn catalog_entries(&self) -> Vec<Entry> {
        self.catalog.read().unwrap().clone()
    }
    fn catalog_entry(&self, id: &str) -> Result<Entry, String> {
        self.catalog_entries()
            .into_iter()
            .find(|e| e.id == id)
            .ok_or("request".into())
    }
    pub(crate) fn model_directory(&self, item: &Entry) -> PathBuf {
        self.directory.join("models").join(&item.sha256)
    }
    /// A refresh can withdraw or republish the saved model while the app runs;
    /// follow it to the same fallback startup uses and save that choice.
    pub(crate) fn selected(&self) -> Result<Entry, String> {
        let saved = self.settings()?["activeModel"].as_str().ok_or("storage")?.to_owned();
        let item = resolve(&self.catalog, &saved);
        if item.id != saved {
            self.library("modelSelect", &json!({ "id": item.id }))?;
        }
        Ok(item)
    }
    pub fn models(&self) -> Result<Value, String> {
        let settings = self.settings()?;
        let chosen: Vec<&str> = settings["languages"]
            .as_array()
            .ok_or("storage")?
            .iter()
            .filter_map(Value::as_str)
            .collect();
        let mut memory = sysinfo::System::new();
        memory.refresh_memory();
        let items = self.catalog_entries();
        let recommended = items
            .iter()
            .filter(|e| {
                fits_memory(memory.total_memory(), e.minimum_memory_bytes)
                    && !chosen.is_empty()
                    && chosen.iter().all(|code| {
                        e.grades
                            .get(*code)
                            .is_some_and(|g| matches!(g.as_str(), "A+" | "A" | "A-" | "B+" | "B"))
                    })
            })
            .min_by_key(|e| e.total_bytes)
            .map(|e| e.id.clone());
        let inner = self.inner.lock().map_err(|_| "runtime")?;
        Ok(Value::Array(items.iter().map(|e| {
            let progress = inner.downloads.get(&e.id);
            let installed = self.model_directory(e).join("installed").exists();
            let phase = if !fits_memory(memory.total_memory(), e.minimum_memory_bytes) { "unsupported" }
                else { progress.map(|s| s.phase.as_str()).unwrap_or(if installed { "ready" } else { "missing" }) };
            json!({"id":e.id,"languages":e.languages,"grades":e.grades,
                "speed":e.seconds_per30s.map(|n| if n<=2.0 {"fast"} else if n<=5.0 {"medium"} else {"slow"}),
                "totalBytes":e.total_bytes,"downloadedBytes":progress.map(|s|s.downloaded_bytes).unwrap_or(if installed {e.total_bytes}
                    else {model::partial_bytes(&self.model_directory(e), &model::file(e))}),
                "minimumMemoryBytes":e.minimum_memory_bytes,"phase":phase,
                "active":settings["activeModel"].as_str()==Some(&e.id),"recommended":recommended.as_ref()==Some(&e.id)})
        }).collect()))
    }
    pub fn languages(&self, languages: &Value) -> Result<Value, String> {
        let values = languages.as_array().ok_or("request")?;
        if values.is_empty() || values.len() > 20 {
            return Err("request".into());
        }
        let offered = self.catalog_entries();
        for value in values {
            let code = value.as_str().ok_or("request")?;
            if !offered
                .iter()
                .any(|e| e.languages.iter().any(|l| l == code))
            {
                return Err("request".into());
            }
        }
        self.library("languages", &json!({"languages":languages}))?;
        self.settings()
    }
    pub fn model_download(&self, id: &str, activate: bool) -> Result<Status, String> {
        let item = self.catalog_entry(id)?;
        let directory = self.model_directory(&item);
        let mut memory = sysinfo::System::new();
        memory.refresh_memory();
        if !fits_memory(memory.total_memory(), item.minimum_memory_bytes) {
            return Err("unsupported".into());
        }
        self.discard_stale_partials();
        std::fs::create_dir_all(&directory).map_err(|_| "storage")?;
        let resumed = model::partial_bytes(&directory, &model::file(&item));
        let disks = sysinfo::Disks::new_with_refreshed_list();
        let disk = disks
            .iter()
            .filter(|d| directory.starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().components().count())
            .ok_or("storage")?;
        if disk.available_space() < item.total_bytes - resumed + 512 * 1024 * 1024 {
            return Err("storage".into());
        }
        let status = Status {
            phase: "downloading".into(),
            downloaded_bytes: resumed,
            total_bytes: item.total_bytes,
            enabled: false,
            error: None,
            service_url: None,
        };
        {
            let mut inner = self.inner.lock().map_err(|_| "runtime")?;
            if inner
                .downloads
                .values()
                .any(|s| matches!(s.phase.as_str(), "downloading" | "checking"))
            {
                return Err("busy".into());
            }
            inner.downloads.insert(id.to_owned(), status.clone());
            if activate {
                inner.status = status.clone();
            }
        }
        // A relaunch continues what the person started (see `resume_requested`).
        std::fs::write(directory.join(model::REQUESTED), if activate { "activate" } else { "" })
            .map_err(|_| "storage")?;
        let owner = self.clone();
        std::thread::spawn(move || {
            let update = |phase: &str, bytes: u64, error: Option<String>| {
                let mut inner = owner.inner.lock().unwrap();
                if let Some(row) = inner.downloads.get_mut(&item.id) {
                    row.phase = phase.into();
                    row.downloaded_bytes = bytes;
                    row.error = error;
                    let snapshot = row.clone();
                    if activate {
                        inner.status = snapshot;
                    }
                }
            };
            let result = (|| {
                // A dropped connection keeps its bytes; reconnect a few times
                // before asking the person to retry.
                let mut attempt = 0;
                loop {
                    match model::install_entry(&directory, &item, |bytes| {
                        update("downloading", bytes, None)
                    }) {
                        Err(error) if error == "download" && attempt < 3 => {
                            attempt += 1;
                            std::thread::sleep(std::time::Duration::from_secs(5 * attempt));
                        }
                        other => break other?,
                    }
                }
                update("checking", item.total_bytes, None);
                owner.library("modelPin", &json!({"id":item.id,"descriptor":item}))?;
                std::fs::write(directory.join("installed"), b"1").map_err(|_| "storage")?;
                let _ = std::fs::remove_file(directory.join(model::REQUESTED));
                // A valid refresh may withdraw this entry while its requested
                // download is running. Keep its descriptor once it is installed.
                {
                    let mut catalog = owner.catalog.write().map_err(|_| "runtime")?;
                    if !catalog.iter().any(|entry| entry.id == item.id) {
                        catalog.push(item.clone());
                    }
                }
                if activate {
                    owner.model_use(&item.id)?;
                }
                Ok::<(), String>(())
            })();
            if let Err(error) = result {
                let kept = model::partial_bytes(&directory, &model::file(&item));
                update("error", kept, Some(error));
            } else {
                let mut inner = owner.inner.lock().unwrap();
                if let Some(row) = inner.downloads.get_mut(&item.id) {
                    row.phase = "ready".into();
                    row.downloaded_bytes = item.total_bytes;
                }
            }
        });
        Ok(status)
    }
    pub fn model_use(&self, id: &str) -> Result<Value, String> {
        if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("note_active".into());
        }
        let item = self.catalog_entry(id)?;
        let mut memory = sysinfo::System::new();
        memory.refresh_memory();
        if !fits_memory(memory.total_memory(), item.minimum_memory_bytes) {
            return Err("unsupported".into());
        }
        let directory = self.model_directory(&item);
        let file = model::file(&item);
        if !model::verified(&directory.join("model.gguf"), &file) {
            return Err("integrity".into());
        }
        let mut engine = self.engine.try_lock().map_err(|_| "busy")?;
        if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("note_active".into());
        }
        // Release the old weights before loading another large model.
        engine.take();
        self.with_core(|c| c.unready())?;
        self.inner.lock().map_err(|_| "runtime")?.status.enabled = false;
        let loaded = match crate::engine::load(&directory) {
            Ok(engine) => engine,
            Err(error) => {
                self.fail(&error);
                return Err(error);
            }
        };
        self.library("modelPin", &json!({"id":item.id,"descriptor":item}))?;
        self.library("modelSelect", &json!({"id":id}))?;
        self.with_core(|c| c.ready())?;
        let enabled = self.settings()?["enabled"].as_bool().unwrap_or(false);
        *engine = Some(loaded);
        let mut inner = self.inner.lock().map_err(|_| "runtime")?;
        inner.status.phase = "ready".into();
        inner.status.total_bytes = item.total_bytes;
        inner.status.downloaded_bytes = item.total_bytes;
        inner.status.enabled = enabled;
        inner.status.error = None;
        Ok(json!({}))
    }
    pub fn model_remove(&self, id: &str) -> Result<Value, String> {
        if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("note_active".into());
        }
        let item = self.catalog_entry(id)?;
        let mut engine = self.engine.try_lock().map_err(|_| "busy")?;
        if self.note_active.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("note_active".into());
        }
        let selected = self.selected()?.id == id;
        let mut inner = self.inner.lock().map_err(|_| "runtime")?;
        if inner
            .downloads
            .get(id)
            .is_some_and(|s| matches!(s.phase.as_str(), "downloading" | "checking"))
        {
            return Err("busy".into());
        }
        if selected {
            engine.take();
            self.with_core(|c| c.unready())?;
            inner.service = None;
            inner.status.service_url = None;
            inner.status.enabled = false;
            inner.status.phase = "missing".into();
            inner.status.downloaded_bytes = 0;
        }
        let directory = self.model_directory(&item);
        if directory.exists() {
            std::fs::remove_dir_all(directory).map_err(|_| "storage")?;
        }
        inner.downloads.remove(id);
        Ok(json!({}))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::RwLock;
    #[test]
    fn eight_gigabyte_machines_qualify_for_an_eight_gigabyte_minimum() {
        let minimum = 8 * 1024_u64.pow(3);
        // An 8 GB iPhone or Windows PC reports roughly 7.3–7.8 GiB of usable memory.
        assert!(fits_memory(7_600_000_000, minimum));
        // A 6 GB phone stays out.
        assert!(!fits_memory(6_000_000_000, minimum));
    }
    #[test]
    fn a_republished_default_replaces_the_saved_file_instead_of_stranding_setup() {
        let mut republished = entry(DEFAULT).unwrap();
        republished.id = format!("{}-{}", base(DEFAULT), "abcdef012345");
        republished.sha256 = "ab".repeat(32);
        let catalog = RwLock::new(vec![republished.clone()]);
        assert_eq!(resolve(&catalog, DEFAULT).id, republished.id);
        // A feed without any version of the default regains the bundled one.
        let empty = RwLock::new(vec![]);
        assert_eq!(resolve(&empty, "withdrawn-model-0123456789ab").id, DEFAULT);
        assert_eq!(empty.read().unwrap().len(), 1);
    }
}
