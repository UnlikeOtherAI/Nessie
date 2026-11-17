//! Hosted UI controls the model on this installation; it never supplies a path,
//! download URL, listener address or command to execute.
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

#[tauri::command]
pub async fn desktop_dictation(
    app: AppHandle, webview: WebviewWindow,
    action: String, session: Option<String>, sample_count: Option<usize>, audio_base64: Option<String>, prefix: Option<String>, enabled: Option<bool>, shortcut: Option<String>,
) -> Result<Value, String> {
    crate::local_inference::require_local_inference_caller(&webview)?;
    let dictation = app.state::<crate::dictation_native::NativeDictation>().model(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
        let status = match action.as_str() {
            "status" => {
                let mut status = serde_json::to_value(dictation.status()).map_err(|_| "runtime")?;
                status["systemWide"] = dictation.settings()?["systemWide"].clone();
                return Ok(status);
            }
            "download" => dictation.download()?,
            "service" => dictation.set_local_api(enabled.ok_or("request")?)?,
            "serviceKey" => dictation.renew_local_api_key()?,
            "token" => return Ok(json!({ "token": dictation.service_token()? })),
            "beginTranscription" => return Ok(json!({ "session": dictation.begin_transcription(sample_count.ok_or("audio")?)?.to_string() })),
            "cancelTranscription" => {
                dictation.cancel_transcription(session.ok_or("session")?.parse().map_err(|_| "session")?)?;
                return Ok(json!({}));
            }
            "transcribe" => {
                let token = session.ok_or("session")?.parse().map_err(|_| "session")?;
                // With `prefix` (a continuous dictation's earlier segments), the
                // session covers the whole dictation and the tail may be empty.
                let audio = audio_base64.ok_or("audio")?;
                return Ok(json!({ "transcript": dictation.transcribe_session(&audio, Some(token), prefix.as_deref())? }));
            }
            // Engine only: no core session and no history.
            "transcribeSegment" => {
                return Ok(json!({ "text": dictation.transcribe_segment(&audio_base64.ok_or("audio")?)? }));
            }
            // Only the hosted contract's actions; native recording, cancel and
            // system settings stay with the local dictation windows.
            "enable" | "settings" | "open" | "shortcut" | "history" | "clearHistory" | "retainHistory" => {
                return crate::dictation_native::action(&app, &action, enabled, shortcut)
            }
            _ => return Err("request".into()),
        };
        serde_json::to_value(status).map_err(|_| "runtime".into())
    }).await.map_err(|_| "runtime")?
}
