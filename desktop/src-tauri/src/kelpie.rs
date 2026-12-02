use std::sync::Mutex;
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{Manager, WebviewWindow};

#[cfg(target_os = "macos")]
mod apple;
#[cfg(target_os = "macos")]
use apple as platform;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as platform;

pub struct KelpieState {
    origin: String,
    binding: Mutex<Option<String>>,
    #[cfg(windows)]
    helper: Mutex<Option<std::sync::Arc<windows::Helper>>>,
    #[cfg(windows)]
    generation: std::sync::atomic::AtomicU64,
}

impl KelpieState {
    pub fn new(origin: String) -> Self {
        Self {
            origin,
            binding: Mutex::new(None),
            #[cfg(windows)]
            helper: Mutex::new(None),
            #[cfg(windows)]
            generation: std::sync::atomic::AtomicU64::new(0),
        }
    }
}

/// App URLs resolve through Tauri's dev server or hosted frontend before its custom protocol.
pub fn configured_origin(
    window: &tauri::utils::config::WindowConfig,
    build: &tauri::utils::config::BuildConfig,
    dev: bool,
) -> String {
    use tauri::utils::config::{FrontendDist, WebviewUrl};
    if let WebviewUrl::External(url) = &window.url {
        return document_origin(url);
    }
    let base = if dev {
        build.dev_url.as_ref()
    } else {
        match build.frontend_dist.as_ref() {
            Some(FrontendDist::Url(url)) => Some(url),
            _ => None,
        }
    };
    if let Some(url) = base {
        return document_origin(url);
    }
    if cfg!(windows) {
        if window.use_https_scheme {
            "https://tauri.localhost"
        } else {
            "http://tauri.localhost"
        }
        .to_owned()
    } else {
        "tauri://localhost".to_owned()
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
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).expect("The operating system could not generate a browser nonce");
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
    #[cfg(any(target_os = "macos", windows))]
    {
        let state = window.state::<KelpieState>();
        match payload.event() {
            PageLoadEvent::Started => {
                if let Ok(mut binding) = state.binding.lock() {
                    *binding = None;
                }
                platform::retire(window.app_handle());
            }
            PageLoadEvent::Finished => {
                if document_origin(payload.url()) != state.origin {
                    return;
                }
                let value = nonce();
                if let Ok(mut binding) = state.binding.lock() {
                    *binding = Some(value.clone());
                }
                platform::prepare(window, value);
            }
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = (window, payload);
}

#[tauri::command]
pub async fn desktop_kelpie(
    window: WebviewWindow,
    message: serde_json::Value,
) -> Result<(), String> {
    #[cfg(any(target_os = "macos", windows))]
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
        platform::receive(
            window.app_handle(),
            data,
            supplied.unwrap_or_default().to_owned(),
        )
        .await
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (window, message);
        Err("Native browser is unavailable on this build".into())
    }
}

pub fn shutdown(app: &tauri::AppHandle) {
    #[cfg(any(target_os = "macos", windows))]
    platform::retire(app);
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = app;
}

/// The menu and the composer's Open button reach the same signed-in host session.
#[cfg(target_os = "macos")]
pub fn open_from_menu(app: &tauri::AppHandle, failure: &str) -> Result<(), ()> {
    let window = app.get_webview_window("main").ok_or(())?;
    let state = app.state::<KelpieState>();
    let nonce = state.binding.lock().map_err(|_| ())?.clone().ok_or(())?;
    if !document_is_current(app, &nonce) {
        return Err(());
    }
    let script = format!(
        r#"(() => {{
        if (window.top !== window || location.origin !== {origin}) return;
        const failed = () => window.alert({failure});
        if (window.__nessieNativeKelpie?.nonce !== {nonce}) {{ failed(); return; }}
        const event = new CustomEvent('nessie:kelpie-open', {{
            cancelable: true, detail: {{ complete: error => {{ if (error) failed(); }} }}
        }});
        if (window.dispatchEvent(event)) failed();
    }})()"#,
        origin = serde_json::to_string(&state.origin).map_err(|_| ())?,
        nonce = serde_json::to_string(&nonce).map_err(|_| ())?,
        failure = serde_json::to_string(failure).map_err(|_| ())?
    );
    window.eval(script).map_err(|_| ())
}

fn document_is_current(app: &tauri::AppHandle, nonce: &str) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    let state = app.state::<KelpieState>();
    let current = state.binding.lock().ok().and_then(|value| value.clone());
    window
        .url()
        .map(|url| {
            authorizes_document(
                window.label(),
                &url,
                &state.origin,
                current.as_deref(),
                Some(nonce),
            )
        })
        .unwrap_or(false)
}

/// Both native renderers share the same containing-document authority boundary.
fn emit_request(app: &tauri::AppHandle, value: serde_json::Value) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let state = app.state::<KelpieState>();
    let supplied = value.get("nonce").and_then(|value| value.as_str());
    let current = state.binding.lock().ok().and_then(|value| value.clone());
    let allowed = window
        .url()
        .map(|url| {
            authorizes_document(
                window.label(),
                &url,
                &state.origin,
                current.as_deref(),
                supplied,
            )
        })
        .unwrap_or(false);
    if !allowed {
        return;
    }
    if matches!(
        value.get("action").and_then(|value| value.as_str()),
        Some("signIn" | "signOut")
    ) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let script = format!(
        "(() => {{ if (window.top !== window || location.origin !== {} || window.__nessieNativeKelpie?.nonce !== {}) return; window.dispatchEvent(new CustomEvent('nessie:kelpie-host-request', {{detail:{}}})); }})()",
        serde_json::to_string(&state.origin).unwrap_or_default(),
        serde_json::to_string(&supplied).unwrap_or_default(), value,
    );
    let _ = window.eval(script);
}

fn advertise(window: &WebviewWindow, nonce: &str) {
    let state = window.state::<KelpieState>();
    let current = state.binding.lock().ok().and_then(|value| value.clone());
    if !window
        .url()
        .map(|url| {
            authorizes_document(
                window.label(),
                &url,
                &state.origin,
                current.as_deref(),
                Some(nonce),
            )
        })
        .unwrap_or(false)
    {
        return;
    }
    let script = format!(
        "(() => {{ if (window.top !== window || location.origin !== {}) return; window.__nessieNativeKelpie = {{protocolVersion:1,nonce:{}}}; window.__nessieNativeKelpieLocalBrowser = {{...window.__nessieNativeKelpie}}; window.__nessieNativeKelpiePresentation = {{...window.__nessieNativeKelpie}}; window.__nessieNativeKelpieStandby = {{...window.__nessieNativeKelpie}}; window.dispatchEvent(new Event('nessie:native-shell-info')); }})()",
        serde_json::to_string(&state.origin).unwrap_or_default(), serde_json::to_string(nonce).unwrap_or_default(),
    );
    let _ = window.eval(script);
}

#[cfg(test)]
mod tests {
    use super::{authorizes_document, configured_origin, nonce};

    #[test]
    fn app_documents_use_the_resolved_frontend_origin() {
        use tauri::utils::config::{BuildConfig, FrontendDist, WebviewUrl, WindowConfig};
        let mut window = WindowConfig::default();
        let mut build = BuildConfig::default();
        build.frontend_dist = Some(FrontendDist::Url(
            "https://app.nessie.works".parse().unwrap(),
        ));
        build.dev_url = Some("http://localhost:5455".parse().unwrap());
        assert_eq!(
            configured_origin(&window, &build, false),
            "https://app.nessie.works"
        );
        assert_eq!(
            configured_origin(&window, &build, true),
            "http://localhost:5455"
        );
        window.url = WebviewUrl::External("https://preview.nessie.works".parse().unwrap());
        assert_eq!(
            configured_origin(&window, &build, true),
            "https://preview.nessie.works"
        );
        window.url = WebviewUrl::App("index.html".into());
        build.frontend_dist = None;
        assert_eq!(
            configured_origin(&window, &build, false),
            if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            }
        );
    }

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
