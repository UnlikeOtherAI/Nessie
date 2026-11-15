//! Interrupted model downloads continue where they stopped, across relaunches.
use crate::{model, Dictation};
use std::fs;

impl Dictation {
    /// A partial download whose file the catalogue no longer lists (a
    /// republished hash names a new directory) can never complete; reclaim it.
    pub(crate) fn discard_stale_partials(&self) {
        let known: Vec<String> = self.catalog.read().unwrap().iter().map(|e| e.sha256.clone()).collect();
        let Ok(children) = fs::read_dir(self.directory.join("models")) else {
            return;
        };
        for child in children.flatten() {
            let path = child.path();
            let name = child.file_name().to_string_lossy().into_owned();
            if path.is_dir() && !path.join("installed").exists() && !known.contains(&name) {
                let _ = fs::remove_dir_all(path);
            }
        }
    }
    /// Continue the download the person started before the app quit, so it
    /// shows its kept byte count instead of an empty model.
    pub(crate) fn resume_requested(&self) {
        let Ok(children) = fs::read_dir(self.directory.join("models")) else {
            return;
        };
        for child in children.flatten() {
            let path = child.path();
            let Ok(intent) = fs::read_to_string(path.join(model::REQUESTED)) else {
                continue;
            };
            if path.join("installed").exists() {
                let _ = fs::remove_file(path.join(model::REQUESTED));
                continue;
            }
            let name = child.file_name().to_string_lossy().into_owned();
            let entry = self.catalog.read().unwrap().iter().find(|e| e.sha256 == name).map(|e| e.id.clone());
            let activate = intent == "activate";
            let _ = match entry {
                Some(id) => self.model_download(&id, activate),
                // The selected model was republished: download its new file.
                None if activate => self.download(),
                None => continue,
            };
            return;
        }
    }
}
