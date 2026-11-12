mod child;
mod job;
pub use child::Helper;

use super::{advertise, KelpieState};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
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
    let mut value: serde_json::Value =
        serde_json::from_str(&data).map_err(|_| "Invalid browser message")?;
    if value.get("action").and_then(|value| value.as_str()) == Some("retire") {
        if !super::document_is_current(app, &nonce) {
            return Err("Native browser document changed".into());
        }
        retire_nonce(app, Some(&nonce));
        return Ok(());
    }
    if !super::document_is_current(app, &nonce) {
        return Err("Native browser document changed".into());
    }
    let action = value
        .get("action")
        .and_then(|value| value.as_str())
        .ok_or("Invalid browser action")?;
    if !matches!(
        action,
        "open" | "openLocal" | "session" | "authorize" | "reject" | "deauthorize"
    ) {
        return Err("Invalid browser action".into());
    }
    let state = app.state::<KelpieState>();
    let generation = state.generation.load(Ordering::SeqCst);
    let authority = state.authority.ingress(action == "deauthorize");
    // This field is native-owned; a page cannot choose a generation.
    value["authorityGeneration"] = authority.into();
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let action = value
            .get("action")
            .and_then(|value| value.as_str())
            .ok_or("Invalid browser action")?;
        if !super::document_is_current(&app, &nonce) {
            return Err("Native browser document changed".into());
        }
        let state = app.state::<KelpieState>();
        let opening = matches!(action, "open" | "openLocal");
        let local = action == "openLocal";
        let subject = value
            .pointer(if local {
                "/profile/subject"
            } else {
                "/grant/subject"
            })
            .and_then(|value| value.as_str());
        let fence = value
            .pointer(if local {
                "/profile/session"
            } else {
                "/grant/session"
            })
            .and_then(|value| value.as_str());
        let helper = {
            let mut current = state
                .helper
                .lock()
                .map_err(|_| "Native browser state unavailable")?;
            // A queued Open from an older retirement must never stop a newer helper.
            if state.generation.load(Ordering::SeqCst) != generation {
                return Err("Native browser document changed".into());
            }
            if !state.authority.is_current(authority) {
                return Err("Native browser authorization changed".into());
            }
            if current.as_ref().is_some_and(|helper| {
                helper.is_stopped()
                    || helper.generation != generation
                    || helper.nonce != nonce
                    || (opening && subject != Some(&helper.subject))
            }) {
                if let Some(previous) = current.take() {
                    previous.stop();
                    previous.wait_for_exit()?;
                }
            }
            if current.is_none() {
                if action == "deauthorize" {
                    return Ok(());
                }
                if !opening {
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
                    generation,
                    local,
                )?);
            }
            current
                .as_ref()
                .ok_or("Native browser unavailable")?
                .clone()
        };
        if !super::document_is_current(&app, &nonce)
            || state.generation.load(Ordering::SeqCst) != generation
        {
            helper.stop();
            return Err("Native browser document changed".into());
        }
        if !state.authority.is_current(authority) {
            return Err("Native browser authorization changed".into());
        }
        helper.request(value)
    })
    .await
    .map_err(|_| "Native browser task failed".to_owned())?
}

pub fn retire(app: &AppHandle) {
    retire_nonce(app, None);
}

fn retire_nonce(app: &AppHandle, nonce: Option<&str>) {
    if nonce.is_some_and(|nonce| !super::document_is_current(app, nonce)) {
        return;
    }
    app.state::<KelpieState>().authority.ingress(true);
    let generation = app
        .state::<KelpieState>()
        .generation
        .fetch_add(1, Ordering::SeqCst)
        + 1;
    let app = app.clone();
    let nonce = nonce.map(str::to_owned);
    // Navigation/Close never waits for signature checks, process startup or CEF shutdown on the UI thread.
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<KelpieState>();
        let current = state.helper.lock().ok().and_then(|value| {
            if value.as_ref().is_none_or(|helper| {
                helper.generation >= generation
                    || nonce.as_ref().is_some_and(|nonce| helper.nonce != *nonce)
            }) {
                return None;
            }
            value.clone()
        });
        if let Some(current) = current {
            current.stop();
            let _ = current.wait_for_exit();
            if let Ok(mut value) = state.helper.lock() {
                if value
                    .as_ref()
                    .is_some_and(|helper| std::sync::Arc::ptr_eq(helper, &current))
                {
                    *value = None;
                }
            }
        }
    });
}
