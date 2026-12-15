//! A live browser in a window of its own — what the conversation miniature's
//! "pop out" light asks for on the desktop.
//!
//! It stays above other windows, so a person can keep an agent's browser in
//! view, and step in, while they work in something else entirely. Like a
//! document window it is an ordinary admin route on the caller's own origin
//! (`/browser-window/<sessionId>`), wearing the main window's frame; unlike
//! one it starts small, beside the corner of the screen rather than over the
//! middle of it, and grows its own browser chrome as it is made larger.

use tauri::utils::config::{WebviewUrl, WindowConfig};
use tauri::{AppHandle, Emitter, Url, WindowEvent};

use crate::owned_window::{build_from_config, caller_route, main_window_config, raise_existing};

/// Every browser window's label starts here, which is what the desktop
/// capability's `browser-*` glob grants the window API to.
const LABEL_PREFIX: &str = "browser-";

/// Told to every window when a browser window closes, so the conversation it
/// came from can bring its miniature back.
pub const CLOSED_EVENT: &str = "nessie://browser-window-closed";

/// Small enough to sit beside work, large enough to read a page.
const WIDTH: f64 = 480.0;
const HEIGHT: f64 = 320.0;
/// The page alone still reads at this size; the chrome waits for more room.
const MIN_WIDTH: f64 = 280.0;
const MIN_HEIGHT: f64 = 180.0;
/// The gap kept from the screen's working edges when the window first opens.
const EDGE_GAP: f64 = 24.0;
const MAX_TITLE_CHARS: usize = 80;

const REFUSED: &str = "Nessie Desktop can only open a browser it can name.";

/// A browser session id: a UUID and nothing else, because it is pasted into
/// a URL path. Anything that could climb out of the path is refused.
pub fn is_session_id(value: &str) -> bool {
    value.len() == 36
        && value.chars().enumerate().all(|(index, character)| match index {
            8 | 13 | 18 | 23 => character == '-',
            _ => character.is_ascii_hexdigit(),
        })
}

/// One window per browser: a second pop-out finds the window already open.
pub fn browser_window_label(session_id: &str) -> Option<String> {
    is_session_id(session_id).then(|| format!("{LABEL_PREFIX}{}", session_id.to_ascii_lowercase()))
}

pub fn browser_window_url(caller: &Url, session_id: &str) -> Result<Url, String> {
    if !is_session_id(session_id) {
        return Err(REFUSED.to_owned());
    }
    caller_route(
        caller,
        &format!("/browser-window/{session_id}"),
        "Nessie Desktop opens browser windows only on a web admin origin.",
    )
}

/// The page names the window once it has loaded; this is its name until then.
pub fn window_title(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|character| if character.is_control() { ' ' } else { character })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return "Nessie".to_owned();
    }
    format!("{} — Nessie", trimmed.chars().take(MAX_TITLE_CHARS).collect::<String>())
}

/// Where a new browser window goes: the bottom-right of the screen the person
/// is working on, inside its working area (clear of the Dock or taskbar), in
/// logical pixels. None when the screen cannot be read; the window then opens
/// wherever the platform puts new windows.
pub fn corner_position(
    work_area: (f64, f64, f64, f64),
    scale_factor: f64,
) -> Option<(f64, f64)> {
    let (left, top, width, height) = work_area;
    if scale_factor <= 0.0 || width <= 0.0 || height <= 0.0 {
        return None;
    }
    let right = (left + width) / scale_factor;
    let bottom = (top + height) / scale_factor;
    Some((
        (right - WIDTH - EDGE_GAP).max(left / scale_factor),
        (bottom - HEIGHT - EDGE_GAP).max(top / scale_factor),
    ))
}

pub fn browser_window_config(
    main: &WindowConfig,
    label: String,
    url: Url,
    title: &str,
    position: Option<(f64, f64)>,
) -> WindowConfig {
    WindowConfig {
        always_on_top: true,
        create: true,
        height: HEIGHT,
        label,
        min_height: Some(MIN_HEIGHT),
        min_width: Some(MIN_WIDTH),
        title: window_title(title),
        url: WebviewUrl::External(url),
        width: WIDTH,
        x: position.map(|(x, _)| x),
        y: position.map(|(_, y)| y),
        ..main.clone()
    }
}

/// Open the browser in its own window, or raise the one already holding it.
///
/// Every refusal is an `Err` the admin acts on: it falls back to the
/// browser's own picture-in-picture window or the Browser column, which is
/// also what a Desktop build older than this command gets.
///
/// `async` for the same reason as every window-building command
/// (`owned_window::build_from_config`).
#[tauri::command]
pub async fn desktop_open_browser_window(
    app: AppHandle,
    webview: tauri::WebviewWindow,
    session_id: String,
    title: String,
) -> Result<(), String> {
    let label = browser_window_label(&session_id).ok_or_else(|| REFUSED.to_owned())?;
    let caller = webview
        .url()
        .map_err(|_| "Nessie Desktop could not read the calling window's address.".to_owned())?;
    let url = browser_window_url(&caller, &session_id)?;
    if raise_existing(&app, &label) {
        return Ok(());
    }

    let position = webview.current_monitor().ok().flatten().and_then(|monitor| {
        let area = monitor.work_area();
        corner_position(
            (
                f64::from(area.position.x),
                f64::from(area.position.y),
                f64::from(area.size.width),
                f64::from(area.size.height),
            ),
            monitor.scale_factor(),
        )
    });
    let main = main_window_config(&app)?;
    let config = browser_window_config(&main, label, url, &title, position);
    let window = build_from_config(&app, &config, &caller, "Nessie Desktop could not open the browser window")?;
    let notify = app.clone();
    let session_id = session_id.to_ascii_lowercase();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = notify.emit(CLOSED_EVENT, serde_json::json!({ "sessionId": session_id }));
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        browser_window_config, browser_window_label, browser_window_url, corner_position,
        is_session_id, window_title, HEIGHT, MIN_HEIGHT, MIN_WIDTH, WIDTH,
    };
    use tauri::utils::config::WindowConfig;
    use tauri::Url;

    const SESSION: &str = "9f8c1d2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f";

    fn main_window(source: &str) -> WindowConfig {
        let config: serde_json::Value = serde_json::from_str(source).unwrap();
        let window = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == serde_json::json!("main"))
            .unwrap()
            .clone();
        serde_json::from_value(window).unwrap()
    }

    #[test]
    fn the_command_that_builds_a_window_stays_async() {
        assert!(include_str!("browser_window.rs").contains("pub async fn desktop_open_browser_window"));
    }

    #[test]
    fn names_only_a_session_id() {
        assert!(is_session_id(SESSION));
        assert!(!is_session_id(""));
        assert!(!is_session_id("../../documents/s/p"));
        assert!(!is_session_id("9f8c1d2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f/x"));
        assert!(!is_session_id("9f8c1d2e04b5a-4c6d-8e9f-0a1b2c3d4e5f"));
        assert!(!is_session_id("zf8c1d2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f"));
    }

    #[test]
    fn one_window_per_browser() {
        assert_eq!(browser_window_label(SESSION), Some(format!("browser-{SESSION}")));
        assert_eq!(
            browser_window_label(&SESSION.to_ascii_uppercase()),
            browser_window_label(SESSION),
        );
        assert_eq!(browser_window_label("page_42"), None);
    }

    #[test]
    fn builds_the_browser_route_on_the_callers_own_origin() {
        let caller = Url::parse("https://acme.nessie.works/sales/channels/c1?thread=t#m").unwrap();
        assert_eq!(
            browser_window_url(&caller, SESSION).unwrap().as_str(),
            format!("https://acme.nessie.works/browser-window/{SESSION}"),
        );
        assert!(browser_window_url(&Url::parse("tauri://localhost/").unwrap(), SESSION).is_err());
        assert!(browser_window_url(&caller, "..").is_err());
    }

    #[test]
    fn opens_in_the_corner_of_the_working_area() {
        // A 2560×1440 working area at 2× from (0, 25): the menu bar's height.
        let (x, y) = corner_position((0.0, 50.0, 2560.0, 2830.0), 2.0).unwrap();
        assert_eq!((x, y), (1280.0 - WIDTH - 24.0, 1440.0 - HEIGHT - 24.0));
        assert_eq!(corner_position((0.0, 0.0, 0.0, 0.0), 1.0), None);
        // A screen narrower than the window keeps the window on the screen.
        let (narrow_x, _) = corner_position((100.0, 0.0, 300.0, 900.0), 1.0).unwrap();
        assert_eq!(narrow_x, 100.0);
    }

    #[test]
    fn floats_above_other_windows_in_the_main_windows_frame() {
        for source in [
            include_str!("../tauri.conf.json"),
            include_str!("../tauri.macos.conf.json"),
            include_str!("../tauri.windows.conf.json"),
            include_str!("../tauri.linux.conf.json"),
        ] {
            let main = main_window(source);
            let window = browser_window_config(
                &main,
                format!("browser-{SESSION}"),
                Url::parse("https://app.nessie.works/browser-window/x").unwrap(),
                "Ada’s browser",
                Some((10.0, 20.0)),
            );
            assert!(window.always_on_top);
            assert!(window.create);
            assert_eq!((window.width, window.height), (WIDTH, HEIGHT));
            assert_eq!((window.min_width, window.min_height), (Some(MIN_WIDTH), Some(MIN_HEIGHT)));
            assert_eq!((window.x, window.y), (Some(10.0), Some(20.0)));
            assert_eq!(window.decorations, main.decorations);
            assert_eq!(window.title_bar_style, main.title_bar_style);
            assert_eq!(window.hidden_title, main.hidden_title);
            assert_eq!(window.title, "Ada’s browser — Nessie");
        }
    }

    #[test]
    fn names_the_window_even_without_a_title() {
        assert_eq!(window_title("  "), "Nessie");
        assert_eq!(window_title("two\nlines"), "two lines — Nessie");
    }
}
