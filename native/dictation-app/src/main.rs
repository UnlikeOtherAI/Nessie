#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[path = "../../dictation/desktop/mod.rs"]
mod controller;
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_uri_scheme_protocol("dictation", controller::protocol)
        .manage(controller::NativeDictation::standalone())
        .invoke_handler(tauri::generate_handler![controller::dictation_local])
        .setup(|app| {
            #[cfg(debug_assertions)]
            eprintln!("dictation startup: initialize controller");
            controller::initialize(app.handle());
            #[cfg(debug_assertions)]
            eprintln!("dictation startup: create window");
            controller::show(app.handle(), true).map_err(std::io::Error::other)?;
            #[cfg(debug_assertions)]
            eprintln!("dictation startup: window ready");
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Nessie Dictation could not start");
}
