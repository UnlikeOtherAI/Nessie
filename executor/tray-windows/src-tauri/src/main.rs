// A tray application must never flash a console window at login.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

//! `nessie-executor-tray.exe` — the Nessie Executor's control surface beside the
//! Windows clock.
//!
//! Right-click gives the menu; left-click opens the shared executor console.
//! New connections run in this user's session; existing service connections
//! use the authenticated control pipe. The CLI owns all keys and local policy.
//!
//! It has one other mode, which it invokes on itself: `--grant-workspace <path>`
//! is the elevated half of pairing.
//!
//! Everything except the Win32 modules also compiles and runs its tests on a
//! non-Windows host, deliberately: the menu ids, the invitation parser, the
//! icon state machine and the pipe protocol's decoding are where the behaviour
//! lives, and a check that only ever runs on the release machine is a check
//! nobody runs. On such a host the pipe and the grant are stubs, so the
//! protocol's own error texts go unused — hence the one allow below, scoped to
//! that build alone and never applied to the shipped binary.
#![cfg_attr(not(windows), allow(dead_code))]

mod commands;
mod console_commands;
mod grant;
mod menu;
mod nessie_desktop;
mod notification;
mod pairing_origin;
mod pairing_code;
mod pipe_client;
#[cfg(windows)]
mod registry;
mod restart_setting;
mod service_identity;
mod state;
mod user_connections;
mod user_runtime;

use std::{sync::atomic::{AtomicBool, Ordering}, time::Duration};

use tauri::{
    image::Image,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter,
};

use menu::{parse_menu_id, MenuAction};
use state::{tray_state, ServiceView};

const COMPONENT: nessie_executor_telemetry::Component =
    nessie_executor_telemetry::Component::WindowsTray;

fn fault(stage: &'static str, code: &'static str, os_code: Option<i32>) {
    nessie_executor_telemetry::capture_fault(COMPONENT, stage, code, os_code);
}

fn tray_update<T>(stage: &'static str, outcome: tauri::Result<T>) -> Option<T> {
    outcome.map_err(|_| fault(stage, "tray_update_failed", None)).ok()
}

fn dispatch<T>(stage: &'static str, outcome: tauri::Result<T>) {
    if outcome.is_err() {
        fault(stage, "tray_dispatch_failed", None);
    }
}

static QUITTING: AtomicBool = AtomicBool::new(false);

const TRAY_ID: &str = "nessie-executor";

/// How often the tray asks the service what is true. Short enough that starting
/// a daemon turns the icon green while the person is still looking at it, long
/// enough to cost nothing.
const POLL_INTERVAL: Duration = Duration::from_secs(3);

fn apply(app: &AppHandle, view: &ServiceView) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    if let Some(icon) = tray_update("icon_decode", Image::from_bytes(tray_state(view).icon_bytes())) {
        tray_update("icon_update", tray.set_icon(Some(icon)));
    }
    tray_update("tooltip_update", tray.set_tooltip(Some(state::header_label(view))));
    if let Some(menu) = tray_update("menu_build", menu::build(app, view)) {
        tray_update("menu_update", tray.set_menu(Some(menu)));
    }
}

/// The poll runs off the main thread and the tray is updated on it: menus are a
/// main-thread object on Windows.
fn start_polling(app: AppHandle) {
    std::thread::spawn(move || {
        while !QUITTING.load(Ordering::SeqCst) {
            user_connections::restart_stopped();
            refresh(&app);
            std::thread::sleep(POLL_INTERVAL);
        }
    });
}

fn refresh(app: &AppHandle) {
    if QUITTING.load(Ordering::SeqCst) { return; }
    let view = commands::view();
    if QUITTING.load(Ordering::SeqCst) { return; }
    let handle = app.clone();
    let outcome = app.run_on_main_thread(move || {
        if !QUITTING.load(Ordering::SeqCst) { apply(&handle, &view); }
    });
    if !QUITTING.load(Ordering::SeqCst) { dispatch("tray_refresh", outcome); }
}

fn refresh_now(app: &AppHandle) {
    if QUITTING.load(Ordering::SeqCst) { return; }
    let app = app.clone();
    std::thread::spawn(move || refresh(&app));
}

/// Menu clicks arrive on the main thread, and every one of these actions opens
/// a modal dialog, so each is handed to the async runtime rather than blocking
/// the thread that has to draw it.
fn handle_menu(app: &AppHandle, id: &str) {
    match parse_menu_id(id) {
        MenuAction::Start(executor_id) => spawn_action(app, "Start Nessie executor", {
            let app = app.clone();
            async move { commands::start(app, executor_id).await.map(|_| ()) }
        }),
        MenuAction::Stop(executor_id) => spawn_action(app, "Stop Nessie executor", {
            let app = app.clone();
            async move { commands::stop(app, executor_id).await.map(|_| ()) }
        }),
        // The three surfaces this app exists for. They always open the status
        // window and select their section, even unpaired, because a hidden
        // capability is a capability nobody can find.
        MenuAction::Settings => {
            commands::show_status(app);
            dispatch("section_event", app.emit_to("status", "tray://section/settings", ()));
        }
        MenuAction::Reach => {
            commands::show_status(app);
            dispatch("section_event", app.emit_to("status", "tray://section/reach", ()));
        }
        MenuAction::Tools => {
            commands::show_status(app);
            dispatch("section_event", app.emit_to("status", "tray://section/tools", ()));
        }
        // Pairing needs a text field, so it opens the status window on its pair
        // form rather than trying to be a dialog.
        MenuAction::Pair => {
            commands::show_status(app);
            dispatch("section_event", app.emit_to("status", "tray://pair", ()));
        }
        MenuAction::OpenNessie => report(
            app,
            "Open Nessie",
            commands::open_nessie(app, pairing_origin::NESSIE_PRESET_ORIGIN),
        ),
        MenuAction::OpenLogs => report(app, "Open logs folder", commands::open_logs(app)),
        // Closing this process's liveness pipes stops its user-session daemons.
        // The independent Windows service retains its own connections.
        MenuAction::Quit => {
            QUITTING.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        MenuAction::Unknown => {}
    }
}

fn spawn_action(
    app: &AppHandle,
    title: &'static str,
    action: impl std::future::Future<Output = Result<(), String>> + Send + 'static,
) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = action.await;
        report(&app, title, outcome);
        refresh_now(&app);
    });
}

fn report(app: &AppHandle, title: &'static str, outcome: Result<(), String>) {
    if let Err(reason) = outcome {
        commands::notify(app, title, reason);
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let view = ServiceView::Unreachable { reason: "checking…".to_owned() };
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(tray_state(&view).icon_bytes())?)
        .tooltip(state::header_label(&view))
        .menu(&menu::build(app, &view)?)
        // Without this, a left-click opens the menu and the status window is
        // unreachable.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| handle_menu(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left, button_state: MouseButtonState::Up, ..
            } = event
            {
                commands::show_status(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn main() -> std::process::ExitCode {
    let _telemetry = nessie_executor_telemetry::init(COMPONENT, env!("CARGO_PKG_VERSION"));
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    if let [switch, path] = arguments.as_slice() {
        if switch == grant::GRANT_SWITCH {
            // The elevated half of pairing: grant one directory, record this
            // account, exit. It shows no window and never becomes the tray.
            if let Err(reason) = grant::grant_workspace(std::path::Path::new(path)) {
                eprintln!("{reason}");
                return std::process::ExitCode::FAILURE;
            }
            return std::process::ExitCode::SUCCESS;
        }
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            console_commands::executor_console_describe,
            console_commands::executor_configure,
            console_commands::executor_autostart,
            console_commands::executor_set_autostart,
            console_commands::executor_auto_restart,
            console_commands::executor_set_auto_restart,
            console_commands::executor_copy_code,
            console_commands::executor_remove,
            commands::executor_choose_folder,
            commands::executor_hide_status,
            commands::executor_open_logs,
            commands::executor_open_nessie,
            commands::executor_pairing_backends,
            pairing_code::executor_pairing_start,
            pairing_code::executor_pairing_status,
            pairing_code::executor_pairing_confirm,
            pairing_code::executor_pairing_cancel,
            commands::executor_reconnect,
            commands::executor_set_running,
            commands::executor_start,
            commands::executor_stop,
            commands::executor_view,
            notification::executor_notify,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            build_tray(&handle)?;
            user_connections::start_paired();
            start_polling(handle);
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(error) => {
            fault("tauri_build", "startup_failed", None);
            eprintln!("the Nessie Executor tray could not start: {error}");
            return std::process::ExitCode::FAILURE;
        }
    };
    app.run(|_, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
            QUITTING.store(true, Ordering::SeqCst);
        }
        if matches!(event, tauri::RunEvent::Exit) {
            nessie_executor_telemetry::flush();
        }
    });
    std::process::ExitCode::SUCCESS
}
