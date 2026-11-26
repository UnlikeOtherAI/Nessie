//! The library window and the non-activating recording control share one UI bundle.
use super::NativeDictation;
use std::collections::BTreeMap;
use std::fmt::Write;
use tauri::{
    utils::config::Color, webview::PageLoadEvent, AppHandle, Emitter, Manager, Theme, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

#[derive(Clone, Default, PartialEq)]
pub(super) struct Appearance {
    pub(super) css: String,
    theme: Option<Theme>,
    background: Option<Color>,
}

impl Appearance {
    fn paint_window(&self, window: &WebviewWindow) {
        if let Some(background) = self.background {
            let _ = window.set_background_color(Some(background));
        }
        // macOS and Linux already follow the main window's app-wide theme.
        #[cfg(windows)]
        if let Some(theme) = self.theme {
            let _ = window.set_theme(Some(theme));
        }
    }
}

fn palette_css(colors: &BTreeMap<String, String>, theme: Option<Theme>) -> String {
    const KEYS: &[&str] = &[
        "surface",
        "soft",
        "hover",
        "text",
        "muted",
        "line",
        "button",
        "on-button",
        "accent",
        "focus",
        "live",
        "danger",
        "danger-soft",
        "scrim",
        "nav-surface",
        "nav-text",
        "nav-muted",
        "nav-hover",
        "selected",
        "nav-line",
        "nav-live",
        "warning",
    ];
    let mut css = String::from(":root{");
    if let Some(scheme @ ("light" | "dark")) = colors.get("content-scheme").map(String::as_str) {
        let _ = write!(css, "color-scheme:{scheme};");
    }
    match theme {
        Some(Theme::Light) => css.push_str("--nav-scheme:light;"),
        Some(Theme::Dark) => css.push_str("--nav-scheme:dark;"),
        _ => {}
    }
    // The same data is embedded for the first paint and served over IPC. Allow
    // only palette slots and the literal colour formats used by Nessie themes.
    for key in KEYS {
        if let Some(value) = colors.get(*key).filter(|value| is_color(value)) {
            let _ = write!(css, "--{key}:{value};");
        }
    }
    css.push('}');
    css
}

fn is_color(value: &str) -> bool {
    if let Some(hex) = value.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8)
            && hex.bytes().all(|byte| byte.is_ascii_hexdigit());
    }
    value == "transparent"
        || (value.len() <= 64
            && value
                .strip_prefix("rgb(")
                .or_else(|| value.strip_prefix("rgba("))
                .and_then(|inner| inner.strip_suffix(')'))
                .is_some_and(|inner| {
                    !inner.is_empty()
                        && inner.bytes().all(|byte| {
                            byte.is_ascii_digit()
                                || matches!(byte, b' ' | b',' | b'.' | b'/' | b'%')
                        })
                }))
}

impl NativeDictation {
    // The account-free executable has no admin WebView to publish a palette.
    #[allow(dead_code)]
    pub fn publish_appearance(
        app: &AppHandle,
        theme: Option<Theme>,
        background: Option<Color>,
        colors: &BTreeMap<String, String>,
    ) {
        let next = Appearance {
            css: palette_css(colors, theme),
            theme,
            background,
        };
        {
            let state = app.state::<Self>();
            let mut current = state.appearance.lock().unwrap();
            if *current == next {
                return;
            }
            *current = next.clone();
        }
        if let Some(window) = app.get_webview_window("dictation") {
            next.paint_window(&window);
        }
        for label in ["dictation", "dictation-bar"] {
            if app.get_webview_window(label).is_some() {
                let _ = app.emit_to(label, "dictation-appearance", ());
            }
        }
    }
}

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
    let appearance = app
        .state::<NativeDictation>()
        .appearance
        .lock()
        .unwrap()
        .clone();
    let builder = WebviewWindowBuilder::new(app, "dictation", url(false));
    #[cfg(windows)]
    let builder = builder.theme(appearance.theme);
    let builder = match appearance.background {
        Some(background) => builder.background_color(background),
        None => builder,
    };
    builder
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
        // A theme may be published while the window is still being registered.
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished {
                let appearance = window
                    .state::<NativeDictation>()
                    .appearance
                    .lock()
                    .unwrap()
                    .clone();
                appearance.paint_window(&window);
            }
        })
        .build()
        .map_err(|_| "window")?
        .on_window_event({
            let app = app.clone();
            move |event| {
                if matches!(
                    event,
                    tauri::WindowEvent::Focused(false) | tauri::WindowEvent::Destroyed
                ) {
                    super::end_shortcut_capture(&app);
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
    context: tauri::UriSchemeContext<'_, R>,
    _: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let css = context
        .app_handle()
        .state::<NativeDictation>()
        .appearance
        .lock()
        .unwrap()
        .css
        .clone();
    let html = include_str!("../ui/index.html")
        .replace("__NESSIE_DICTATION_APPEARANCE__", &css)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appearance_keeps_navigation_and_content_separate_and_accepts_only_palette_data() {
        let colors = BTreeMap::from([
            ("content-scheme".into(), "light".into()),
            ("nav-surface".into(), "#102433".into()),
            ("surface".into(), "#fff".into()),
            ("selected".into(), "rgba(156, 172, 224, .3)".into()),
            ("text".into(), "</style>".into()),
            ("button".into(), "rgb(1,2,3);--selected:red".into()),
            ("rail".into(), "#000".into()),
        ]);
        let css = palette_css(&colors, Some(Theme::Dark));
        assert_eq!(css, ":root{color-scheme:light;--nav-scheme:dark;--surface:#fff;--nav-surface:#102433;--selected:rgba(156, 172, 224, .3);}");
    }
}
