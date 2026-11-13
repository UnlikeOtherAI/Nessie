//! Hosted UI controls the model on this installation; it never supplies a path,
//! download URL, listener address or command to execute.
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

#[tauri::command]
pub async fn desktop_dictation(
    app: AppHandle, webview: WebviewWindow,
    action: String, audio_base64: Option<String>, enabled: Option<bool>, shortcut: Option<String>,
) -> Result<Value, String> {
    crate::local_inference::require_local_inference_caller(&webview)?;
    let dictation = app.state::<crate::dictation_native::NativeDictation>().model(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
        let status = match action.as_str() {
            "status" => dictation.status(),
            "download" => dictation.download()?,
            "enable" => dictation.set_enabled(enabled.ok_or("request")?)?,
            "service" => dictation.set_service(enabled.ok_or("request")?)?,
            "token" => return Ok(json!({ "token": dictation.service_token()? })),
            "transcribe" => return Ok(json!({ "transcript": dictation.transcribe(&audio_base64.ok_or("audio")?)? })),
            _ => return crate::dictation_native::action(&app, &action, enabled, shortcut),
        };
        serde_json::to_value(status).map_err(|_| "runtime".into())
    }).await.map_err(|_| "runtime")?
}
