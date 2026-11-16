//! Preserve macOS's standard application menus and add Nessie > Tools > Dictation.
#[cfg(target_os = "macos")]
use tauri::{
    menu::{Menu, MenuItem, Submenu},
    Manager,
};

#[cfg(target_os = "macos")]
pub fn install(app: &tauri::AppHandle) -> tauri::Result<()> {
    let menu = Menu::default(app)?;
    let dictation = MenuItem::with_id(app, "nessie-dictation", "Dictation", true, None::<&str>)?;
    let tools = Submenu::with_id_and_items(app, "nessie-tools", "Tools", true, &[&dictation])?;
    let items = menu.items()?;
    let application = items
        .first()
        .and_then(|item| item.as_submenu())
        .ok_or_else(|| std::io::Error::other("missing macOS application menu"))?;
    application.insert(&tools, 2)?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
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
    #[cfg(target_os = "macos")]
    {
        let menu = app.menu().ok_or("menu")?;
        let application = menu
            .items()
            .map_err(|_| "menu")?
            .into_iter()
            .find_map(|item| item.as_submenu().cloned())
            .ok_or("menu")?;
        let tools = application.get(&"nessie-tools").ok_or("menu")?;
        let tools = tools.as_submenu().ok_or("menu")?;
        tools
            .set_text(crate::native_i18n::text(&language, "tools"))
            .map_err(|_| "menu")?;
        let dictation = tools.get(&"nessie-dictation").ok_or("menu")?;
        dictation
            .as_menuitem()
            .ok_or("menu")?
            .set_text(crate::native_i18n::text(&language, "dictation"))
            .map_err(|_| "menu")?;
        *app.state::<MenuLanguage>().0.lock().map_err(|_| "menu")? = language;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, language);
    Ok(())
}
