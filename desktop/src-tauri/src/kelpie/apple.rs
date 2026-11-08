use super::KelpieState;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_void};
use std::sync::{mpsc, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewWindow};

static APP: OnceLock<AppHandle> = OnceLock::new();

#[link(name = "NessieKelpie", kind = "framework")]
extern "C" {
    fn nessie_kelpie_prepare(nonce: *const c_char, emit: extern "C" fn(*const c_char)) -> i32;
    fn nessie_kelpie_receive(
        json: *const c_char,
        context: *mut c_void,
        complete: extern "C" fn(*mut c_void, i32),
    );
    fn nessie_kelpie_retire();
}

extern "C" fn emit(json: *const c_char) {
    if json.is_null() {
        return;
    }
    // This pointer exists only for the duration of the trusted Swift callback.
    let Ok(text) = (unsafe { CStr::from_ptr(json) }).to_str() else {
        return;
    };
    if text.len() > 2048 {
        return;
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return;
    };
    let Some(app) = APP.get() else {
        return;
    };
    super::emit_request(app, value);
}

pub fn prepare(window: WebviewWindow, nonce: String) {
    let app = window.app_handle().clone();
    let _ = APP.set(app.clone());
    let runner = app.clone();
    let _ = runner.run_on_main_thread(move || {
        let state = app.state::<KelpieState>();
        if state
            .binding
            .lock()
            .ok()
            .and_then(|binding| binding.clone())
            .as_deref()
            != Some(&nonce)
        {
            return;
        }
        let Ok(c_nonce) = CString::new(nonce.as_bytes()) else {
            return;
        };
        let status = unsafe { nessie_kelpie_prepare(c_nonce.as_ptr(), emit) };
        if status != 0 {
            return;
        }
        super::advertise(&window, &nonce);
    });
}

extern "C" fn complete(context: *mut c_void, status: i32) {
    if context.is_null() {
        return;
    }
    // Swift invokes this exactly once, including its bounded deadline path.
    let sender = unsafe { Box::from_raw(context as *mut mpsc::Sender<i32>) };
    let _ = sender.send(status);
}

pub async fn receive(app: &AppHandle, data: String, nonce: String) -> Result<(), String> {
    let json = CString::new(data).map_err(|_| "Invalid native browser message")?;
    let (sender, receiver) = mpsc::channel::<i32>();
    let context = Box::into_raw(Box::new(sender)) as usize;
    let authority = app.clone();
    if app
        .run_on_main_thread(move || {
            let state = authority.state::<KelpieState>();
            let current = state
                .binding
                .lock()
                .ok()
                .and_then(|binding| binding.clone());
            let allowed = authority.get_webview_window("main").is_some_and(|window| {
                window
                    .url()
                    .map(|url| {
                        super::authorizes_document(
                            window.label(),
                            &url,
                            &state.origin,
                            current.as_deref(),
                            Some(&nonce),
                        )
                    })
                    .unwrap_or(false)
            });
            if !allowed {
                complete(context as *mut c_void, 401);
                return;
            }
            unsafe {
                nessie_kelpie_receive(json.as_ptr(), context as *mut c_void, complete);
            }
        })
        .is_err()
    {
        unsafe {
            drop(Box::from_raw(context as *mut mpsc::Sender<i32>));
        }
        return Err("Native browser main thread is unavailable".into());
    }
    let status = tauri::async_runtime::spawn_blocking(move || {
        receiver.recv_timeout(Duration::from_secs(25))
    })
    .await
    .map_err(|_| "Native browser task failed")?
    .map_err(|_| "Native browser timed out")?;
    if status == 0 {
        Ok(())
    } else {
        Err(format!("Native browser request failed ({status})"))
    }
}

pub fn retire(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| unsafe {
        nessie_kelpie_retire();
    });
}
