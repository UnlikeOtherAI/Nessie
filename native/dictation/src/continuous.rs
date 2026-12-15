//! One continuous dictation runs until it is stopped, up to an hour. Closed
//! segments are recognized while the person keeps talking, without a core
//! session or history; Stop admits one session for the whole dictation and
//! completes it once with every segment's text, so history and the dictionary
//! see one transcript. The engine still sees at most 55 seconds per call.
use crate::{decode, engine, Dictation};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

/// The shared core's `ND_DICTATION_SECONDS`.
pub const DICTATION_SECONDS: u64 = 3600;

/// Non-empty parts, trimmed, joined with single spaces.
pub fn join<'a>(parts: impl IntoIterator<Item = &'a str>) -> String {
    parts
        .into_iter()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
impl Dictation {
    /// The bridge's `transcribeSegment`: one closed segment, engine only.
    pub fn transcribe_segment(&self, audio: &str) -> Result<String, String> {
        let pcm = decode(audio)?;
        if pcm.is_empty() {
            return Err("audio".into());
        }
        self.recognize_segment(&pcm)
    }
    /// Waits for the one recognition slot: the person is still talking and the
    /// segment is already closed, so losing it to a brief API call is wrong.
    pub fn recognize_segment(&self, pcm: &[u8]) -> Result<String, String> {
        if self.note_active.load(Ordering::SeqCst) {
            return Err("note_active".into());
        }
        let mut engine = self.engine.lock().map_err(|_| "runtime")?;
        if !self.status().enabled {
            return Err("not_ready".into());
        }
        if self.note_active.load(Ordering::SeqCst) {
            return Err("note_active".into());
        }
        engine::transcribe(engine.as_mut().ok_or("not_ready")?, pcm)
    }
    /// Stop: admit one core session for every recorded sample, recognize the
    /// tail and complete with `prefix` and the tail joined.
    pub fn finish_dictation(&self, prefix: &str, tail: &[u8], samples: usize) -> Result<String, String> {
        if self.note_active.load(Ordering::SeqCst) {
            return Err("note_active".into());
        }
        let engine = self.engine.lock().map_err(|_| "runtime")?;
        // Another caller may hold an admitted core session it can no longer use;
        // it releases that session when its own attempt fails.
        let deadline = Instant::now() + Duration::from_secs(10);
        let session = loop {
            match self.begin_transcription(samples) {
                Err(reason) if reason == "busy" && Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(100))
                }
                outcome => break outcome?,
            }
        };
        self.recognize(engine, Ok(tail.to_vec()), Some(session), Some(prefix))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::Core;

    #[test]
    fn segments_join_with_single_spaces_and_skip_empty_text() {
        assert_eq!(join(["  first part ", "", "second", " "]), "first part second");
        assert_eq!(join(["earlier segments", ""]), "earlier segments");
        assert_eq!(join(["", "only the tail"]), "only the tail");
        assert_eq!(join(["", " "]), "");
    }
    #[test]
    fn one_session_admits_a_dictation_longer_than_a_segment_up_to_an_hour() {
        let directory = std::env::temp_dir()
            .join(format!("nessie-dictation-admission-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&directory);
        let core = Core::open(&directory).unwrap();
        core.ready().unwrap();
        core.enable(true).unwrap();
        let rate = crate::segment::RATE as usize;
        let session = core.begin(56 * rate).unwrap();
        assert_eq!(core.complete(session, "fifty six seconds").unwrap(), "fifty six seconds");
        let session = core.begin(DICTATION_SECONDS as usize * rate).unwrap();
        core.cancel(session).unwrap();
        assert_eq!(core.begin(DICTATION_SECONDS as usize * rate + 1).unwrap_err(), "audio");
        let _ = std::fs::remove_dir_all(&directory);
    }
}
