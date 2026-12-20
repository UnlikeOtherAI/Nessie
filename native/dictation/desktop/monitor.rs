//! Native lifecycle observation keeps recording limits and progress independent of a WebView.
use serde_json::json;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut previous = String::new();
        let mut tick = 0_u8;
        let mut previous_level = u32::MAX;
        loop {
            std::thread::sleep(Duration::from_millis(100));
            let Some(state) = app.try_state::<super::NativeDictation>() else {
                return;
            };
            if let Err(reason) = super::toggle(&app, true) {
                if reason != "busy" {
                    *state.capture_error.lock().unwrap() = Some(reason);
                    let _ = super::show(&app, false);
                }
            }
            let level = state
                .capture
                .lock()
                .ok()
                .and_then(|c| c.as_ref().map(|(capture, _, _)| capture.level()))
                .or_else(|| {
                    state
                        .note
                        .lock()
                        .ok()
                        .and_then(|n| n.as_ref().map(super::notes::Session::level))
                })
                .unwrap_or(0.0);
            let measured = (level * 1000.0) as u32;
            if measured != previous_level {
                previous_level = measured;
                let _ = app.emit("dictation-level", level);
            }
            tick = (tick + 1) % 5;
            if tick != 0 {
                continue;
            }
            if let Ok(model) = state.model.try_lock() {
                if let Some(dictation) = model.as_ref() {
                    dictation.unload_if_idle(Duration::from_secs(180));
                }
            }
            if app.get_webview_window("dictation").is_none()
                && app.get_webview_window("dictation-bar").is_none()
            {
                continue;
            }
            // A single native observer serves both windows, downloads, HTTP clients and iCloud.
            // SQLite's change counters avoid repeatedly copying transcript text into notifications.
            let changed = (|| -> Result<String, String> {
                let model = state.model(&app)?;
                Ok(json!({"status":model.status(), "settings":super::action(&app, "settings", None, None)?,
                    "models":model.models()?, "revision":model.library("revision", &json!({}))?}).to_string())
            })();
            if let Ok(current) = changed {
                if current != previous {
                    previous = current;
                    let _ = app.emit("dictation-updated", ());
                }
            }
        }
    });
}
