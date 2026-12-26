//! Local-inference re-exports of the shared desktop caller guard.

use tauri::WebviewWindow;

pub(super) use crate::caller::{configured_api_origin, configured_desktop_origin};

pub(crate) fn require_local_inference_caller(webview: &WebviewWindow) -> Result<(), String> {
    crate::caller::require_main_admin_caller(webview)
}
