mod child;
mod job;
pub use child::Helper;

use super::{advertise, KelpieState};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, WebviewWindow};

fn executable(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .resource_dir()
        .map_err(|_| "Native browser resources unavailable")?
        .join("kelpie");
    let pin = option_env!("NESSIE_DESKTOP_WINDOWS_SIGNER_EKU");
    for name in ["nessie_kelpie.exe", "nessie_kelpie.dll", "chrome_elf.dll"] {
        let path = directory.join(name);
        nessie_windows_provenance::decide_release_signature(
            pin,
            nessie_windows_provenance::collect_signature_facts(&path),
        )
        .map_err(|_| "Native browser release could not be verified")?;
    }
    Ok(directory.join("nessie_kelpie.exe"))
}

pub fn prepare(window: WebviewWindow, nonce: String) {
    tauri::async_runtime::spawn_blocking(move || {
        if executable(window.app_handle()).is_err() {
            return;
        }
        let app = window.app_handle().clone();
        let _ = app.run_on_main_thread(move || advertise(&window, &nonce));
    });
}

pub async fn receive(app: &AppHandle, data: String, nonce: String) -> Result<(), String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let value: serde_json::Value =
            serde_json::from_str(&data).map_err(|_| "Invalid browser message")?;
        let action = value
            .get("action")
            .and_then(|value| value.as_str())
            .ok_or("Invalid browser action")?;
        if action == "retire" {
            retire(&app);
            return Ok(());
        }
        let state = app.state::<KelpieState>();
        if state
            .binding
            .lock()
            .ok()
            .and_then(|value| value.clone())
            .as_deref()
            != Some(&nonce)
        {
            return Err("Native browser document changed".into());
        }
        let subject = value
            .pointer("/grant/subject")
            .and_then(|value| value.as_str());
        let fence = value
            .pointer("/grant/session")
            .and_then(|value| value.as_str());
        let helper = {
            let mut current = state
                .helper
                .lock()
                .map_err(|_| "Native browser state unavailable")?;
            if current.as_ref().is_some_and(|helper| {
                helper.nonce != nonce || (action == "open" && subject != Some(&helper.subject))
            }) {
                if let Some(previous) = current.take() {
                    previous.stop();
                }
            }
            if current.is_none() {
                if action != "open" {
                    return Err("Native browser is closed".into());
                }
                let subject = subject
                    .filter(|value| !value.is_empty() && value.len() <= 256)
                    .ok_or("Invalid browser owner")?;
                let fence = fence
                    .filter(|value| value.len() == 64)
                    .ok_or("Invalid browser session")?;
                let path = executable(&app)?;
                *current = Some(Helper::spawn(
                    app.clone(),
                    &path,
                    nonce.clone(),
                    subject.to_owned(),
                    fence.to_owned(),
                )?);
            }
            current
                .as_ref()
                .ok_or("Native browser unavailable")?
                .clone()
        };
        if state
            .binding
            .lock()
            .ok()
            .and_then(|value| value.clone())
            .as_deref()
            != Some(&nonce)
        {
            helper.stop();
            return Err("Native browser document changed".into());
        }
        helper.request(value)
    })
    .await
    .map_err(|_| "Native browser task failed".to_owned())?
}

pub fn retire(app: &AppHandle) {
    let state = app.state::<KelpieState>();
    let current = state.helper.lock().ok().and_then(|mut value| value.take());
    if let Some(current) = current {
        // Pipe writes and the graceful CEF close never block the containing window's UI thread.
        tauri::async_runtime::spawn_blocking(move || current.stop());
    }
}
