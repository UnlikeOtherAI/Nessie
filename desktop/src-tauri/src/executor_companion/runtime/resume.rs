//! Bringing this computer's connections back when Nessie Desktop opens.
//!
//! A daemon lives only as long as the Desktop that started it. On a Mac the
//! Nessie Computer menu bar app starts itself again; on Windows and Linux
//! nothing else does, so Desktop remembers which connections a person left
//! running and starts those. Stopping one forgets it: a computer somebody
//! switched off stays off.
use std::{fs, io, path::Path, thread, time::Duration};

use sentry::Level;
use tauri::{AppHandle, Manager};

use super::{
    companion_availability, companion_root, has_executor_state,
    start::{start_daemon, StartFailure, StartedBy},
    ExecutorCompanionState,
};
use crate::native_i18n::reader_text;
use crate::telemetry::capture_fault;

/// Written beside the pairing it speaks for. Its presence is the whole message.
const LEFT_RUNNING_FILE: &str = "desktop-left-running";
const FIRST_RETRY_SECONDS: u64 = 15;
const LONGEST_RETRY_SECONDS: u64 = 600;

pub(super) fn remember_running(state_dir: &Path) {
    if fs::write(state_dir.join(LEFT_RUNNING_FILE), b"").is_err() {
        capture_fault("executor_daemon", "start", "remember", Level::Warning);
    }
}

pub(crate) fn forget_running(state_dir: &Path) -> Result<(), String> {
    match fs::remove_file(state_dir.join(LEFT_RUNNING_FILE)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(reader_text("computerKeepStoppedFailed"))
        }
        _ => Ok(()),
    }
}

pub(super) fn was_left_running(state_dir: &Path) -> bool {
    has_executor_state(state_dir)
        && fs::symlink_metadata(state_dir.join(LEFT_RUNNING_FILE)).is_ok_and(|entry| entry.is_file())
}

fn left_running(root: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(root) else { return Vec::new(); };
    entries
        .flatten()
        .filter(|entry| was_left_running(&entry.path()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect()
}

/// The network is often not up yet when the app opens at sign-in, and the
/// previous daemon may still be closing its sessions. Both pass by themselves.
fn retry_delay(attempt: u32) -> Duration {
    let seconds = FIRST_RETRY_SECONDS.saturating_mul(2_u64.saturating_pow(attempt));
    Duration::from_secs(seconds.min(LONGEST_RETRY_SECONDS))
}

/// Whether this computer is tried again. Only what can pass by itself is. A
/// computer Nessie refuses is forgotten, so it reads as stopped and no later
/// opening asks again. A fault on this side keeps the mark: a repaired or
/// updated Desktop may well manage it the next time it opens.
fn try_again(state_dir: &Path, failure: &StartFailure) -> bool {
    match failure {
        StartFailure::Unanswered | StartFailure::StillStopping => true,
        StartFailure::Refused => {
            if forget_running(state_dir).is_err() {
                capture_fault("executor_daemon", "start", "forget", Level::Warning);
            }
            false
        }
        StartFailure::Local(_) => false,
    }
}

/// Starts what was left running, trying again while that can help. The list is
/// read afresh every time and `start_daemon` reads the mark once more before it
/// starts anything, so stopping or forgetting a computer meanwhile ends its turn.
fn resume(app: &AppHandle) {
    let Ok(root) = companion_root(app) else { return; };
    if left_running(&root).is_empty() || !companion_availability(app).0.permits_local_control() {
        return;
    }
    let state = app.state::<ExecutorCompanionState>();
    for attempt in 0.. {
        let mut waiting = false;
        for executor_id in left_running(&root) {
            if let Err(failure) = start_daemon(app, &state, &executor_id, StartedBy::Resume) {
                waiting |= try_again(&root.join(&executor_id), &failure);
            }
        }
        if !waiting { return; }
        thread::sleep(retry_delay(attempt));
    }
}

pub fn resume_daemons(app: &AppHandle) {
    if cfg!(target_os = "macos") { return; }
    let app = app.clone();
    if thread::Builder::new()
        .name("nessie-executor-resume".into())
        .spawn(move || resume(&app))
        .is_err()
    {
        capture_fault("executor_daemon", "supervise", "resume_start", Level::Warning);
    }
}

#[cfg(test)]
mod tests {
    use super::{
        forget_running, left_running, remember_running, retry_delay, try_again,
        LONGEST_RETRY_SECONDS,
    };
    use crate::executor_companion::runtime::{
        local_pairing::EXECUTOR_STATE_FILE, start::StartFailure,
    };
    use std::fs;

    #[test]
    fn only_a_paired_computer_somebody_left_running_comes_back() {
        let root = std::env::temp_dir().join(format!("nessie-resume-{}", std::process::id()));
        fs::remove_dir_all(&root).ok();
        for name in ["running", "stopped", "unpaired"] {
            fs::create_dir_all(root.join(name)).expect("directory");
        }
        for name in ["running", "stopped"] {
            fs::write(root.join(name).join(EXECUTOR_STATE_FILE), "{}").expect("state");
        }
        remember_running(&root.join("running"));
        remember_running(&root.join("unpaired"));
        assert_eq!(left_running(&root), ["running"]);

        // Stop is the person's decision, and it outlives the app.
        forget_running(&root.join("running")).expect("forget");
        assert!(left_running(&root).is_empty());
        forget_running(&root.join("running")).expect("stopping twice is not a failure");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_computer_nessie_refuses_is_forgotten_and_a_missing_network_is_waited_for() {
        let root = std::env::temp_dir().join(format!("nessie-refused-{}", std::process::id()));
        fs::remove_dir_all(&root).ok();
        let computer = root.join("computer");
        fs::create_dir_all(&computer).expect("directory");
        fs::write(computer.join(EXECUTOR_STATE_FILE), "{}").expect("state");
        remember_running(&computer);

        assert!(try_again(&computer, &StartFailure::Unanswered));
        assert!(try_again(&computer, &StartFailure::StillStopping));
        assert!(!try_again(&computer, &StartFailure::Local("no runtime".to_owned())));
        assert_eq!(left_running(&root), ["computer"]);

        assert!(!try_again(&computer, &StartFailure::Refused));
        assert!(left_running(&root).is_empty());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn retries_slow_down_but_never_stop() {
        assert_eq!(retry_delay(0).as_secs(), 15);
        assert_eq!(retry_delay(1).as_secs(), 30);
        assert_eq!(retry_delay(u32::MAX).as_secs(), LONGEST_RETRY_SECONDS);
    }
}
