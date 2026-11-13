//! Shared native desktop controller, used by Nessie and the account-free app.
use base64::{engine::general_purpose::STANDARD, Engine};
use nessie_dictation::{capture::Capture, insertion::Target, Dictation};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Default)]
pub struct NativeDictation {
    model: Mutex<Option<Dictation>>,
    capture: Mutex<Option<(Capture, Target, std::time::Instant)>>,
    shortcut: Mutex<Option<String>>,
    shortcut_error: Mutex<bool>,
    processing: Mutex<bool>,
    capture_error: Mutex<bool>,
}
impl NativeDictation {
    pub fn model(&self, app: &AppHandle) -> Result<Dictation, String> {
        let mut model = self.model.lock().map_err(|_| "runtime")?;
        if model.is_none() {
            let directory = app
                .path()
                .app_local_data_dir()
                .map_err(|_| "storage")?
                .join("dictation")
                .join("local-english-v1");
            *model = Some(Dictation::new(directory));
        }
        Ok(model.as_ref().unwrap().clone())
    }
}
pub fn show(app: &AppHandle, focus: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("dictation") {
        window.show().map_err(|_| "window")?;
        if focus {
            window.set_focus().map_err(|_| "window")?;
        }
        return Ok(());
    }
    WebviewWindowBuilder::new(
        app,
        "dictation",
        WebviewUrl::External(
            if cfg!(windows) {
                "http://dictation.localhost"
            } else {
                "dictation://localhost"
            }
            .parse()
            .unwrap(),
        ),
    )
    .title("Nessie Dictation")
    .inner_size(480.0, 680.0)
    .focused(focus)
    .on_navigation(|url| {
        matches!(url.scheme(), "dictation") || url.host_str() == Some("dictation.localhost")
    })
    .build()
    .map_err(|_| "window")?;
    Ok(())
}
pub fn configure(app: &AppHandle, binding: &str) -> Result<(), String> {
    let parsed: Shortcut = binding.parse().map_err(|_| "shortcut")?;
    let state = app.state::<NativeDictation>();
    let mut current = state.shortcut.lock().map_err(|_| "runtime")?;
    if current.as_deref() == Some(binding) {
        return Ok(());
    }
    app.global_shortcut()
        .on_shortcut(parsed, |app, _, event| {
            if event.state == ShortcutState::Pressed {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let copy = app.clone();
                    let result = tauri::async_runtime::spawn_blocking(move || {
                        activation(&copy.state::<NativeDictation>(), || toggle(&copy, false))
                    })
                    .await;
                    if !matches!(result, Ok(Ok(_))) {
                        // Join failures also remain visible to the next poll.
                        *app.state::<NativeDictation>().capture_error.lock().unwrap() = true;
                        // Persist the error for a newly opened window and ordinary polling.
                        // Showing without focus preserves the intended destination field.
                        let _ = show(&app, false);
                    }
                });
            }
        })
        .map_err(|_| "shortcut_conflict")?;
    let model = state.model(app)?;
    if let Err(reason) = model.set_shortcut(binding) {
        let _ = app.global_shortcut().unregister(parsed);
        return Err(reason);
    }
    if let Some(previous) = current.take() {
        let _ = app.global_shortcut().unregister(previous.as_str());
    }
    *current = Some(binding.to_owned());
    *state.shortcut_error.lock().map_err(|_| "runtime")? = false;
    Ok(())
}
pub fn initialize(app: &AppHandle) {
    let result = app
        .state::<NativeDictation>()
        .model(app)
        .and_then(|model| model.settings())
        .and_then(|settings| configure(app, settings["shortcut"].as_str().ok_or("shortcut")?));
    if result.is_err() {
        *app.state::<NativeDictation>()
            .shortcut_error
            .lock()
            .unwrap() = true;
    }
}
fn activation(
    state: &NativeDictation,
    run: impl FnOnce() -> Result<Value, String>,
) -> Result<Value, String> {
    *state.capture_error.lock().map_err(|_| "runtime")? = false;
    let result = run();
    *state.capture_error.lock().map_err(|_| "runtime")? = result.is_err();
    result
}
fn toggle(app: &AppHandle, expired_only: bool) -> Result<Value, String> {
    let state = app.state::<NativeDictation>();
    let mut processing = state.processing.lock().map_err(|_| "runtime")?;
    if *processing {
        return Err("busy".into());
    }
    let mut capture = state.capture.lock().map_err(|_| "runtime")?;
    // Check expiry while holding the capture lock: a stale poll must never stop
    // a newer recording or accidentally start one after a concurrent stop.
    if expired_only
        && !capture
            .as_ref()
            .is_some_and(|(_, _, started)| started.elapsed().as_secs() >= 55)
    {
        return Ok(json!({}));
    }
    if let Some((recording, target, _)) = capture.take() {
        *processing = true;
        drop(capture);
        drop(processing);
        let outcome = (|| {
            let pcm = recording.finish()?;
            let model = state.model(app)?;
            let text = model.transcribe(&STANDARD.encode(pcm))?;
            // Preserve recovery even when the intended target changed or the OS
            // refuses synthesized input. An event receipt is not insertion proof.
            arboard::Clipboard::new()
                .and_then(|mut clipboard| clipboard.set_text(&text))
                .map_err(|_| "clipboard")?;
            Ok(json!({ "transcript": text, "pasteSent": target.paste() }))
        })();
        *state.processing.lock().map_err(|_| "runtime")? = false;
        let _ = app.emit("dictation-updated", ());
        outcome
    } else {
        let model = state.model(app)?;
        if !model.status().enabled {
            show(app, true)?;
            return Err("not_ready".into());
        }
        let target = Target::capture();
        *capture = Some((Capture::start()?, target, std::time::Instant::now()));
        show(app, false)?;
        Ok(json!({ "recording": true }))
    }
}
pub fn action(
    app: &AppHandle,
    action: &str,
    enabled: Option<bool>,
    shortcut: Option<String>,
) -> Result<Value, String> {
    let state = app.state::<NativeDictation>();
    let model = state.model(app)?;
    match action {
        "open" => {
            show(app, true)?;
            Ok(json!({}))
        }
        "settings" => {
            let _ = toggle(app, true);
            let mut value = model.settings()?;
            value["shortcutConflict"] =
                json!(*state.shortcut_error.lock().map_err(|_| "runtime")?);
            value["recording"] = json!(state.capture.lock().map_err(|_| "runtime")?.is_some());
            value["captureError"] = json!(*state.capture_error.lock().map_err(|_| "runtime")?);
            value["processing"] = json!(*state.processing.lock().map_err(|_| "runtime")?);
            Ok(value)
        }
        "shortcut" => {
            configure(app, &shortcut.ok_or("shortcut")?)?;
            model.settings()
        }
        "history" => model.history(),
        "clearHistory" => {
            model.clear_history()?;
            model.history()
        }
        "retainHistory" => {
            model.retain_history(enabled.ok_or("request")?)?;
            model.settings()
        }
        "record" => activation(&state, || toggle(app, false)),
        "cancel" => {
            state.capture.lock().map_err(|_| "runtime")?.take();
            Ok(json!({}))
        }
        _ => Err("request".into()),
    }
}
#[tauri::command]
pub async fn dictation_local(
    app: AppHandle,
    webview: WebviewWindow,
    action: String,
    enabled: Option<bool>,
    shortcut: Option<String>,
    text: Option<String>,
) -> Result<Value, String> {
    let url = webview.url().map_err(|_| "origin")?;
    if webview.label() != "dictation"
        || !((url.scheme() == "dictation" && url.host_str() == Some("localhost"))
            || (cfg!(windows)
                && url.scheme() == "http"
                && url.host_str() == Some("dictation.localhost")))
    {
        return Err("origin".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let model = app.state::<NativeDictation>().model(&app)?;
        match action.as_str() {
            "status" => serde_json::to_value(model.status()).map_err(|_| "runtime".into()),
            "download" => serde_json::to_value(model.download()?).map_err(|_| "runtime".into()),
            "enable" => serde_json::to_value(model.set_enabled(enabled.ok_or("request")?)?)
                .map_err(|_| "runtime".into()),
            "service" => serde_json::to_value(model.set_service(enabled.ok_or("request")?)?)
                .map_err(|_| "runtime".into()),
            "token" => Ok(json!({ "token": model.service_token()? })),
            "copy" => {
                let text = text.ok_or("request")?;
                if text.len() > 65536 {
                    return Err("request".into());
                }
                arboard::Clipboard::new()
                    .and_then(|mut clipboard| clipboard.set_text(text))
                    .map_err(|_| "clipboard")?;
                Ok(json!({}))
            }
            _ => self::action(&app, &action, enabled, shortcut),
        }
    })
    .await
    .map_err(|_| "runtime")?
}
pub fn protocol<R: tauri::Runtime>(
    _: tauri::UriSchemeContext<'_, R>,
    _: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder().header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ipc: http://ipc.localhost")
        .body(include_str!("../ui/index.html").replace("__NESSIE_DICTATION_STRINGS__", include_str!("../ui/strings.json")).into_bytes()).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shortcut_failure_survives_until_the_next_activation() {
        let state = NativeDictation::default();
        assert!(activation(&state, || Err("microphone".into())).is_err());
        // Polling reads this same persisted value, including after window creation.
        assert!(*state.capture_error.lock().unwrap());
        assert!(*state.capture_error.lock().unwrap());
        assert!(activation(&state, || Ok(json!({ "recording": true }))).is_ok());
        assert!(!*state.capture_error.lock().unwrap());
    }
}
