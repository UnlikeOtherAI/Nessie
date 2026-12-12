//! Shared native desktop controller, used by Nessie and the account-free app.
use nessie_dictation::{insertion::Target, Dictation, DICTATION_SECONDS};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
mod delivery;
mod dictate;
mod monitor;
mod notes;
mod sharing;
mod window;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
pub use window::{protocol, show};

#[derive(Default)]
pub struct NativeDictation {
    standalone: bool,
    appearance: Mutex<window::Appearance>,
    model: Mutex<Option<Dictation>>,
    note: Mutex<Option<notes::Session>>,
    note_processing: Mutex<bool>,
    shortcut_suspended: Mutex<bool>,
    capture: Mutex<Option<(dictate::Recording, Target, std::time::Instant)>>,
    shortcut: Mutex<Option<String>>,
    modifier_shortcut: Mutex<Option<nessie_dictation::modifier_shortcut::Listener>>,
    shortcut_error: Mutex<bool>,
    system_wide: Mutex<()>,
    processing: Mutex<bool>,
    capture_error: Mutex<Option<String>>,
}
impl NativeDictation {
    pub fn standalone() -> Self {
        Self {
            standalone: true,
            ..Self::default()
        }
    }
    fn selected_scope(&self, settings: &Value) -> Option<bool> {
        if self.standalone {
            Some(true)
        } else {
            settings["systemWide"].as_bool()
        }
    }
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
pub fn configure(app: &AppHandle, binding: &str, active: bool) -> Result<(), String> {
    let parsed = parse_shortcut(binding)?;
    let state = app.state::<NativeDictation>();
    if !active {
        state.model(app)?.set_shortcut(binding)?;
        return disable_shortcut(app);
    }
    let mut current = state.shortcut.lock().map_err(|_| "runtime")?;
    if current.as_deref() == Some(binding) {
        return Ok(());
    }
    if let Some(parsed) = parsed {
        app.global_shortcut()
            .on_shortcut(parsed, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    shortcut_pressed(app);
                }
            })
            .map_err(|_| "shortcut_conflict")?;
    } else {
        ensure_modifier_listener(app)?;
    }
    let model = state.model(app)?;
    if let Err(reason) = model.set_shortcut(binding) {
        let _ = unregister_shortcut(app, binding);
        return Err(reason);
    }
    if let Some(previous) = current.as_ref() {
        if let Err(error) = unregister_shortcut(app, previous) {
            let _ = unregister_shortcut(app, binding);
            model.set_shortcut(previous)?;
            return Err(error);
        }
    }
    *current = Some(binding.to_owned());
    *state.shortcut_error.lock().map_err(|_| "runtime")? = false;
    Ok(())
}
fn parse_shortcut(binding: &str) -> Result<Option<Shortcut>, String> {
    if binding == "Alt+Shift" && cfg!(any(windows, target_os = "macos")) {
        return Ok(None);
    }
    binding.parse().map(Some).map_err(|_| "shortcut".into())
}
fn unregister_shortcut(app: &AppHandle, binding: &str) -> Result<(), String> {
    if binding == "Alt+Shift" {
        app.state::<NativeDictation>()
            .modifier_shortcut
            .lock()
            .map_err(|_| "runtime")?
            .take();
        Ok(())
    } else {
        app.global_shortcut()
            .unregister(binding)
            .map_err(|_| "shortcut".into())
    }
}
fn ensure_modifier_listener(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<NativeDictation>();
    let mut listener = state.modifier_shortcut.lock().map_err(|_| "runtime")?;
    if listener.is_some() {
        return Ok(());
    }
    let app = app.clone();
    *listener = Some(nessie_dictation::modifier_shortcut::Listener::start(
        move || {
            let state = app.state::<NativeDictation>();
            let editing = *state.shortcut_suspended.lock().unwrap();
            // Never wait on registration or WebView work inside a keyboard hook.
            let active = state
                .shortcut
                .try_lock()
                .is_ok_and(|binding| binding.as_deref() == Some("Alt+Shift"));
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if editing {
                    let _ = app.emit_to("dictation", "dictation-shortcut", "Alt+Shift");
                } else if active {
                    shortcut_pressed(&app);
                }
            });
        },
    )?);
    Ok(())
}
pub fn end_shortcut_capture(app: &AppHandle) {
    *app.state::<NativeDictation>()
        .shortcut_suspended
        .lock()
        .unwrap() = false;
    let app = app.clone();
    // A main-thread focus event must not wait on registration or a hook thread.
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<NativeDictation>();
        let _scope = state.system_wide.lock().unwrap();
        let editing = *state.shortcut_suspended.lock().unwrap();
        let active = state.shortcut.lock().unwrap().as_deref() == Some("Alt+Shift");
        if !editing && !active {
            state.modifier_shortcut.lock().unwrap().take();
        }
    });
}
fn shortcut_pressed(app: &AppHandle) {
    if *app
        .state::<NativeDictation>()
        .shortcut_suspended
        .lock()
        .unwrap()
    {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let copy = app.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let state = copy.state::<NativeDictation>();
            let _scope = state.system_wide.lock().map_err(|_| "runtime")?;
            let settings = state.model(&copy)?.settings()?;
            match state.selected_scope(&settings) {
                Some(true) => activation(&state, || toggle(&copy, false)),
                Some(false) => Ok(json!({})),
                // Before the bundled choice, shortcuts only open setup.
                None => {
                    show(&copy, true)?;
                    Ok(json!({}))
                }
            }
        })
        .await;
        if !matches!(result, Ok(Ok(_))) {
            if result.is_err() {
                *app.state::<NativeDictation>().capture_error.lock().unwrap() =
                    Some("runtime".into());
            }
            let _ = show(&app, false);
        }
    });
}
fn disable_shortcut(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<NativeDictation>();
    let mut current = state.shortcut.lock().map_err(|_| "runtime")?;
    if let Some(binding) = current.as_ref() {
        unregister_shortcut(app, binding)?;
    }
    *current = None;
    *state.shortcut_error.lock().map_err(|_| "runtime")? = false;
    Ok(())
}
fn set_system_wide(app: &AppHandle, enabled: bool) -> Result<Value, String> {
    let state = app.state::<NativeDictation>();
    if state.standalone {
        return Err("request".into());
    }
    // Serialize the saved choice and OS registration with queued shortcut events.
    let _scope = state.system_wide.lock().map_err(|_| "runtime")?;
    let processing = state.processing.lock().map_err(|_| "runtime")?;
    let capture = state.capture.lock().map_err(|_| "runtime")?;
    if *processing || capture.is_some() || state.note.lock().map_err(|_| "runtime")?.is_some() {
        return Err("busy".into());
    }
    let model = state.model(app)?;
    let before = model.settings()?;
    let binding = before["shortcut"].as_str().ok_or("shortcut")?;
    if enabled {
        if let Err(error) = configure(app, binding, true) {
            *state.shortcut_error.lock().map_err(|_| "runtime")? = true;
            return Err(error);
        }
    } else {
        disable_shortcut(app)?;
    }
    if let Err(error) = model.library("systemWide", &json!({ "enabled": enabled })) {
        if configure(app, binding, before["systemWide"] != false).is_err() {
            *state.shortcut_error.lock().map_err(|_| "runtime")? = true;
        }
        return Err(error);
    }
    model.settings()
}
pub fn initialize(app: &AppHandle) {
    monitor::start(app.clone());
    if let Ok(model) = app.state::<NativeDictation>().model(app) {
        sharing::start(app, &model);
    }
    let result = app
        .state::<NativeDictation>()
        .model(app)
        .and_then(|model| model.settings())
        .and_then(|settings| {
            configure(
                app,
                settings["shortcut"].as_str().ok_or("shortcut")?,
                app.state::<NativeDictation>().selected_scope(&settings) != Some(false),
            )
        });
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
    *state.capture_error.lock().map_err(|_| "runtime")? = None;
    let result = run();
    *state.capture_error.lock().map_err(|_| "runtime")? = result.as_ref().err().cloned();
    result
}
fn toggle(app: &AppHandle, expired_only: bool) -> Result<Value, String> {
    notes::settle(app)?;
    let state = app.state::<NativeDictation>();
    let mut processing = state.processing.lock().map_err(|_| "runtime")?;
    if *processing {
        return Err("busy".into());
    }
    let mut capture = state.capture.lock().map_err(|_| "runtime")?;
    if state.note.lock().map_err(|_| "runtime")?.is_some() {
        return if expired_only {
            Ok(json!({}))
        } else {
            Err("note_active".into())
        };
    }
    // Check expiry while holding the capture lock: a stale poll must never stop
    // a newer recording or accidentally start one after a concurrent stop.
    if expired_only
        && !capture.as_ref().is_some_and(|(recording, _, started)| {
            recording.finished() || started.elapsed().as_secs() >= DICTATION_SECONDS
        })
    {
        return Ok(json!({}));
    }
    if let Some((recording, target, _)) = capture.take() {
        *processing = true;
        drop(capture);
        drop(processing);
        let _ = app.emit("dictation-updated", ());
        let outcome = (|| {
            let model = state.model(app)?;
            let text = recording.finish(&model)?;
            // Preserve recovery even when the intended target changed or the OS
            // refuses synthesized input. An event receipt is not insertion proof.
            let sent = delivery::paste(target, &text)?;
            Ok(json!({ "transcript": text, "pasteSent": sent }))
        })();
        *state.processing.lock().map_err(|_| "runtime")? = false;
        window::hide_bar(app);
        let _ = app.emit("dictation-updated", ());
        outcome
    } else {
        let model = state.model(app)?;
        if !model.status().enabled {
            show(app, true)?;
            return Err("not_ready".into());
        }
        let target = Target::capture();
        *capture = Some((
            dictate::Recording::start(model)?,
            target,
            std::time::Instant::now(),
        ));
        if let Err(reason) = window::show_bar(app) {
            capture.take();
            return Err(reason);
        }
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
        "accessibilitySettings" => {
            #[cfg(target_os = "macos")]
            {
                std::process::Command::new("open")
                    .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
                    .spawn().map_err(|_| "permission")?;
                Ok(json!({}))
            }
            #[cfg(not(target_os = "macos"))]
            {
                Err("unsupported".into())
            }
        }
        "systemWide" => set_system_wide(app, enabled.ok_or("request")?),
        "microphoneSettings" => {
            #[cfg(target_os = "macos")]
            let result = std::process::Command::new("open")
                .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
                .spawn();
            #[cfg(windows)]
            let result = std::process::Command::new("explorer.exe")
                .arg("ms-settings:privacy-microphone")
                .spawn();
            #[cfg(not(any(windows, target_os = "macos")))]
            let result = std::process::Command::new("gnome-control-center")
                .arg("sound")
                .spawn();
            result.map_err(|_| "microphone")?;
            Ok(json!({}))
        }
        "open" => {
            show(app, true)?;
            Ok(json!({}))
        }
        "enable" => {
            let enabled = enabled.ok_or("request")?;
            if !enabled {
                notes::finish(app, false)?;
            }
            // Serialize with shortcut activation so it cannot start a capture
            // between stopping the microphone and disabling the core.
            let mut capture = state.capture.lock().map_err(|_| "runtime")?;
            if !enabled {
                capture.take();
            }
            let result = model.set_enabled(enabled);
            drop(capture);
            if !enabled {
                window::hide_bar(app);
            }
            serde_json::to_value(result?).map_err(|_| "runtime".into())
        }
        "settings" => {
            let mut value = model.settings()?;
            value["systemWide"] = json!(state.selected_scope(&value));
            value["systemWideChoice"] = json!(!state.standalone);
            value["accessibility"] = json!(nessie_dictation::insertion::accessibility_allowed());
            value["features"] = json!(["notes", "dictionary", "models", "phone"]);
            value["phone"] = model.phone_status()?;
            value["note"] = state
                .note
                .lock()
                .map_err(|_| "runtime")?
                .as_ref()
                .map(notes::Session::status)
                .unwrap_or(Value::Null);
            value["noteProcessing"] =
                json!(*state.note_processing.lock().map_err(|_| "runtime")?);
            value["shortcutConflict"] =
                json!(*state.shortcut_error.lock().map_err(|_| "runtime")?);
            let capture = state.capture.lock().map_err(|_| "runtime")?;
            value["recording"] = json!(capture.is_some());
            value["recordingSeconds"] = json!(capture
                .as_ref()
                .map(|(_, _, start)| start.elapsed().as_secs()));
            drop(capture);
            value["captureError"] = json!(*state.capture_error.lock().map_err(|_| "runtime")?);
            value["processing"] = json!(*state.processing.lock().map_err(|_| "runtime")?);
            Ok(value)
        }
        "shortcut" => {
            let _scope = state.system_wide.lock().map_err(|_| "runtime")?;
            configure(
                app,
                &shortcut.ok_or("shortcut")?,
                state.selected_scope(&model.settings()?) != Some(false),
            )?;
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
        "record" => {
            let result = activation(&state, || toggle(app, false));
            // The compact bar closes after transcription. Show recovery in the
            // library if that operation failed, including clicks on the bar.
            if result.is_err() {
                let _ = show(app, false);
            }
            result
        }
        "cancel" => {
            state.capture.lock().map_err(|_| "runtime")?.take();
            window::hide_bar(app);
            Ok(json!({}))
        }
        _ => Err("request".into()),
    }
}
fn notify_mutation(action: &str, notify: impl FnOnce()) {
    if sharing::MUTATIONS.contains(&action)
        || matches!(
            action,
            "download"
                | "systemWide"
                | "enable"
                | "languages"
                | "modelDownload"
                | "modelUse"
                | "modelRemove"
                | "noteStart"
                | "noteStop"
                | "noteDiscard"
                | "noteSave"
                | "noteRemove"
                | "dictionarySave"
                | "dictionaryRemove"
                | "shortcut"
                | "clearHistory"
                | "retainHistory"
                | "record"
                | "cancel"
        )
    {
        notify();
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
    payload: Option<Value>,
) -> Result<Value, String> {
    let url = webview.url().map_err(|_| "origin")?;
    let is_bar = webview.label() == "dictation-bar";
    if !matches!(webview.label(), "dictation" | "dictation-bar")
        || !((url.scheme() == "dictation" && url.host_str() == Some("localhost"))
            || (cfg!(windows)
                && url.scheme() == "http"
                && url.host_str() == Some("dictation.localhost")))
    {
        return Err("origin".into());
    }
    if is_bar
        && !matches!(
            action.as_str(),
            "appearance" | "status" | "settings" | "record" | "cancel" | "noteStop"
        )
    {
        return Err("request".into());
    }
    if action == "appearance" {
        let state = app.state::<NativeDictation>();
        let appearance = state.appearance.lock().map_err(|_| "runtime")?;
        return Ok(json!(appearance.css));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<NativeDictation>();
        let model = state.model(&app)?;
        if matches!(action.as_str(), "record" | "noteStart")
            && state.selected_scope(&model.settings()?).is_none()
        {
            show(&app, true)?;
            return Ok(json!({ "setup": true }));
        }
        let result = match action.as_str() {
            "status" => serde_json::to_value(model.status()).map_err(|_| "runtime".into()),
            "download" => serde_json::to_value(model.download()?).map_err(|_| "runtime".into()),
            "copy" => {
                let text = text.ok_or("request")?;
                // Notes hold up to four million characters (four UTF-8 bytes each at most).
                if text.chars().count() > 4_000_000 {
                    return Err("request".into());
                }
                delivery::copy(&text)?;
                Ok(json!({}))
            }
            "models" => model.models(),
            "languages" => model.languages(&payload.ok_or("request")?["languages"]),
            "modelDownload" | "modelUse" | "modelRemove" => {
                let data = payload.ok_or("request")?;
                let id = data["id"].as_str().ok_or("request")?;
                let state = app.state::<NativeDictation>();
                let processing = state.processing.lock().map_err(|_| "runtime")?;
                let capture = state.capture.lock().map_err(|_| "runtime")?;
                if *processing || capture.is_some() {
                    return Err("busy".into());
                }
                match action.as_str() {
                    "modelDownload" => serde_json::to_value(model.model_download(id, false)?)
                        .map_err(|_| "runtime".into()),
                    "modelUse" => model.model_use(id),
                    _ => model.model_remove(id),
                }
            }
            "notes" | "note" | "noteStart" | "noteStop" | "noteDiscard" | "noteSave"
            | "noteRemove" | "dictionary" | "dictionarySave" | "dictionaryRemove" => {
                notes::action(&app, &action, payload.unwrap_or(json!({})))
            }
            "shortcutCapture" => {
                let _scope = state.system_wide.lock().map_err(|_| "runtime")?;
                let editing = enabled.ok_or("request")?;
                *state.shortcut_suspended.lock().map_err(|_| "runtime")? = editing;
                if cfg!(any(windows, target_os = "macos")) {
                    if editing {
                        if let Err(error) = ensure_modifier_listener(&app) {
                            *state.shortcut_suspended.lock().map_err(|_| "runtime")? = false;
                            return Err(error);
                        }
                    } else if state.shortcut.lock().map_err(|_| "runtime")?.as_deref()
                        != Some("Alt+Shift")
                    {
                        state
                            .modifier_shortcut
                            .lock()
                            .map_err(|_| "runtime")?
                            .take();
                    }
                }
                Ok(json!({}))
            }
            _ => sharing::action(&model, &action, enabled, payload.as_ref())
                .unwrap_or_else(|| self::action(&app, &action, enabled, shortcut)),
        };
        // A refresh reads these same commands. Publishing a change on a read
        // recursively refreshes every window and fills the Windows message queue.
        notify_mutation(&action, || {
            let _ = app.emit("dictation-updated", ());
        });
        result
    })
    .await
    .map_err(|_| "runtime")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn standalone_always_dictates_in_any_app_bundled_nessie_remembers_the_choice() {
        let bundled = NativeDictation::default();
        let standalone = NativeDictation::standalone();
        for saved in [Value::Null, json!(false), json!(true)] {
            let settings = json!({ "systemWide": saved });
            assert_eq!(bundled.selected_scope(&settings), saved.as_bool());
            assert_eq!(standalone.selected_scope(&settings), Some(true));
        }
    }
    #[test]
    fn refresh_reads_never_publish_another_refresh() {
        let mut events = 0;
        for action in [
            "status",
            "settings",
            "history",
            "models",
            "notes",
            "note",
            "dictionary",
            "token",
            "copy",
            "phone",
        ] {
            notify_mutation(action, || events += 1);
        }
        assert_eq!(events, 0);
        for action in [
            "download",
            "dictionarySave",
            "clearHistory",
            "noteStop",
            "modelUse",
            "enable",
            "service",
            "phonePair",
        ] {
            notify_mutation(action, || events += 1);
        }
        assert_eq!(events, 8);
    }
    #[test]
    fn shortcut_failure_survives_until_the_next_activation() {
        let state = NativeDictation::default();
        assert!(activation(&state, || Err("microphone".into())).is_err());
        // Polling reads this same persisted value, including after window creation.
        assert_eq!(
            state.capture_error.lock().unwrap().as_deref(),
            Some("microphone")
        );
        assert!(activation(&state, || Err("clipboard".into())).is_err());
        assert_eq!(
            state.capture_error.lock().unwrap().as_deref(),
            Some("clipboard")
        );
        assert!(activation(&state, || Ok(json!({ "recording": true }))).is_ok());
        assert!(state.capture_error.lock().unwrap().is_none());
    }
}
