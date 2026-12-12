use nessie_dictation::{segment_capture::SegmentCapture, Dictation};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter};

pub struct Session {
    pub id: u64,
    capture: Option<SegmentCapture>,
    worker: Option<std::thread::JoinHandle<Result<(), String>>>,
    started: Instant,
    preview: Arc<Mutex<String>>,
}
impl Session {
    pub fn start(model: Dictation, app: AppHandle) -> Result<Self, String> {
        model.reserve_note()?;
        let setup = (|| {
            let (capture, receiver) = SegmentCapture::start(3 * 60 * 60)?;
            let id = model.library("noteCreate", &json!({}))?["id"]
                .as_u64()
                .ok_or("storage")?;
            let preview = Arc::new(Mutex::new(String::new()));
            let live = preview.clone();
            let owner = model.clone();
            let stop = capture.stop_signal();
            let worker = std::thread::spawn(move || {
                let outcome = (|| {
                    for chunk in receiver {
                        let bytes = chunk?.pcm;
                        if bytes.is_empty() {
                            continue;
                        }
                        let text = owner.transcribe_note(&bytes, id)?;
                        let mut value = live.lock().map_err(|_| "runtime")?;
                        if !value.is_empty() && !text.is_empty() {
                            value.push(' ');
                        }
                        value.push_str(&text);
                        *value = value
                            .chars()
                            .rev()
                            .take(600)
                            .collect::<Vec<_>>()
                            .into_iter()
                            .rev()
                            .collect();
                        let _ = app.emit("dictation-updated", ());
                    }
                    Ok(())
                })();
                let _ = stop.send(());
                owner.release_note();
                let _ = app.emit("dictation-updated", ());
                outcome
            });
            Ok(Self {
                id,
                capture: Some(capture),
                worker: Some(worker),
                started: Instant::now(),
                preview,
            })
        })();
        if setup.is_err() {
            model.release_note();
        }
        setup
    }
    pub fn finished(&self) -> bool {
        self.worker.as_ref().is_none_or(|w| w.is_finished())
    }
    pub fn level(&self) -> f32 {
        self.capture.as_ref().map_or(0.0, SegmentCapture::level)
    }
    pub fn status(&self) -> Value {
        json!({"seconds": self.started.elapsed().as_secs(), "text": self.preview.lock().map(|s| s.clone()).unwrap_or_default()})
    }
    pub fn finish(mut self) -> Result<(), String> {
        self.capture.take();
        self.worker
            .take()
            .ok_or("runtime")?
            .join()
            .map_err(|_| "runtime")?
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.capture.take();
    }
}

pub fn settle(app: &AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let state = app.state::<super::NativeDictation>();
    let mut note = state.note.lock().map_err(|_| "runtime")?;
    if note.as_ref().is_some_and(Session::finished) {
        let completed = note.take().unwrap();
        drop(note);
        super::window::hide_bar(app);
        completed.finish()?;
    }
    Ok(())
}
pub fn finish(app: &AppHandle, discard: bool) -> Result<Value, String> {
    use tauri::Manager;
    let state = app.state::<super::NativeDictation>();
    let mut processing = state.processing.lock().map_err(|_| "runtime")?;
    if *processing {
        return Err("busy".into());
    }
    let Some(note) = state.note.lock().map_err(|_| "runtime")?.take() else {
        return Ok(json!({}));
    };
    *processing = true;
    *state.note_processing.lock().map_err(|_| "runtime")? = true;
    drop(processing);
    let id = note.id;
    let result = note.finish();
    let result = if discard {
        state
            .model(app)
            .and_then(|model| model.library("noteRemove", &json!({"id":id})))
            .map(|_| ())
    } else {
        result
    };
    *state.processing.lock().map_err(|_| "runtime")? = false;
    *state.note_processing.lock().map_err(|_| "runtime")? = false;
    super::window::hide_bar(app);
    let _ = app.emit("dictation-updated", ());
    result.map(|_| json!({}))
}
pub fn action(app: &AppHandle, action: &str, payload: Value) -> Result<Value, String> {
    use tauri::Manager;
    let state = app.state::<super::NativeDictation>();
    let model = state.model(app)?;
    match action {
        "noteStart" => {
            settle(app)?;
            let processing = state.processing.lock().map_err(|_| "runtime")?;
            let capture = state.capture.lock().map_err(|_| "runtime")?;
            let mut note = state.note.lock().map_err(|_| "runtime")?;
            if *processing || capture.is_some() || note.is_some() {
                return Err("busy".into());
            }
            let session = Session::start(model, app.clone())?;
            if let Err(error) = super::window::show_bar(app) {
                let _ = session.finish();
                return Err(error);
            }
            *note = Some(session);
            Ok(json!({}))
        }
        "noteStop" | "noteDiscard" => finish(app, action == "noteDiscard"),
        "noteRemove" | "noteSave" => {
            let note = state.note.lock().map_err(|_| "runtime")?;
            if note
                .as_ref()
                .is_some_and(|n| payload["id"].as_u64() == Some(n.id))
            {
                return Err("note_active".into());
            }
            model.library(action, &payload)
        }
        "notes" | "note" | "dictionary" | "dictionarySave" | "dictionaryRemove" => {
            model.library(action, &payload)
        }
        _ => Err("request".into()),
    }
}
