use tauri::utils::config::WindowConfig;
use tauri::{AppHandle, Manager, Url, WebviewWindow, WebviewWindowBuilder};

use crate::shell::{desktop_init_script, desktop_platform};

/// A second window onto the admin — a document, a live browser — built the
/// same way whatever it holds.
///
/// It loads an admin route on the **caller's own origin**, which is what makes
/// a window command safe to expose to loaded web content: the worst a
/// compromised page can ask for is another window onto itself. Only `http`
/// and `https` callers are answered. An embedded build serves the admin from
/// `tauri://localhost`, where a second top-level document is not the same
/// thing at all; there the command refuses and the admin shows the content
/// in place instead.
pub fn caller_route(caller: &Url, path: &str, refused: &str) -> Result<Url, String> {
    if !matches!(caller.scheme(), "http" | "https") {
        return Err(refused.to_owned());
    }
    // `join` on an absolute path drops the caller's own path, query and fragment.
    caller.join(path).map_err(|_| refused.to_owned())
}

/// The window already holding this content, brought forward instead of a
/// second copy being stacked on top of it.
pub fn raise_existing(app: &AppHandle, label: &str) -> bool {
    let Some(open) = app.get_webview_window(label) else {
        return false;
    };
    let _ = open.unminimize();
    let _ = open.show();
    let _ = open.set_focus();
    true
}

/// The `main` window's configuration. **The chrome is the main window's own,
/// cloned**: a second window is the same window with a different address, so
/// it takes the platform frame Tauri already merged for `main` — macOS's
/// hidden title over native traffic lights, the undecorated Windows and Linux
/// frames the admin draws itself — rather than restating it under three `cfg`
/// branches that only ever compile one at a time.
pub fn main_window_config(app: &AppHandle) -> Result<WindowConfig, String> {
    app.config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .cloned()
        .ok_or_else(|| "Nessie Desktop has no main window to take its frame from.".to_owned())
}

/// Build the window with the shell's own start-of-document script, so the
/// admin inside it knows it is in Nessie Desktop and on which platform.
///
/// **Call it from an `async` command; that is load-bearing on Windows.**
/// `WebviewWindowBuilder` deadlocks when a window is built from a synchronous
/// command (its own docs say so, over the WebView2 issue tauri-apps/wry#583).
/// The symptom is not an error anywhere: the native window appears with the
/// right title and size, and its webview then sits on `about:blank` forever —
/// on an undecorated Windows frame, a window with no close button either.
pub fn build_from_config(
    app: &AppHandle,
    config: &WindowConfig,
    caller: &Url,
    failed: &str,
) -> Result<WebviewWindow, String> {
    WebviewWindowBuilder::from_config(app, config)
        .and_then(|builder| {
            builder
                .initialization_script(desktop_init_script(
                    desktop_platform(),
                    &caller.origin().ascii_serialization(),
                    &app.package_info().version.to_string(),
                    &app.config().identifier,
                ))
                .build()
        })
        .and_then(|window| {
            #[cfg(windows)]
            crate::window_icons::install(&window).map_err(tauri::Error::Io)?;
            Ok(window)
        })
        .map_err(|error| format!("{failed}: {error}"))
}

#[cfg(test)]
mod tests {
    use super::caller_route;
    use tauri::Url;

    fn caller(address: &str) -> Url {
        Url::parse(address).expect("a test caller URL must parse")
    }

    #[test]
    fn a_route_lands_on_the_callers_origin_and_drops_its_address() {
        let url = caller_route(
            &caller("https://app.nessie.works/knowledge-base?pageId=p1#top"),
            "/documents/s/p",
            "no",
        )
        .unwrap();
        assert_eq!(url.as_str(), "https://app.nessie.works/documents/s/p");
    }

    #[test]
    fn only_a_web_admin_origin_is_answered() {
        assert!(caller_route(&caller("tauri://localhost/index.html"), "/x", "no").is_err());
        assert!(caller_route(&caller("file:///tmp/index.html"), "/x", "no").is_err());
        assert!(caller_route(&caller("http://localhost:5455/a"), "/x", "no").is_ok());
    }
}
