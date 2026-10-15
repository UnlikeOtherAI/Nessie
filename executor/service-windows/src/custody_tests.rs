use super::{host_members_cleared, job_members};
use crate::custody_store::{Host, State};
use nessie_windows_common::{
    custody::VERSION,
    process::{Owned, Process},
};
use std::{
    os::windows::{ffi::OsStrExt, io::AsRawHandle, process::CommandExt},
    process::{Command, Stdio},
};
use windows_sys::Win32::{
    Foundation::HANDLE,
    System::{
        JobObjects::{AssignProcessToJobObject, CreateJobObjectW},
        Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED},
    },
};

fn suspended() -> std::process::Child {
    let program =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/cmd.exe");
    Command::new(program)
        .args(["/D", "/C", "exit /B 0"])
        .creation_flags(CREATE_SUSPENDED | CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap()
}
#[test]
fn independent_job_membership_refuses_live_unknown_children_and_recovers_without_stopping_root() {
    let name = format!(
        "Global\\NessieCustody-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let wide: Vec<u16> = std::ffi::OsStr::new(&name)
        .encode_wide()
        .chain(Some(0))
        .collect();
    let job = Owned(unsafe { CreateJobObjectW(std::ptr::null(), wide.as_ptr()) });
    assert!(!job.0.is_null());
    let mut root = suspended();
    let mut unknown = suspended();
    assert_eq!(
        unsafe { AssignProcessToJobObject(job.0, root.as_raw_handle() as HANDLE) },
        1
    );
    let actor = Process::open(std::process::id()).unwrap();
    let node = Process::open(root.id()).unwrap();
    let host = Host {
        owner_sid: actor.sid.clone(),
        controller: actor.generation.clone(),
        runtime_child: node.generation.clone(),
        job_name: name.clone(),
    };
    let mut state = State {
        version: VERSION,
        ..State::default()
    };
    state.hosts.insert("a".repeat(64), host.clone());
    assert_eq!(job_members(&name).unwrap(), vec![root.id()]);
    assert!(host_members_cleared(&state, &host, None).unwrap());
    assert_eq!(
        unsafe { AssignProcessToJobObject(job.0, unknown.as_raw_handle() as HANDLE) },
        1
    );
    assert!(!host_members_cleared(&state, &host, None).unwrap());
    unknown.kill().unwrap();
    unknown.wait().unwrap();
    assert!(host_members_cleared(&state, &host, None).unwrap());
    assert!(node.alive());
    root.kill().unwrap();
    root.wait().unwrap();
}
