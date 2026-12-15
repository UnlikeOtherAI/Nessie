use super::{
    lease_blocks_start, read_daemon_lease, DaemonLease, EXECUTOR_DAEMON_LEASE_FILE,
};
use std::fs;

fn state_dir(name: &str) -> std::path::PathBuf {
    let path = std::env::temp_dir()
        .join(format!("nessie-lease-{}-{name}", std::process::id()));
    fs::create_dir_all(&path).expect("the test state directory must be creatable");
    path
}

fn write_lease(directory: &std::path::Path, contents: &str) {
    fs::write(directory.join(EXECUTOR_DAEMON_LEASE_FILE), contents)
        .expect("the test lease must be writable");
}

#[test]
fn no_lease_never_blocks_a_start() {
    let directory = state_dir("absent");
    fs::remove_file(directory.join(EXECUTOR_DAEMON_LEASE_FILE)).ok();
    assert_eq!(read_daemon_lease(&directory), DaemonLease::Absent);
    assert!(!lease_blocks_start(&DaemonLease::Absent, |_| true));
    fs::remove_dir_all(&directory).ok();
}

#[test]
fn a_lease_naming_a_live_daemon_blocks_and_a_dead_one_does_not() {
    let directory = state_dir("held");
    write_lease(&directory, "4242\n");
    assert_eq!(read_daemon_lease(&directory), DaemonLease::Held(4242));
    assert!(lease_blocks_start(&DaemonLease::Held(4242), |pid| {
        assert_eq!(pid, 4242);
        true
    }));
    // The bug this replaces: a stale lease from a crashed daemon used to
    // block every later start forever on any non-Unix host.
    assert!(!lease_blocks_start(&DaemonLease::Held(4242), |_| false));
    fs::remove_dir_all(&directory).ok();
}

#[test]
fn an_unreadable_or_malformed_lease_is_suspect_and_blocks() {
    let directory = state_dir("suspect");
    for contents in ["", "  ", "0", "-1", "not-a-pid", "12 34"] {
        write_lease(&directory, contents);
        assert_eq!(
            read_daemon_lease(&directory),
            DaemonLease::Suspect,
            "lease {contents:?} must be suspect",
        );
    }
    // A suspect lease never consults liveness: there is no pid to ask about.
    assert!(lease_blocks_start(&DaemonLease::Suspect, |_| {
        panic!("liveness must not be asked about a lease with no pid")
    }));
    fs::remove_dir_all(&directory).ok();
}

#[cfg(unix)]
#[test]
fn a_symlinked_lease_is_suspect_rather_than_followed() {
    let directory = state_dir("symlink");
    fs::remove_file(directory.join(EXECUTOR_DAEMON_LEASE_FILE)).ok();
    let target = directory.join("elsewhere.pid");
    fs::write(&target, "4242\n").expect("the target must be writable");
    std::os::unix::fs::symlink(&target, directory.join(EXECUTOR_DAEMON_LEASE_FILE))
        .expect("the symlink must be creatable");
    assert_eq!(read_daemon_lease(&directory), DaemonLease::Suspect);
    fs::remove_dir_all(&directory).ok();
}
