use crate::model::{self, ModelFile};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Selection and residency are protected by the same decoder mutex. Every
/// path (API, continuous recording and notes) goes through this slot.
pub(crate) struct Slot<T> {
    selected: Option<(PathBuf, ModelFile)>,
    resident: Option<(T, Instant)>,
}

impl<T> Default for Slot<T> {
    fn default() -> Self {
        Self { selected: None, resident: None }
    }
}

impl<T> Slot<T> {
    pub fn selected(&self) -> bool {
        self.selected.is_some()
    }

    pub fn select(&mut self, directory: PathBuf, file: ModelFile) {
        self.resident = None;
        self.selected = Some((directory, file));
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }

    pub fn acquire(&mut self, load: impl FnOnce(&Path, &ModelFile) -> Result<T, String>) -> Result<&mut T, String> {
        let (directory, file) = self.selected.as_ref().ok_or("not_ready")?;
        if self.resident.is_none() {
            self.resident = Some((load(directory, file)?, Instant::now()));
        }
        let (engine, touched) = self.resident.as_mut().unwrap();
        *touched = Instant::now();
        Ok(engine)
    }

    pub fn evict_if_idle(&mut self, idle: Duration) {
        if self.resident.as_ref().is_some_and(|(_, touched)| touched.elapsed() >= idle) {
            self.resident = None;
        }
    }
}

pub type Engine = transcribe_cpp::Session;
pub fn load(directory: &Path, file: &ModelFile) -> Result<Engine, String> {
    // The file could have changed since selection or the last idle release.
    if !model::verified(&directory.join("model.gguf"), file) {
        return Err("integrity".into());
    }
    transcribe_cpp::disable_logging();
    transcribe_cpp::Model::load(directory.join("model.gguf"))
        .and_then(|model| model.session())
        .map_err(|_| "runtime".into())
}
pub fn transcribe(engine: &mut Engine, pcm: &[u8]) -> Result<String, String> {
    if pcm.is_empty() || !pcm.len().is_multiple_of(2) || pcm.len() > 55 * 16000 * 2 {
        return Err("audio".into());
    }
    let samples: Vec<f32> = pcm
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect();
    engine
        .run(&samples, &transcribe_cpp::RunOptions::default())
        .map(|result| result.text)
        .map_err(|_| "transcription".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    fn file() -> ModelFile {
        ModelFile { url: String::new(), bytes: 0, sha256: String::new() }
    }

    #[test]
    fn weights_load_once_per_active_period_and_drop_on_idle_switch_or_remove() {
        let mut slot = Slot::default();
        let weights = Rc::new(());
        slot.select("first".into(), file());
        assert!(slot.selected());
        assert!(slot.resident.is_none());
        slot.acquire(|path, _| {
            assert_eq!(path, Path::new("first"));
            Ok(weights.clone())
        }).unwrap();
        slot.evict_if_idle(Duration::from_secs(180));
        slot.acquire(|_, _| panic!("already loaded")).unwrap();
        assert_eq!(Rc::strong_count(&weights), 2);
        slot.evict_if_idle(Duration::ZERO);
        assert_eq!(Rc::strong_count(&weights), 1);
        assert!(slot.acquire(|_, _| Err("runtime".into())).is_err());
        slot.acquire(|_, _| Ok(weights.clone())).unwrap();
        slot.select("second".into(), file());
        assert_eq!(Rc::strong_count(&weights), 1);
        slot.acquire(|_, _| Ok(weights.clone())).unwrap();
        slot.clear();
        assert_eq!(Rc::strong_count(&weights), 1);
        assert_eq!(slot.acquire(|_, _| unreachable!()).unwrap_err(), "not_ready");
    }
}
