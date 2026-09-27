//! Commands reachable only from the bundled, local executor console.
use tauri::AppHandle;
use crate::{pipe_client::{call, ServiceResponse}, state::ServiceView};

fn describe(executor_id: &str) -> Result<serde_json::Value, String> {
    match call(&serde_json::json!({ "command": "describe", "executorId": executor_id }))? {
        ServiceResponse::Describe(value) => Ok(value),
        _ => Err("The executor could not describe this connection.".into()),
    }
}

#[tauri::command]
pub async fn executor_console_describe(executor_id: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || describe(&executor_id)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn executor_configure(
    _app: AppHandle, executor_id: String, configuration_input: serde_json::Value,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let current = describe(&executor_id)?;
        // Only legacy service connections need an explicit service-account ACL.
        if !crate::user_connections::owns(&executor_id) {
        if configuration_input.get("terminalProgram").is_some() {
            return Err("Interactive programs need a user-session connection. Add a team in this app first.".into());
        }
        if let Some(folders) = configuration_input.get("workspaceFolders").and_then(|v| v.as_array()) {
            for folder in folders {
                if let Some(path) = folder.get("path").and_then(|v| v.as_str()) {
                    let existed = current["reach"]["folders"].as_array().is_some_and(|old| {
                        old.iter().any(|entry| entry["path"].as_str() == Some(path))
                    });
                    if !existed { crate::grant::request_workspace_grant(std::path::Path::new(path))?; }
                }
            }
        }
        }
        call(&serde_json::json!({ "command": "configureInput", "executorId": executor_id,
            "configurationInput": configuration_input }))?;
        describe(&executor_id)
    }).await.map_err(|error| error.to_string())?
}

/// Removes one team's connection from this computer after the console's own
/// confirmation. Only a connection this computer lists can be removed; the
/// route (this app's session or the service) follows who owns it, and the
/// answer says whether Nessie heard the sign-off.
fn remove(executor_id: &str) -> Result<serde_json::Value, String> {
    let listed = match crate::commands::view() {
        ServiceView::Reachable { executors } => executors.iter().any(|executor| executor.executor_id == executor_id),
        ServiceView::Unreachable { reason } => return Err(reason),
    };
    if !listed { return Err("This team is not paired on this computer.".into()); }
    match call(&serde_json::json!({ "command": "remove", "executorId": executor_id }))? {
        ServiceResponse::Removed { signed_off } => Ok(serde_json::json!({ "signedOff": signed_off })),
        _ => Err("The executor answered the removal in a shape this app does not understand.".into()),
    }
}

#[tauri::command]
pub async fn executor_remove(executor_id: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || remove(&executor_id)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn executor_autostart() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "enabled": autostart::enabled()?,
        "note": "This app and its team connections start when you sign in. Existing service connections run separately." }))
}

#[tauri::command]
pub fn executor_set_autostart(enabled: bool) -> Result<(), String> { autostart::set(enabled) }

#[tauri::command]
pub fn executor_copy_code(code: String) -> Result<(), String> {
    if code.len() != 8 || !code.bytes().all(|digit| digit.is_ascii_digit()) { return Err("Invalid pairing code.".into()); }
    #[cfg(windows)]
    {
        use std::io::Write;
        use std::os::windows::process::CommandExt;
        let mut process = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", "$input | Set-Clipboard"])
            .creation_flags(0x08000000).stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null())
            .spawn().map_err(|_| "Could not copy the code.".to_owned())?;
        process.stdin.take().ok_or("Could not copy the code.")?.write_all(code.as_bytes()).map_err(|e| e.to_string())?;
        if !process.wait().map_err(|e| e.to_string())?.success() { return Err("Could not copy the code.".into()); }
        Ok(())
    }
    #[cfg(not(windows))]
    Err("This is the Windows executor console.".into())
}

#[cfg(windows)]
mod autostart {
    use windows_sys::Win32::System::Registry::HKEY_CURRENT_USER;
    use crate::registry;
    const KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const NAME: &str = "NessieExecutorTray";
    fn launch() -> Result<String, String> {
        Ok(format!("\"{}\"", std::env::current_exe().map_err(|e| e.to_string())?.display()))
    }
    pub fn enabled() -> Result<bool, String> {
        let value = registry::read_string(HKEY_CURRENT_USER, KEY, Some(NAME))
            .map_err(|_| "Could not read the Windows login setting.".to_owned())?;
        let launch = launch()?;
        Ok(value.is_some_and(|value| value == launch))
    }
    pub fn set(enabled: bool) -> Result<(), String> {
        let outcome = if enabled { registry::write_string(HKEY_CURRENT_USER, KEY, Some(NAME), &launch()?) }
            else { registry::delete_value(HKEY_CURRENT_USER, KEY, NAME) };
        outcome.map_err(|_| "Could not change the Windows login setting.".to_owned())
    }
}

#[cfg(not(windows))]
mod autostart {
    pub fn enabled() -> Result<bool, String> { Err("Windows only.".into()) }
    pub fn set(_: bool) -> Result<(), String> { Err("Windows only.".into()) }
}
