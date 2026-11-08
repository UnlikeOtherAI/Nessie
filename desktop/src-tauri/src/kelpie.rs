use std::sync::Mutex;
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{Manager, WebviewWindow};

#[cfg(target_os = "macos")]
mod apple;

pub struct KelpieState {
    origin: String,
    binding: Mutex<Option<String>>,
}

impl KelpieState {
    pub fn new(origin: String) -> Self {
        Self {
            origin,
            binding: Mutex::new(None),
        }
    }
}

fn document_origin(url: &tauri::Url) -> String {
    if url.scheme() == "tauri" && url.host_str() == Some("localhost") {
        "tauri://localhost".to_owned()
    } else {
        url.origin().ascii_serialization()
    }
}

fn authorizes_document(
    label: &str,
    url: &tauri::Url,
    origin: &str,
    binding: Option<&str>,
    candidate: Option<&str>,
) -> bool {
    label == "main"
        && url.username().is_empty()
        && url.password().is_none()
        && document_origin(url) == origin
        && matches!((binding, candidate), (Some(bound), Some(supplied)) if bound == supplied)
}

fn nonce() -> String {
    use rand_core::{OsRng, RngCore};
    let mut bytes = [0_u8; 16];
    OsRng.fill_bytes(&mut bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

/// The callback belongs only to the main Nessie WebView. Browser pages have no IPC bridge.
pub fn page_load(window: WebviewWindow, payload: PageLoadPayload<'_>) {
    #[cfg(target_os = "macos")]
    {
        let state = window.state::<KelpieState>();
        match payload.event() {
            PageLoadEvent::Started => {
                if let Ok(mut binding) = state.binding.lock() {
                    *binding = None;
                }
                apple::retire(window.app_handle());
            }
            PageLoadEvent::Finished => {
                if document_origin(payload.url()) != state.origin {
                    return;
                }
                let value = nonce();
                if let Ok(mut binding) = state.binding.lock() {
                    *binding = Some(value.clone());
                }
                apple::prepare(window, value);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, payload);
}

#[tauri::command]
pub async fn desktop_kelpie(
    window: WebviewWindow,
    message: serde_json::Value,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let state = window.state::<KelpieState>();
        let supplied = message.get("nonce").and_then(|value| value.as_str());
        let binding = state
            .binding
            .lock()
            .ok()
            .and_then(|binding| binding.clone());
        let authorized = window
            .url()
            .map(|url| {
                authorizes_document(
                    window.label(),
                    &url,
                    &state.origin,
                    binding.as_deref(),
                    supplied,
                )
            })
            .unwrap_or(false);
        if !authorized {
            return Err("Native browser document is unavailable".into());
        }
        let data = serde_json::to_string(&message).map_err(|_| "Invalid native browser message")?;
        if data.len() > 24_576 {
            return Err("Native browser message is too large".into());
        }
        apple::receive(
            window.app_handle(),
            data,
            supplied.unwrap_or_default().to_owned(),
        )
        .await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, message);
        Err("Native browser is unavailable on this build".into())
    }
}

pub fn shutdown(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    apple::retire(app);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::{authorizes_document, nonce};

    #[test]
    fn authority_requires_the_bound_main_document() {
        let origin = "https://app.nessie.works";
        let url = tauri::Url::parse("https://app.nessie.works/channels").unwrap();
        let current = nonce();
        assert!(authorizes_document(
            "main",
            &url,
            origin,
            Some(&current),
            Some(&current)
        ));
        assert!(!authorizes_document("main", &url, origin, None, None));
        assert!(!authorizes_document(
            "main",
            &url,
            origin,
            Some(&current),
            None
        ));
        assert!(!authorizes_document(
            "main",
            &url,
            origin,
            Some(&current),
            Some(&nonce())
        ));
        assert!(!authorizes_document(
            "document-1",
            &url,
            origin,
            Some(&current),
            Some(&current)
        ));
        let foreign = tauri::Url::parse("https://app.nessie.works.evil.test/channels").unwrap();
        assert!(!authorizes_document(
            "main",
            &foreign,
            origin,
            Some(&current),
            Some(&current)
        ));
        let credential =
            tauri::Url::parse("https://user:password@app.nessie.works/channels").unwrap();
        assert!(!authorizes_document(
            "main",
            &credential,
            origin,
            Some(&current),
            Some(&current)
        ));
    }
}
