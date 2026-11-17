//! The library window and the non-activating recording control share one UI bundle.
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

fn url(bar: bool) -> WebviewUrl {
    let origin = if cfg!(windows) {
        "http://dictation.localhost"
    } else {
        "dictation://localhost"
    };
    WebviewUrl::External(
        format!("{origin}/{}", if bar { "?surface=bar" } else { "" })
            .parse()
            .unwrap(),
    )
}
fn local_navigation(url: &tauri::Url) -> bool {
    (url.scheme() == "dictation" && url.host_str() == Some("localhost"))
        || (cfg!(windows)
            && url.scheme() == "http"
            && url.host_str() == Some("dictation.localhost"))
}
pub fn show(app: &AppHandle, focus: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("dictation") {
        window.show().map_err(|_| "window")?;
        if focus {
            window.unminimize().map_err(|_| "window")?;
            window.set_focus().map_err(|_| "window")?;
        }
        return Ok(());
    }
    WebviewWindowBuilder::new(app, "dictation", url(false))
        .title("Nessie Dictation")
        .icon(
            tauri::image::Image::from_bytes(include_bytes!("../../../assets/dictation/icon.png"))
                .map_err(|_| "window")?,
        )
        .map_err(|_| "window")?
        .inner_size(1020.0, 740.0)
        .min_inner_size(620.0, 540.0)
        .focused(focus)
        .on_navigation(local_navigation)
        .build()
        .map_err(|_| "window")?
        .on_window_event({
            let app = app.clone();
            move |event| {
                if matches!(
                    event,
                    tauri::WindowEvent::Focused(false) | tauri::WindowEvent::Destroyed
                ) {
                    *app.state::<super::NativeDictation>()
                        .shortcut_suspended
                        .lock()
                        .unwrap() = false;
                }
            }
        });
    Ok(())
}
pub fn show_bar(app: &AppHandle) -> Result<(), String> {
    let window = match app.get_webview_window("dictation-bar") {
        Some(window) => window,
        None => {
            let builder = WebviewWindowBuilder::new(app, "dictation-bar", url(true))
                .title("Nessie Dictation")
                .inner_size(290.0, 60.0)
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focusable(false)
                .focused(false)
                .visible(false)
                .on_navigation(local_navigation);
            #[cfg(not(target_os = "macos"))]
            let builder = builder.transparent(true);
            builder.build().map_err(|_| "window")?
        }
    };
    #[cfg(target_os = "macos")]
    {
        let pointer = window.ns_window().map_err(|_| "window")? as usize;
        window
            .run_on_main_thread(move || unsafe {
                nessie_dictation::insertion::round_window(pointer);
            })
            .map_err(|_| "window")?;
    }
    // Use the pointer's monitor when possible without activating the target app.
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let x = f64::from(monitor.position().x) / scale
            + (f64::from(monitor.size().width) / scale - 290.0) / 2.0;
        let y = f64::from(monitor.position().y) / scale + f64::from(monitor.size().height) / scale
            - 150.0;
        window
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|_| "window")?;
    }
    window.show().map_err(|_| "window".into())
}
pub fn hide_bar(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("dictation-bar") {
        let _ = window.hide();
    }
}
pub fn protocol<R: tauri::Runtime>(
    _: tauri::UriSchemeContext<'_, R>,
    _: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let html = include_str!("../ui/index.html")
        .replace(
            "__NESSIE_DICTATION_STRINGS__",
            include_str!("../ui/strings.json"),
        )
        .replace("__NESSIE_DICTATION_STYLE__", include_str!("../ui/app.css"))
        .replace(
            "__NESSIE_DICTATION_SCRIPT__",
            // One script, in order: library.js and phone.js build on the shell that app.js defines.
            concat!(
                include_str!("../ui/app.js"),
                "\n",
                include_str!("../ui/library.js"),
                "\n",
                include_str!("../ui/phone.js")
            ),
        );
    tauri::http::Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ipc: http://ipc.localhost")
        .body(html.into_bytes()).unwrap()
}
