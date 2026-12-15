//! Whether a prior daemon still holds an executor's state directory.
//!
//! The daemon writes `daemon.pid` beside its state and releases it only after
//! every guest session has torn down. A second daemon over live guests is not
//! recoverable, so a lease held by a live process blocks a start; a lease left
//! behind by a crashed one must not block every later start forever, which is
//! why liveness is asked rather than assumed.
//!
//! Windows has no signals, so liveness is a process handle
//! queried and waited on without taking any rights to control the process. The decision itself is a pure function, so
//! it is tested on any host.

use std::{fs, io, path::Path};

const DAEMON_LEASE_FILE: &str = "daemon.pid";

/// What a prior daemon's lease file says. A lease that cannot be read the way a
/// daemon writes it is `Suspect`, never absent: something holds that path.
#[derive(Debug, PartialEq, Eq)]
pub enum DaemonLease {
    Absent,
    Held(u32),
    Suspect,
    InspectionFailed { os_code: Option<i32> },
}

pub fn read_daemon_lease(state_dir: &Path) -> DaemonLease {
    let lease = state_dir.join(DAEMON_LEASE_FILE);
    let metadata = match fs::symlink_metadata(&lease) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return DaemonLease::Absent,
        Err(error) => return DaemonLease::InspectionFailed { os_code: error.raw_os_error() },
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return DaemonLease::Suspect;
    }
    let value = match fs::read_to_string(lease) {
        Ok(value) => value,
        // A daemon can release its lease between the metadata check and read.
        Err(error) if error.kind() == io::ErrorKind::NotFound => return DaemonLease::Absent,
        Err(error) => return DaemonLease::InspectionFailed { os_code: error.raw_os_error() },
    };
    match value.trim().parse::<u32>() {
        Ok(pid) if pid > 0 => DaemonLease::Held(pid),
        _ => DaemonLease::Suspect,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ProcessLiveness {
    Live,
    Gone,
    InspectionFailed(u32),
}

fn lease_blocks_start(
    lease: &DaemonLease,
    inspect: impl FnOnce(u32) -> ProcessLiveness,
    report: impl FnOnce(Option<i32>),
) -> bool {
    match *lease {
        DaemonLease::Absent => false,
        DaemonLease::Suspect => {
            report(None);
            true
        }
        DaemonLease::InspectionFailed { os_code } => {
            report(os_code);
            true
        }
        DaemonLease::Held(pid) => match inspect(pid) {
            ProcessLiveness::Live => true,
            ProcessLiveness::Gone => false,
            ProcessLiveness::InspectionFailed(code) => {
                report(Some(code as i32));
                true
            }
        },
    }
}

#[cfg(windows)]
pub fn daemon_is_live(pid: u32) -> ProcessLiveness {
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, WaitForSingleObject,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    };

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid) };
    if handle.is_null() {
        return match unsafe { GetLastError() } {
            ERROR_INVALID_PARAMETER => ProcessLiveness::Gone,
            code => ProcessLiveness::InspectionFailed(code),
        };
    }
    let mut code = 0;
    let result = if unsafe { GetExitCodeProcess(handle, &mut code) } == 0 {
        ProcessLiveness::InspectionFailed(unsafe { GetLastError() })
    } else {
        // The process can legitimately exit with STILL_ACTIVE (259).
        match unsafe { WaitForSingleObject(handle, 0) } {
            WAIT_OBJECT_0 => ProcessLiveness::Gone,
            WAIT_TIMEOUT => ProcessLiveness::Live,
            _ => ProcessLiveness::InspectionFailed(unsafe { GetLastError() }),
        }
    };
    unsafe { CloseHandle(handle) };
    result
}

#[cfg(not(windows))]
pub fn daemon_is_live(_pid: u32) -> ProcessLiveness {
    ProcessLiveness::Live
}

/// A start is refused until the prior daemon is confirmed gone.
pub fn unowned_daemon_is_stopping(
    state_dir: &Path,
    report_inspection_failure: impl FnOnce(Option<i32>),
) -> bool {
    lease_blocks_start(&read_daemon_lease(state_dir), daemon_is_live, report_inspection_failure)
}

#[cfg(test)]
mod tests {
    use super::{lease_blocks_start, read_daemon_lease, DaemonLease, ProcessLiveness, DAEMON_LEASE_FILE};
    use std::fs;

    #[test]
    fn no_lease_never_blocks_a_start() {
        let directory = tempfile::tempdir().expect("a temporary directory");
        assert_eq!(read_daemon_lease(directory.path()), DaemonLease::Absent);
        assert!(!lease_blocks_start(&DaemonLease::Absent, |_| ProcessLiveness::Live, |_| {}));
    }

    #[test]
    fn a_lease_naming_a_live_daemon_blocks_and_a_dead_one_does_not() {
        let directory = tempfile::tempdir().expect("a temporary directory");
        fs::write(directory.path().join(DAEMON_LEASE_FILE), "4242\n").expect("lease");
        assert_eq!(read_daemon_lease(directory.path()), DaemonLease::Held(4242));
        assert!(lease_blocks_start(&DaemonLease::Held(4242), |pid| {
            assert_eq!(pid, 4242);
            ProcessLiveness::Live
        }, |_| {}));
        let mut reported = None;
        assert!(lease_blocks_start(&DaemonLease::Held(4242), |_| ProcessLiveness::InspectionFailed(5),
            |code| reported = code));
        assert_eq!(reported, Some(5));
        // A stale lease from a crashed daemon must not block every later start.
        assert!(!lease_blocks_start(&DaemonLease::Held(4242), |_| ProcessLiveness::Gone, |_| {}));
    }

    #[test]
    fn an_existing_unreadable_lease_is_distinct_from_absence() {
        let directory = tempfile::tempdir().expect("a temporary directory");
        fs::write(directory.path().join(DAEMON_LEASE_FILE), [0xff]).expect("invalid UTF-8 lease");
        assert_eq!(
            read_daemon_lease(directory.path()),
            DaemonLease::InspectionFailed { os_code: None },
        );
        let mut notified = false;
        assert!(super::unowned_daemon_is_stopping(directory.path(), |_| notified = true));
        assert!(notified);
    }

    #[test]
    fn a_malformed_pid_is_suspect_and_blocks() {
        let directory = tempfile::tempdir().expect("a temporary directory");
        for contents in ["", "  ", "0", "-1", "not-a-pid", "12 34"] {
            fs::write(directory.path().join(DAEMON_LEASE_FILE), contents).expect("lease");
            assert_eq!(
                read_daemon_lease(directory.path()),
                DaemonLease::Suspect,
                "lease {contents:?} must be suspect",
            );
        }
        // A suspect lease never consults liveness: there is no pid to ask about.
        assert!(lease_blocks_start(&DaemonLease::Suspect, |_| {
            panic!("liveness must not be asked about a lease with no pid")
        }, |_| {}));
    }
}
