//! Nessie commands in the standard macOS menu bar.
#[cfg(target_os = "macos")]
use tauri::{
    image::Image,
    menu::{IconMenuItem, Menu, MenuItem, Submenu, WINDOW_SUBMENU_ID},
    Emitter, EventTarget, Manager,
};

#[cfg(target_os = "macos")]
const MAIL_MENU_ID: &str = "nessie-mail";
#[cfg(target_os = "macos")]
const MAIL_MENU_EVENT: &str = "nessie:mail-menu-command";

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "snake_case")]
enum MailCommand {
    NewEmail,
    Reply,
    ReplyAll,
    Forward,
    Archive,
    MarkUnread,
    Flag,
}

#[cfg(target_os = "macos")]
#[derive(Clone, serde::Serialize)]
struct MailMenuCommand {
    command: MailCommand,
}

#[cfg(target_os = "macos")]
const MAIL_ITEMS: [(MailCommand, &str, &str); 7] = [
    (
        MailCommand::NewEmail,
        "nessie-mail-new-email",
        "CmdOrCtrl+N",
    ),
    // The webview's reload shortcut accepts both plain and Shift-modified R.
    (MailCommand::Reply, "nessie-mail-reply", "CmdOrCtrl+Alt+R"),
    (
        MailCommand::ReplyAll,
        "nessie-mail-reply-all",
        "CmdOrCtrl+Alt+Shift+R",
    ),
    (
        MailCommand::Forward,
        "nessie-mail-forward",
        "CmdOrCtrl+Shift+F",
    ),
    (MailCommand::Archive, "nessie-mail-archive", "CmdOrCtrl+E"),
    (
        MailCommand::MarkUnread,
        "nessie-mail-mark-unread",
        "CmdOrCtrl+Shift+U",
    ),
    (MailCommand::Flag, "nessie-mail-flag", "CmdOrCtrl+Shift+L"),
];

#[cfg(target_os = "macos")]
pub fn install(app: &tauri::AppHandle) -> tauri::Result<()> {
    let menu = Menu::default(app)?;
    let dictation = IconMenuItem::with_id(
        app,
        "nessie-dictation",
        crate::native_i18n::text("en-GB", "dictation"),
        true,
        Some(Image::from_bytes(include_bytes!(
            "../icons/menu-dictation.png"
        ))?),
        None::<&str>,
    )?;
    let browser = IconMenuItem::with_id(
        app,
        "nessie-open-browser",
        crate::native_i18n::text("en-GB", "openBrowser"),
        true,
        Some(Image::from_bytes(include_bytes!("../../../vendor/kelpie/apps/macos/Kelpie/Assets.xcassets/AppIcon.appiconset/icon-16@2x.png"))?),
        None::<&str>,
    )?;
    let tools =
        Submenu::with_id_and_items(app, "nessie-tools", "Tools", true, &[&dictation, &browser])?;
    let items = menu.items()?;
    let application = items
        .first()
        .and_then(|item| item.as_submenu())
        .ok_or_else(|| std::io::Error::other("missing macOS application menu"))?;
    application.insert(&tools, 2)?;
    let (window_index, window_menu) = items
        .iter()
        .enumerate()
        .find(|(_, item)| item.id().as_ref() == WINDOW_SUBMENU_ID)
        .and_then(|(index, item)| item.as_submenu().map(|submenu| (index, submenu)))
        .ok_or_else(|| std::io::Error::other("missing macOS Window menu"))?;
    window_menu.prepend(&browser)?;
    let mail = Submenu::with_id(
        app,
        MAIL_MENU_ID,
        crate::native_i18n::text("en-GB", MAIL_MENU_ID),
        true,
    )?;
    for (_, id, shortcut) in MAIL_ITEMS {
        mail.append(&MenuItem::with_id(
            app,
            id,
            crate::native_i18n::text("en-GB", id),
            true,
            Some(shortcut),
        )?)?;
    }
    menu.insert(&mail, window_index)?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if let Some((command, _, _)) = MAIL_ITEMS
            .into_iter()
            .find(|(_, id, _)| *id == event.id().as_ref())
        {
            if app
                .get_webview_window("main")
                .is_some_and(|window| window.is_focused().unwrap_or(false))
            {
                let _ = app.emit_to(
                    EventTarget::webview_window("main"),
                    MAIL_MENU_EVENT,
                    MailMenuCommand { command },
                );
            }
            return;
        }
        if event.id().as_ref() == "nessie-open-browser" {
            let language = app.state::<MenuLanguage>().0.lock().unwrap().clone();
            let failure = crate::native_i18n::text(&language, "openBrowserFailed");
            if crate::kelpie::open_from_menu(app, &failure).is_err() {
                use tauri_plugin_dialog::DialogExt;
                app.dialog()
                    .message(failure)
                    .title("Nessie")
                    .kind(tauri_plugin_dialog::MessageDialogKind::Error)
                    .show(|_| {});
            }
            return;
        }
        if event.id().as_ref() != "nessie-dictation" {
            return;
        }
        if crate::dictation_native::show(app, true).is_err() {
            use tauri_plugin_dialog::DialogExt;
            let language = app.state::<MenuLanguage>().0.lock().unwrap().clone();
            app.dialog()
                .message(crate::native_i18n::text(&language, "dictationOpenFailed"))
                .title("Nessie Dictation")
                .kind(tauri_plugin_dialog::MessageDialogKind::Error)
                .show(|_| {});
        }
    });
    Ok(())
}

#[cfg(target_os = "macos")]
#[derive(Default)]
pub struct MenuLanguage(pub std::sync::Mutex<String>);

/// The existing locale publication keeps native menu labels in the app's language.
#[tauri::command]
pub fn desktop_set_menu_language(
    app: tauri::AppHandle,
    webview: tauri::WebviewWindow,
    language: String,
) -> Result<(), String> {
    crate::local_inference::require_local_inference_caller(&webview)?;
    // Refusals raised below any command are said in this language on every platform.
    crate::native_i18n::remember_reader(&language);
    #[cfg(target_os = "macos")]
    {
        let menu = app.menu().ok_or("menu")?;
        let application = menu
            .items()
            .map_err(|_| "menu")?
            .into_iter()
            .find_map(|item| item.as_submenu().cloned())
            .ok_or("menu")?;
        let tools = application.get("nessie-tools").ok_or("menu")?;
        let tools = tools.as_submenu().ok_or("menu")?;
        tools
            .set_text(crate::native_i18n::text(&language, "tools"))
            .map_err(|_| "menu")?;
        for (id, key) in [
            ("nessie-dictation", "dictation"),
            ("nessie-open-browser", "openBrowser"),
        ] {
            tools
                .get(id)
                .and_then(|item| item.as_icon_menuitem().cloned())
                .ok_or("menu")?
                .set_text(crate::native_i18n::text(&language, key))
                .map_err(|_| "menu")?;
        }
        let mail = menu.get(MAIL_MENU_ID).ok_or("menu")?;
        let mail = mail.as_submenu().ok_or("menu")?;
        mail.set_text(crate::native_i18n::text(&language, MAIL_MENU_ID))
            .map_err(|_| "menu")?;
        for (_, id, _) in MAIL_ITEMS {
            mail.get(id)
                .and_then(|item| item.as_menuitem().cloned())
                .ok_or("menu")?
                .set_text(crate::native_i18n::text(&language, id))
                .map_err(|_| "menu")?;
        }
        *app.state::<MenuLanguage>().0.lock().map_err(|_| "menu")? = language;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::{MailMenuCommand, MAIL_ITEMS};
    use std::collections::HashSet;

    #[test]
    fn mail_menu_emits_the_expected_wire_commands_with_unique_shortcuts() {
        let mut shortcuts = HashSet::new();
        for (command, id, shortcut) in MAIL_ITEMS {
            let identifier = id.trim_start_matches("nessie-mail-").replace('-', "_");
            assert_eq!(
                serde_json::to_value(MailMenuCommand { command }).unwrap(),
                serde_json::json!({ "command": identifier }),
            );
            assert!(shortcuts.insert(shortcut), "{shortcut} is already in use");
            assert!(!matches!(shortcut, "CmdOrCtrl+R" | "CmdOrCtrl+Shift+R"));
        }
    }
}
