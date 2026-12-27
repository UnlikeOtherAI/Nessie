//! The direct Desktop boundary for the owner-host-only local inference lane.
//!
//! This module owns only native state: the per-installation machine key, the
//! configured Nessie origin, and the direct bridge lifecycle. It is neither an
//! HTTP proxy nor a general process launcher. Prompt bytes and private keys
//! never cross the webview boundary.

use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

mod direct_host;
mod identity;
mod origins;

use crate::native_i18n as i18n;
use crate::telemetry::{capture_fault, report_worker_error};
use direct_host::DirectHostSupervisor;
use identity::{
    identity_from_store, provision_identity, rotate_identity, MachineIdentityStore,
    PlatformMachineIdentityStore,
};
use origins::{configured_api_origin, configured_desktop_origin};
pub(crate) use origins::require_local_inference_caller;
use sentry::Level;

#[derive(Default)]
pub struct LocalInferenceState {
    supervisor: Arc<Mutex<DirectHostSupervisor>>,
}

impl LocalInferenceState {
    fn lock(&self) -> Result<MutexGuard<'_, DirectHostSupervisor>, String> {
        self.supervisor.lock().map_err(|_| {
            capture_fault("local_inference", "direct_host", "state", Level::Error);
            "Nessie Desktop local inference state is unavailable.".to_owned()
        })
    }
}

pub fn observe_direct_host(state: &LocalInferenceState) -> std::io::Result<()> {
    let supervisor = Arc::downgrade(&state.supervisor);
    thread::Builder::new()
        .name("nessie-local-host-observer".into())
        .spawn(move || loop {
            thread::sleep(Duration::from_secs(2));
            let Some(supervisor) = supervisor.upgrade() else {
                break;
            };
            let Ok(mut supervisor) = supervisor.lock() else {
                break;
            };
            supervisor.is_running();
        })?;
    Ok(())
}

fn report_identity_fault(_: &String) {
    capture_fault("local_inference", "storage", "identity", Level::Error);
}

fn confirmation_protocol_error() -> String {
    capture_fault(
        "local_inference",
        "confirmation",
        "protocol",
        Level::Warning,
    );
    "Nessie Desktop could not verify the local model confirmation.".to_owned()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalInferenceDesktopStatus {
    pub bridge: &'static str,
    pub configured_origin: String,
    pub key: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalInferenceEnrollmentMaterial {
    pub authorization_revision: u64,
    pub connection_epoch: u64,
    /// A public Ed25519 SPKI PEM. The private key stays in the protected
    /// native store and is never serialized into an IPC reply.
    pub public_key: String,
    /// Native repair does not claim to revoke the server relationship. The
    /// server must turn this into an explicit re-pair before hosting resumes.
    pub requires_reconsent: bool,
}

fn valid_identifier(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && [8, 13, 18, 23].iter().all(|index| bytes[*index] == b'-')
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| [8, 13, 18, 23].contains(&index) || byte.is_ascii_hexdigit())
}

async fn confirm_native(
    app: AppHandle,
    language: String,
    title: &str,
    message: &str,
    action: &str,
) -> Result<bool, String> {
    let title = title.to_owned();
    let message = message.to_owned();
    let action = action.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(message)
            .title(title)
            .buttons(MessageDialogButtons::OkCancelCustom(
                action,
                i18n::text(&language, "cancel"),
            ))
            .blocking_show()
    })
    .await
    .inspect_err(|error| {
        report_worker_error(error, "local_inference", "confirmation", "dialog_join")
    })
    .map_err(|_| "Nessie Desktop could not show its local inference confirmation.".to_owned())
}

fn status(app: &AppHandle, supervisor: &mut DirectHostSupervisor) -> LocalInferenceDesktopStatus {
    let key = match PlatformMachineIdentityStore::new(app)
        .and_then(|store| identity_from_store(&store))
        .and_then(|identity| identity.map(|identity| identity.signing_key()).transpose())
        .inspect_err(report_identity_fault)
    {
        Ok(Some(_)) => "provisioned",
        Ok(None) => "not_provisioned",
        _ => "unavailable",
    };
    LocalInferenceDesktopStatus {
        bridge: if supervisor.is_running() {
            "running"
        } else {
            "stopped"
        },
        configured_origin: configured_desktop_origin(cfg!(debug_assertions)),
        key,
    }
}

/// Generates/reuses a platform-protected public machine identity only after an
/// OS-native confirmation. It starts no process and makes no network call: the
/// server's signed enrollment/claim protocol is the only later path to a live
/// host lease.
#[tauri::command]
pub async fn local_inference_prepare_desktop_enrollment(
    app: AppHandle,
    state: State<'_, LocalInferenceState>,
    webview: WebviewWindow,
    language: String,
) -> Result<LocalInferenceEnrollmentMaterial, String> {
    require_local_inference_caller(&webview)?;
    if !confirm_native(
        app.clone(),
        language.clone(),
        &i18n::text(&language, "prepareTitle"),
        &i18n::text(&language, "prepareMessage"),
        &i18n::text(&language, "prepareAction"),
    )
    .await?
    {
        return Err(i18n::text(&language, "prepareCancelled"));
    }
    let identity = PlatformMachineIdentityStore::new(&app)
        .and_then(|store| provision_identity(&store))
        .inspect_err(report_identity_fault)?;
    let mut supervisor = state.lock()?;
    supervisor.stop();
    identity.enrollment_material(false)
}

/// Re-pairing replaces the prior local key before future host traffic may use
/// its successor. The server must perform its corresponding authorization and
/// connection-epoch transition; this command never pretends that it did.
#[tauri::command]
pub async fn local_inference_rotate_machine_key(
    app: AppHandle,
    state: State<'_, LocalInferenceState>,
    webview: WebviewWindow,
    language: String,
) -> Result<LocalInferenceEnrollmentMaterial, String> {
    require_local_inference_caller(&webview)?;
    if !confirm_native(
        app.clone(),
        language.clone(),
        &i18n::text(&language, "rotateTitle"),
        &i18n::text(&language, "rotateMessage"),
        &i18n::text(&language, "rotateAction"),
    )
    .await?
    {
        return Err(i18n::text(&language, "rotateCancelled"));
    }
    let store = PlatformMachineIdentityStore::new(&app).inspect_err(report_identity_fault)?;
    let identity = rotate_identity(&store)?;
    let mut supervisor = state.lock()?;
    supervisor.stop();
    identity.enrollment_material(true)
}

/// Starts the one process Desktop owns for a previously enrolled host. The
/// host and organisation ids are identifiers only; the child can make no API
/// progress unless its protected key proves that exact server host record.
#[tauri::command]
pub async fn local_inference_start_direct_host(
    app: AppHandle,
    state: State<'_, LocalInferenceState>,
    webview: WebviewWindow,
    host_id: String,
    organization_id: String,
    language: String,
) -> Result<LocalInferenceDesktopStatus, String> {
    require_local_inference_caller(&webview)?;
    if !valid_identifier(&host_id) || !valid_identifier(&organization_id) {
        return Err("Nessie Desktop could not verify the local host selection.".to_owned());
    }
    if !confirm_native(
        app.clone(),
        language.clone(),
        &i18n::text(&language, "startTitle"),
        &i18n::text(&language, "startMessage"),
        &i18n::text(&language, "startAction"),
    )
    .await?
    {
        return Err(i18n::text(&language, "startCancelled"));
    }
    let mut supervisor = state.lock()?;
    supervisor.start(&app, &host_id, &organization_id)?;
    Ok(status(&app, &mut supervisor))
}

#[tauri::command]
pub fn local_inference_stop_direct_host(
    app: AppHandle,
    state: State<'_, LocalInferenceState>,
    webview: WebviewWindow,
) -> Result<LocalInferenceDesktopStatus, String> {
    require_local_inference_caller(&webview)?;
    let mut supervisor = state.lock()?;
    supervisor.stop();
    Ok(status(&app, &mut supervisor))
}

/// Deleting local protected state is separate from server revocation. It works
/// offline but says nothing false about a prior server relationship.
#[tauri::command]
pub async fn local_inference_forget_local_state(
    app: AppHandle,
    state: State<'_, LocalInferenceState>,
    webview: WebviewWindow,
    language: String,
) -> Result<LocalInferenceDesktopStatus, String> {
    require_local_inference_caller(&webview)?;
    if !confirm_native(
        app.clone(),
        language.clone(),
        &i18n::text(&language, "forgetTitle"),
        &i18n::text(&language, "forgetMessage"),
        &i18n::text(&language, "forgetAction"),
    )
    .await?
    {
        return Err(i18n::text(&language, "forgetCancelled"));
    }
    PlatformMachineIdentityStore::new(&app)
        .and_then(|store| store.delete())
        .inspect_err(report_identity_fault)?;
    let mut supervisor = state.lock()?;
    supervisor.stop();
    Ok(status(&app, &mut supervisor))
}

#[tauri::command]
pub fn local_inference_desktop_status(
    app: AppHandle,
    state: State<'_, LocalInferenceState>,
    webview: WebviewWindow,
) -> Result<LocalInferenceDesktopStatus, String> {
    require_local_inference_caller(&webview)?;
    let mut supervisor = state.lock()?;
    Ok(status(&app, &mut supervisor))
}

pub fn shutdown(state: &LocalInferenceState) {
    if let Ok(mut supervisor) = state.lock() {
        supervisor.stop();
    }
}
