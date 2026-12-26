//! Starting one paired computer: Nessie accepts it first, then its daemon runs.
//!
//! A person starts one from the Computers page, and Desktop itself starts the
//! ones that were left running (`resume.rs`). Both take this path. They differ
//! in one thing: Desktop's own start gives way to a Stop pressed meanwhile.
use std::{collections::BTreeMap, path::Path, process::Stdio};

use sentry::Level;
use tauri::AppHandle;

use super::{
    child_status, executor_command, executor_state_dir, has_executor_state,
    resume::{remember_running, was_left_running},
    unowned_daemon_is_stopping, ExecutorCompanionState, ManagedExecutorDaemon,
};
use crate::native_i18n::reader_text;
use crate::telemetry::capture_fault;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StartedBy {
    Person,
    /// Desktop, reopening what was left running.
    Resume,
}

impl StartedBy {
    /// Whether the start is still wanted. A person's own start always is;
    /// Desktop's only while the computer is still marked as left running.
    fn still_wanted(self, state_dir: &Path) -> bool {
        match self {
            Self::Person => true,
            Self::Resume => was_left_running(state_dir),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum StartFailure {
    /// Nessie answered, and it does not accept this computer.
    Refused,
    /// The previous daemon is still closing its sessions.
    StillStopping,
    /// No usable answer from Nessie: the network, a timeout, a server fault.
    Unanswered,
    /// This computer could not do its part. Already in the reader's words.
    Local(String),
}

impl From<String> for StartFailure {
    fn from(reason: String) -> Self {
        Self::Local(reason)
    }
}

impl From<StartFailure> for String {
    fn from(failure: StartFailure) -> Self {
        match failure {
            StartFailure::Refused | StartFailure::Unanswered => reader_text("computerConnectFailed"),
            StartFailure::StillStopping => reader_text("computerStillStopping"),
            StartFailure::Local(reason) => reason,
        }
    }
}

/// The refusals of this computer that no retry can pass. The packaged CLI ends
/// every failure with the same exit code and writes only the server's message
/// to standard error, so the message is what there is to recognise, as in the
/// Mac app's `FailureClassifier` and the Windows service's `failure.rs`. They
/// are fixed literals in `packages/executor-manage`; one that changes counts as
/// unanswered and is tried again. A fenced connection is left out: two claims
/// that overlap fence each other, and the next attempt settles it.
const REFUSALS: [&str; 4] = [
    // Removed, revoked or never finished pairing.
    "Executor is unavailable.",
    "Executor proof is invalid.",
    "Executor descriptor proof is invalid.",
    "Executor descriptor revisions cannot move backwards.",
];

fn claim_failure(stderr: &str) -> StartFailure {
    if REFUSALS.iter().any(|refusal| stderr.contains(refusal)) {
        StartFailure::Refused
    } else {
        StartFailure::Unanswered
    }
}

fn claim_connection(app: &AppHandle, state_dir: &Path) -> Result<(), StartFailure> {
    let mut command = executor_command(app)?;
    command.args(["connect", "--state-dir"]);
    command.arg(state_dir);
    command.stderr(Stdio::piped());
    let output = command.output()
        .inspect_err(|_| capture_fault("executor_daemon", "connect", "launch", Level::Error))
        .map_err(|_| reader_text("computerPairCheckFailed"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(claim_failure(&String::from_utf8_lossy(&output.stderr)))
    }
}

fn start_child(app: &AppHandle, state_dir: &Path) -> Result<ManagedExecutorDaemon, String> {
    let mut command = executor_command(app)?;
    command.args(["serve", "--parent-liveness-stdin", "--state-dir"]);
    command.arg(state_dir);
    command.stdin(Stdio::piped());
    let mut child = command.spawn()
        .inspect_err(|_| capture_fault("executor_daemon", "start", "spawn", Level::Error))
        .map_err(|_| reader_text("computerStartFailed"))?;
    let parent_liveness = child.stdin.take()
        .ok_or_else(|| reader_text("computerSuperviseFailed"))?;
    Ok(ManagedExecutorDaemon { child, parent_liveness: Some(parent_liveness), stopping: false })
}

/// The status to answer with when there is nothing to start, or `None` when the
/// start may go on. Read with the children locked, before and after the claim.
fn settled_without_starting(
    children: &mut BTreeMap<String, ManagedExecutorDaemon>, executor_id: &str,
    state_dir: &Path, started_by: StartedBy,
) -> Result<Option<&'static str>, StartFailure> {
    let status = child_status(children, executor_id)?;
    if status == "running" { return Ok(Some("running")); }
    if !started_by.still_wanted(state_dir) { return Ok(Some("stopped")); }
    if status == "stopping" || unowned_daemon_is_stopping(state_dir) {
        return Err(StartFailure::StillStopping);
    }
    Ok(None)
}

pub(crate) fn start_daemon(
    app: &AppHandle, state: &ExecutorCompanionState, executor_id: &str, started_by: StartedBy,
) -> Result<&'static str, StartFailure> {
    let state_dir = executor_state_dir(app, executor_id)?;
    if !has_executor_state(&state_dir) {
        return Err(StartFailure::Local(reader_text("computerNotPaired")));
    }
    let mut children = state.children.lock()
        .map_err(|_| reader_text("computerStateUnavailable"))?;
    let settled = settled_without_starting(&mut children, executor_id, &state_dir, started_by)?;
    drop(children);
    if let Some(status) = settled { return Ok(status); }
    claim_connection(app, &state_dir)?;
    // The claim waits on the network without the lock, so everything is asked
    // again. Stop removes the mark before it takes this lock: either the mark is
    // gone here, or Stop finds the child below and ends it.
    let mut children = state.children.lock()
        .map_err(|_| reader_text("computerStateUnavailable"))?;
    if let Some(status) =
        settled_without_starting(&mut children, executor_id, &state_dir, started_by)?
    {
        return Ok(status);
    }
    children.insert(executor_id.to_owned(), start_child(app, &state_dir)?);
    // Desktop's own start found the mark; writing it again could undo a Stop.
    if started_by == StartedBy::Person { remember_running(&state_dir); }
    Ok("running")
}

#[cfg(test)]
mod tests {
    use super::{claim_failure, settled_without_starting, StartFailure, StartedBy};
    use crate::executor_companion::runtime::{
        local_pairing::EXECUTOR_STATE_FILE,
        resume::{forget_running, remember_running},
        EXECUTOR_DAEMON_LEASE_FILE,
    };
    use std::{collections::BTreeMap, fs, path::PathBuf};

    fn paired(name: &str) -> PathBuf {
        let directory = std::env::temp_dir()
            .join(format!("nessie-start-{}-{name}", std::process::id()));
        fs::remove_dir_all(&directory).ok();
        fs::create_dir_all(&directory).expect("directory");
        fs::write(directory.join(EXECUTOR_STATE_FILE), "{}").expect("state");
        directory
    }

    #[test]
    fn a_stop_pressed_during_the_reconnect_ends_it() {
        let directory = paired("stopped");
        let mut children = BTreeMap::new();
        let mut ask = |by| settled_without_starting(&mut children, "computer", &directory, by);
        remember_running(&directory);
        assert_eq!(ask(StartedBy::Resume), Ok(None));

        forget_running(&directory).expect("stop");
        assert_eq!(ask(StartedBy::Resume), Ok(Some("stopped")));
        // The start a person presses never depends on the mark.
        assert_eq!(ask(StartedBy::Person), Ok(None));
        fs::remove_dir_all(&directory).ok();
    }

    #[test]
    fn forgetting_the_pairing_ends_the_reconnect_too() {
        let directory = paired("forgotten");
        remember_running(&directory);
        fs::remove_file(directory.join(EXECUTOR_STATE_FILE)).expect("forget");
        assert_eq!(
            settled_without_starting(&mut BTreeMap::new(), "computer", &directory, StartedBy::Resume),
            Ok(Some("stopped")),
        );
        fs::remove_dir_all(&directory).ok();
    }

    #[test]
    fn a_previous_daemon_still_closing_is_waited_for_only_while_wanted() {
        let directory = paired("closing");
        // A lease that cannot be read counts as held.
        fs::write(directory.join(EXECUTOR_DAEMON_LEASE_FILE), "not-a-pid").expect("lease");
        let mut children = BTreeMap::new();
        let mut ask = |by| settled_without_starting(&mut children, "computer", &directory, by);
        assert_eq!(ask(StartedBy::Person), Err(StartFailure::StillStopping));
        assert_eq!(ask(StartedBy::Resume), Ok(Some("stopped")));
        remember_running(&directory);
        assert_eq!(ask(StartedBy::Resume), Err(StartFailure::StillStopping));
        fs::remove_dir_all(&directory).ok();
    }

    #[test]
    fn only_nessies_own_refusal_of_this_computer_is_a_refusal() {
        for refusal in [
            "Executor is unavailable.\n",
            "Executor proof is invalid.\n",
            "Executor descriptor proof is invalid.\n",
            "Executor descriptor revisions cannot move backwards.\n",
        ] {
            assert_eq!(claim_failure(refusal), StartFailure::Refused, "{refusal}");
        }
        for passing in [
            "",
            "fetch failed\n",
            "Executor API request timed out.\n",
            "Nessie returned an invalid response (502).\n",
            "Executor connection is fenced.\n",
        ] {
            assert_eq!(claim_failure(passing), StartFailure::Unanswered, "{passing}");
        }
    }
}
