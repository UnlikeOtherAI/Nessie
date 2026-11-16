//! Shortcut dictation records until it is stopped, up to an hour. Closed
//! segments are recognized in order while the person keeps talking; only the
//! current segment and the text so far stay in memory, and Stop finishes once.
use nessie_dictation::{join_transcripts, segment_capture::SegmentCapture, Dictation, DICTATION_SECONDS};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::thread::JoinHandle;

struct Recorded {
    texts: Vec<String>,
    tail: Vec<u8>,
    samples: usize,
}
pub struct Recording {
    capture: Option<SegmentCapture>,
    worker: Option<JoinHandle<Result<Recorded, String>>>,
    cancelled: Arc<AtomicBool>,
}
impl Recording {
    pub fn start(model: Dictation) -> Result<Self, String> {
        let (capture, segments) = SegmentCapture::start(DICTATION_SECONDS)?;
        let stop = capture.stop_signal();
        let cancelled = Arc::new(AtomicBool::new(false));
        let abandoned = cancelled.clone();
        let worker = std::thread::spawn(move || {
            let outcome = (|| {
                let mut recorded = Recorded { texts: Vec::new(), tail: Vec::new(), samples: 0 };
                for audio in segments {
                    let audio = audio?;
                    if abandoned.load(Ordering::SeqCst) {
                        return Err("cancelled".into());
                    }
                    recorded.samples += audio.pcm.len() / 2;
                    if audio.tail {
                        recorded.tail = audio.pcm;
                        return Ok(recorded);
                    }
                    recorded.texts.push(model.recognize_segment(&audio.pcm)?);
                }
                Err("microphone".into())
            })();
            // A failed recognition stops the microphone instead of recording on.
            let _ = stop.send(());
            outcome
        });
        Ok(Self { capture: Some(capture), worker: Some(worker), cancelled })
    }
    pub fn level(&self) -> f32 {
        self.capture.as_ref().map_or(0.0, SegmentCapture::level)
    }
    /// The recording ended by itself: the hour is up or it failed.
    pub fn finished(&self) -> bool {
        self.worker.as_ref().is_none_or(JoinHandle::is_finished)
    }
    /// Stops the microphone, waits for every closed segment's text and admits
    /// one core session for the whole dictation.
    pub fn finish(mut self, model: &Dictation) -> Result<String, String> {
        self.capture.take();
        let recorded = self.worker.take().ok_or("runtime")?.join().map_err(|_| "runtime")??;
        let prefix = join_transcripts(recorded.texts.iter().map(String::as_str));
        model.finish_dictation(&prefix, &recorded.tail, recorded.samples)
    }
}
impl Drop for Recording {
    fn drop(&mut self) {
        // Cancel: queued segments are discarded unrecognized.
        self.cancelled.store(true, Ordering::SeqCst);
        self.capture.take();
    }
}
