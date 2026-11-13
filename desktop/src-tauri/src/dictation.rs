//! Hosted UI controls the model on this installation; it never supplies a path,
//! download URL, listener address or command to execute.
use nessie_dictation::Dictation;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewWindow};

#[derive(Default)]
pub struct DictationState(Mutex<Option<Dictation>>);

#[tauri::command]
pub async fn desktop_dictation(
    app: AppHandle, webview: WebviewWindow, state: State<'_, DictationState>,
    action: String, audio_base64: Option<String>, enabled: Option<bool>,
) -> Result<Value, String> {
    crate::local_inference::require_local_inference_caller(&webview)?;
    let dictation = {
        let mut current = state.0.lock().map_err(|_| "runtime")?;
        if current.is_none() {
            let directory = app.path().app_local_data_dir().map_err(|_| "storage")?
                .join("dictation").join("local-english-v1");
            *current = Some(Dictation::new(directory));
        }
        current.as_ref().unwrap().clone()
    };
    tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
        let status = match action.as_str() {
            "status" => dictation.status(),
            "download" => dictation.download()?,
            "enable" => dictation.set_enabled(enabled.ok_or("request")?)?,
            "service" => dictation.set_service(enabled.ok_or("request")?)?,
            "token" => return Ok(json!({ "token": dictation.service_token()? })),
            "transcribe" => return Ok(json!({ "transcript": dictation.transcribe(&audio_base64.ok_or("audio")?)? })),
            _ => return Err("request".into()),
        };
        serde_json::to_value(status).map_err(|_| "runtime".into())
    }).await.map_err(|_| "runtime")?
}
