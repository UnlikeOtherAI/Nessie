use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex},
    thread::{self, sleep},
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use crate::telemetry::capture_fault;
use sentry::Level;

pub(super) mod availability;
pub(super) mod integrity;
mod local_pairing;
#[cfg(target_os = "macos")]
mod managed_launch;
/// Opening the Nessie Executor menu bar app, and stepping aside while it has the
/// daemon. It lives under `runtime` because it reads the same daemon lease.
pub(super) mod menu_bar;
/// The Win32 process-handle probe behind `daemon_is_live` on Windows.
#[cfg(windows)]
mod windows_process;
mod resume;

use availability::{classify_availability, virtualization_available};
use integrity::{verified_runtime_directory, VerifiedRuntime};
use local_pairing::EXECUTOR_STATE_FILE;
pub(super) use local_pairing::{
    forget_local_pairing, has_deeptest_native_grant, local_policy_summary,
};

pub use resume::resume_daemons;
pub(super) use resume::forget_running;
pub use availability::{CompanionAvailability, ExecutorCompanionAvailability, MenuBarCompanion};

const EXECUTOR_DIRECTORY: &str = "executors";
const EXECUTOR_DAEMON_LEASE_FILE: &str = "daemon.pid";
const STOP_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct ExecutorCompanionState {
    children: Arc<Mutex<BTreeMap<String, ManagedExecutorDaemon>>>,
    pub(super) pairing: Mutex<()>,
}

struct ManagedExecutorDaemon {
    child: Child,
    // Closing this pipe tells `serve` to stop all guest sessions before it
    // releases the durable daemon lease. On desktop exit that happens by drop;
    // on Windows, where there is no signal to send, closing it *is* the stop
    // request, so it has to be droppable while the child is still held.
    // Unix never reads it: `SIGTERM` is the stop there and the pipe only has to
    // stay open until the struct drops.
    #[cfg_attr(not(windows), allow(dead_code))]
    parent_liveness: Option<ChildStdin>,
    stopping: bool,
}

impl ManagedExecutorDaemon {
    fn poll(&mut self) -> std::io::Result<Option<ExitStatus>> {
        self.child.try_wait().inspect_err(|_| {
            capture_fault("executor_daemon", "supervise", "wait", Level::Warning);
        })
    }

    fn report_exit(&self, status: ExitStatus) {
        if !self.stopping {
            let level = if status.success() { Level::Warning } else { Level::Error };
            capture_fault("executor_daemon", "supervise", "unexpected_exit", level);
        }
    }
}

pub fn observe_daemons(state: &ExecutorCompanionState) -> std::io::Result<()> {
    let children = Arc::downgrade(&state.children);
    thread::Builder::new().name("nessie-executor-observer".into()).spawn(move || loop {
        sleep(Duration::from_secs(2));
        let Some(children) = children.upgrade() else { break; };
        let Ok(mut children) = children.lock() else { break; };
        children.retain(|_, daemon| {
            if let Ok(Some(status)) = daemon.poll() {
                daemon.report_exit(status);
                false
            } else {
                // Failed inspection should not release ownership of the child.
                true
            }
        });
    })?;
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutorCompanionStatus {
    pub daemon_status: &'static str,
    pub executor_id: String,
    pub operation_keys: Vec<String>,
    pub workspace_configured: bool,
    pub workspace_label: String,
}

pub(super) fn executor_state_dir(app: &AppHandle, executor_id: &str) -> Result<PathBuf, String> {
    super::identifier(executor_id, "executor id")?;
    let state_dir = companion_root(app)?.join(executor_id);
    if state_dir.exists() {
        let metadata = fs::symlink_metadata(&state_dir)
            .map_err(|_| "Nessie Desktop could not verify executor state.".to_owned())?;
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err("Nessie Desktop executor state must be an ordinary directory.".to_owned());
        }
    }
    Ok(state_dir)
}

pub(super) fn has_executor_state(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|metadata| metadata.is_dir() && !metadata.file_type().is_symlink())
        .unwrap_or(false)
        && fs::symlink_metadata(path.join(EXECUTOR_STATE_FILE))
            .map(|metadata| metadata.is_file() && !metadata.file_type().is_symlink())
            .unwrap_or(false)
}

pub(super) fn companion_root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| "Nessie Desktop could not resolve its private application-data directory.".to_owned())?
        .join(EXECUTOR_DIRECTORY);
    fs::create_dir_all(&root)
        .map_err(|_| "Nessie Desktop could not create its private executor directory.".to_owned())?;
    let metadata = fs::symlink_metadata(&root)
        .map_err(|_| "Nessie Desktop could not verify its private executor directory.".to_owned())?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err("Nessie Desktop executor storage must be an ordinary directory.".to_owned());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))
            .map_err(|_| "Nessie Desktop could not secure its private executor directory.".to_owned())?;
    }
    Ok(root)
}

pub(super) fn verified_runtime(app: &AppHandle) -> Result<VerifiedRuntime, String> {
    verify_runtime(app).map_err(|failure| failure.reason)
}

fn verify_runtime(app: &AppHandle) -> Result<VerifiedRuntime, integrity::RuntimeUnavailable> {
    verified_runtime_directory(app).inspect_err(|failure| {
        if crate::shell::distribution(std::env::consts::OS, &app.config().identifier) == "appstore" {
            return;
        }
        let code = match failure.kind {
            integrity::RuntimeFailureKind::Missing => "missing",
            integrity::RuntimeFailureKind::Unsigned => "unsigned",
        };
        capture_fault("executor_runtime", "verify", code, Level::Warning);
    })
}

/// What this computer can do as an executor, decided from the packaged runtime,
/// the release-provenance check, and local virtualization. It never fails: a
/// companion that cannot run here has to say so, not disappear.
pub(super) fn companion_availability(app: &AppHandle) -> (CompanionAvailability, String) {
    let platform = crate::shell::desktop_platform();
    let runtime = verify_runtime(app).err();
    classify_availability(
        platform,
        runtime.as_ref().map(|failure| (failure.kind, failure.reason.as_str())),
        virtualization_available(),
    )
}

pub(crate) fn executor_command(app: &AppHandle) -> Result<Command, String> {
    let runtime = verified_runtime(app)?;
    // The Node binary's file name is whatever the verified manifest declared —
    // `nessie-executor-runtime` on POSIX, `nessie-executor-runtime.exe` on
    // Windows — never a guess from this host.
    let node = runtime.root.join(&runtime.node_executable);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let metadata = fs::metadata(&node).map_err(|_| {
            capture_fault("executor_runtime", "verify", "missing", Level::Warning);
            "Nessie Desktop's packaged executor runtime is unavailable.".to_owned()
        })?;
        if metadata.permissions().mode() & 0o111 == 0 {
            capture_fault("executor_runtime", "verify", "not_executable", Level::Warning);
            return Err("Nessie Desktop's packaged executor runtime is not executable.".to_owned());
        }
    }
    let mut command = Command::new(node);
    command.arg(runtime.root.join("nessie-executor.cjs"));
    #[cfg(target_os = "macos")]
    if let Some(helper) = managed_launch::mac_helper() {
        command = Command::new(helper);
        command.args(["managed-runtime", "--"]);
    }
    command.env("NESSIE_EXECUTOR_PACKAGED_CLI", "1");
    // Which supervisor owns this executor id decides which controls a person is
    // offered, so the desktop names itself on every invocation.
    command.env("NESSIE_EXECUTOR_SUPERVISOR", "desktop");
    #[cfg(debug_assertions)]
    command.env("NESSIE_EXECUTOR_ALLOW_LOCAL_API", "1");
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    Ok(command)
}

pub(super) fn pair_arguments(api_base_url: &str, enrollment_id: &str, state_dir: &Path) -> Vec<String> {
    vec![
        "pair".to_owned(), "--api".to_owned(), api_base_url.to_owned(),
        "--enrollment".to_owned(), enrollment_id.to_owned(),
        "--pair-input-stdin".to_owned(), "--state-dir".to_owned(), state_dir.display().to_string(),
    ]
}

pub(super) fn run_pair(
    app: &AppHandle, api_base_url: &str, enrollment_id: &str, challenge: &str,
    state_dir: &Path, workspace: &Path,
) -> Result<(), String> {
    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct PairInput<'a> {
        challenge: &'a str,
        workspace_root: &'a Path,
    }

    let input = serde_json::to_vec(&PairInput { challenge, workspace_root: workspace })
        .map_err(|_| {
            capture_fault("code_pairing", "run", "input", Level::Error);
            "Nessie Desktop could not prepare the local pairing input.".to_owned()
        })?;
    let mut command = executor_command(app)?;
    command.args(pair_arguments(api_base_url, enrollment_id, state_dir));
    command.stdin(Stdio::piped());
    let mut child = command
        .spawn()
        .inspect_err(|_| capture_fault("code_pairing", "run", "spawn", Level::Error))
        .map_err(|_| "Nessie Desktop could not start its packaged executor companion.".to_owned())?;
    let input_written = child.stdin.take().is_some_and(|mut pipe| pipe.write_all(&input).is_ok());
    if !input_written {
        capture_fault("code_pairing", "run", "input", Level::Error);
        let _ = child.kill();
        let _ = child.wait();
        return Err("Nessie Desktop could not provide the pairing challenge securely.".to_owned());
    }
    if !child.wait()
        .inspect_err(|_| capture_fault("code_pairing", "run", "wait", Level::Error))
        .map_err(|_| "Nessie Desktop could not wait for executor pairing.".to_owned())?
        .success()
    {
        return Err("Nessie did not accept this computer. Try connecting it again.".to_owned());
    }
    Ok(())
}


pub(super) fn claim_connection(app: &AppHandle, state_dir: &Path) -> Result<(), String> {
    let mut command = executor_command(app)?;
    command.args(["connect", "--state-dir"]);
    command.arg(state_dir);
    if command.status()
        .inspect_err(|_| capture_fault("executor_daemon", "connect", "launch", Level::Error))
        .map_err(|_| "Nessie Desktop could not verify the executor pairing.".to_owned())?
        .success()
    { Ok(()) } else { Err("Nessie did not accept this computer. Check the internet connection, and that the computer is still connected in Nessie.".to_owned()) }
}

fn start_child(app: &AppHandle, state_dir: &Path) -> Result<ManagedExecutorDaemon, String> {
    let mut command = executor_command(app)?;
    command.args(["serve", "--parent-liveness-stdin", "--state-dir"]);
    command.arg(state_dir);
    command.stdin(Stdio::piped());
    let mut child = command.spawn()
        .inspect_err(|_| capture_fault("executor_daemon", "start", "spawn", Level::Error))
        .map_err(|_| "Nessie Desktop could not start Nessie Computer.".to_owned())?;
    let parent_liveness = child.stdin.take()
        .ok_or_else(|| "Nessie Desktop could not supervise the executor daemon.".to_owned())?;
    Ok(ManagedExecutorDaemon { child, parent_liveness: Some(parent_liveness), stopping: false })
}

fn child_status(children: &mut BTreeMap<String, ManagedExecutorDaemon>, executor_id: &str) -> Result<&'static str, String> {
    let Some(daemon) = children.get_mut(executor_id) else { return Ok("stopped"); };
    match daemon.poll().map_err(|_| "Nessie Desktop could not inspect the executor daemon.".to_owned())? {
        Some(status) => {
            daemon.report_exit(status);
            children.remove(executor_id);
            Ok("stopped")
        }
        None if daemon.stopping => Ok("stopping"),
        None => Ok("running"),
    }
}

/// What a prior daemon's lease file says. A lease that cannot be read the way a
/// daemon writes it is `Suspect`, never absent: something holds that path.
#[derive(Debug, PartialEq, Eq)]
enum DaemonLease {
    Absent,
    Held(u32),
    Suspect,
}

fn read_daemon_lease(state_dir: &Path) -> DaemonLease {
    let lease = state_dir.join(EXECUTOR_DAEMON_LEASE_FILE);
    let Ok(metadata) = fs::symlink_metadata(&lease) else { return DaemonLease::Absent; };
    if metadata.file_type().is_symlink() || !metadata.is_file() { return DaemonLease::Suspect; }
    let Ok(value) = fs::read_to_string(lease) else { return DaemonLease::Suspect; };
    match value.trim().parse::<u32>() {
        Ok(pid) if pid > 0 => DaemonLease::Held(pid),
        _ => DaemonLease::Suspect,
    }
}

/// The decision itself, so the Windows behaviour is testable on any host. Only
/// a lease held by a process that is *still alive* blocks a start: returning
/// `true` for any lease file — as the pre-Windows `not(unix)` arm did — would
/// let one crashed daemon block every later start forever.
fn lease_blocks_start(lease: &DaemonLease, daemon_is_live: impl FnOnce(u32) -> bool) -> bool {
    match lease {
        DaemonLease::Absent => false,
        DaemonLease::Suspect => true,
        DaemonLease::Held(pid) => daemon_is_live(*pid),
    }
}

#[cfg(unix)]
fn daemon_is_live(pid: u32) -> bool {
    let alive = unsafe { libc::kill(pid as libc::pid_t, 0) };
    alive == 0
}

#[cfg(windows)]
fn daemon_is_live(pid: u32) -> bool {
    windows_process::process_is_running(pid)
}

#[cfg(not(any(unix, windows)))]
fn daemon_is_live(_pid: u32) -> bool {
    true
}

fn unowned_daemon_is_stopping(state_dir: &Path) -> bool {
    lease_blocks_start(&read_daemon_lease(state_dir), daemon_is_live)
}

pub(super) fn daemon_status(
    state: &ExecutorCompanionState, executor_id: &str, state_dir: &Path,
) -> Result<&'static str, String> {
    let mut children = state.children.lock()
        .map_err(|_| "Nessie Desktop executor state is unavailable.".to_owned())?;
    let local_status = child_status(&mut children, executor_id)?;
    if local_status == "stopped" && unowned_daemon_is_stopping(state_dir) {
        Ok("stopping")
    } else {
        Ok(local_status)
    }
}

/// Whether the Nessie Executor menu bar app — not Nessie Desktop — is the thing
/// supervising this Mac's executor daemon right now.
///
/// The daemon lease is what already stops two daemons from running; this exists so
/// the Executors panel says that instead of offering a start button that would
/// lose the race for it. A daemon Desktop started itself stays Desktop's to stop.
pub(super) fn menu_bar_supervises_this_mac(
    state: &ExecutorCompanionState, executor_id: &str, state_dir: &Path,
) -> Result<bool, String> {
    let desktop_owns_running_daemon = daemon_status(state, executor_id, state_dir)? == "running";
    Ok(menu_bar::defers_to_menu_bar_app(
        menu_bar::menu_bar_daemon_live(),
        desktop_owns_running_daemon,
    ))
}

pub(super) fn start_daemon(
    app: &AppHandle, state: &ExecutorCompanionState, executor_id: &str,
) -> Result<&'static str, String> {
    let state_dir = executor_state_dir(app, executor_id)?;
    if !has_executor_state(&state_dir) {
        return Err("This computer has not been paired on this Nessie Desktop device.".to_owned());
    }
    let mut children = state.children.lock()
        .map_err(|_| "Nessie Desktop executor state is unavailable.".to_owned())?;
    let status = child_status(&mut children, executor_id)?;
    if status == "running" { return Ok("running"); }
    if status == "stopping" || unowned_daemon_is_stopping(&state_dir) {
        return Err("Nessie Computer is still stopping. Wait for it to finish before starting it again.".to_owned());
    }
    drop(children);
    claim_connection(app, &state_dir)?;
    let mut children = state.children.lock()
        .map_err(|_| "Nessie Desktop executor state is unavailable.".to_owned())?;
    let status = child_status(&mut children, executor_id)?;
    if status == "running" { return Ok("running"); }
    if status == "stopping" || unowned_daemon_is_stopping(&state_dir) {
        return Err("Nessie Computer is still stopping. Wait for it to finish before starting it again.".to_owned());
    }
    children.insert(executor_id.to_owned(), start_child(app, &state_dir)?);
    resume::remember_running(&state_dir);
    Ok("running")
}

/// Asks the daemon to stop, the way this host has of asking. Unix sends
/// `SIGTERM`; Windows has no signals, so the stop is closing the parent-liveness
/// pipe the daemon already watches (`waitForExecutorDaemonShutdown`). Neither
/// path ever terminates the process: a daemon with guests still tearing down is
/// waited for, and refused after the timeout rather than killed.
fn signal_stop(daemon: &mut ManagedExecutorDaemon) -> Result<(), String> {
    #[cfg(unix)]
    {
        if unsafe { libc::kill(daemon.child.id() as libc::pid_t, libc::SIGTERM) } != 0 {
            capture_fault("executor_daemon", "stop", "signal", Level::Warning);
            return Err("Nessie Desktop could not request a safe executor shutdown.".to_owned());
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        // Dropping the pipe closes the daemon's stdin, which is its shutdown
        // request. A second stop finds it already taken and is a no-op.
        daemon.parent_liveness.take();
        Ok(())
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = daemon;
        Err("Nessie Desktop executor shutdown is not supported on this platform.".to_owned())
    }
}

pub(super) fn stop_daemon(state: &ExecutorCompanionState, executor_id: &str) -> Result<&'static str, String> {
    let mut children = state.children.lock()
        .map_err(|_| {
            capture_fault("executor_daemon", "stop", "state", Level::Error);
            "Nessie Desktop executor state is unavailable.".to_owned()
        })?;
    let Some(daemon) = children.get_mut(executor_id) else { return Ok("stopped"); };
    if let Some(status) = daemon.poll()
        .map_err(|_| "Nessie Desktop could not inspect the executor daemon.".to_owned())?
    {
        daemon.report_exit(status);
        children.remove(executor_id);
        return Ok("stopped");
    }
    if !daemon.stopping {
        signal_stop(daemon)?;
        daemon.stopping = true;
    }
    let deadline = Instant::now() + STOP_TIMEOUT;
    while Instant::now() < deadline {
        if daemon.poll()
            .map_err(|_| "Nessie Desktop could not inspect the executor daemon.".to_owned())?
            .is_some()
        {
            children.remove(executor_id);
            return Ok("stopped");
        }
        sleep(Duration::from_millis(50));
    }
    capture_fault("executor_daemon", "stop", "timeout", Level::Warning);
    Err("Nessie Computer is still stopping. Nessie Desktop lets it finish closing its sessions.".to_owned())
}

pub fn shutdown(state: &ExecutorCompanionState) {
    let Ok(mut children) = state.children.lock() else {
        capture_fault("executor_daemon", "stop", "state", Level::Error);
        return;
    };
    for daemon in children.values_mut() {
        match daemon.poll() {
            Ok(Some(status)) => daemon.report_exit(status),
            _ if !daemon.stopping => {
                let _ = signal_stop(daemon);
            }
            _ => {}
        }
    }
    children.clear();
}

#[cfg(test)]
mod tests;
