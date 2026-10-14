//! Service-wide managed creation and public persistent admission, independently observed.
use crate::custody_store::{Fence, Host, State, Store};
use nessie_windows_common::{
    custody::RuntimeKind,
    custody::{Operation, Record, REJECTED, VERSION},
    process::{self, Owned, Process},
};
use std::{os::windows::ffi::OsStrExt, path::Path, sync::Mutex};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_FILE_NOT_FOUND, ERROR_INVALID_PARAMETER},
    System::{
        JobObjects::{
            IsProcessInJob, JobObjectBasicProcessIdList, OpenJobObjectW, QueryInformationJobObject,
            JOBOBJECT_BASIC_PROCESS_ID_LIST,
        },
        Pipes::GetNamedPipeClientProcessId,
    },
};

// Independent of Supervisor's mutex: a supervised child may call this channel
// while Supervisor waits for its one-shot command to complete.
static ADMISSION: Mutex<()> = Mutex::new(());
const PIN: Option<&str> = option_env!("NESSIE_DESKTOP_WINDOWS_SIGNER_EKU");
const JOB_OBJECT_QUERY: u32 = 0x0004;
fn job_members(name: &str) -> Result<Vec<u32>, String> {
    let name: Vec<u16> = std::ffi::OsStr::new(name)
        .encode_wide()
        .chain(Some(0))
        .collect();
    let handle = unsafe { OpenJobObjectW(JOB_OBJECT_QUERY, 0, name.as_ptr()) };
    if handle.is_null() {
        return if unsafe { GetLastError() } == ERROR_FILE_NOT_FOUND {
            Ok(Vec::new())
        } else {
            Err(REJECTED.into())
        };
    }
    let job = Owned(handle);
    let mut buffer = vec![0_usize; 4098];
    let mut returned = 0;
    if unsafe {
        QueryInformationJobObject(
            job.0,
            JobObjectBasicProcessIdList,
            buffer.as_mut_ptr().cast(),
            (buffer.len() * std::mem::size_of::<usize>()) as u32,
            &mut returned,
        )
    } == 0
    {
        return Err(REJECTED.into());
    }
    let list = unsafe { &*buffer.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>() };
    if list.NumberOfAssignedProcesses != list.NumberOfProcessIdsInList
        || list.NumberOfProcessIdsInList > 4096
    {
        return Err(REJECTED.into());
    }
    let ids = unsafe {
        std::slice::from_raw_parts(
            list.ProcessIdList.as_ptr(),
            list.NumberOfProcessIdsInList as usize,
        )
    };
    let mut members: Vec<u32> = ids
        .iter()
        .map(|id| u32::try_from(*id).map_err(|_| String::from(REJECTED)))
        .collect::<Result<_, _>>()?;
    members.sort_unstable();
    Ok(members)
}
fn absent(generation: &nessie_windows_common::custody::Generation) -> Result<bool, String> {
    if generation.boot_id != process::boot_id()? {
        return Ok(true);
    }
    use windows_sys::Win32::{
        Foundation::{FILETIME, WAIT_OBJECT_0},
        System::Threading::{
            GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
            PROCESS_SYNCHRONIZE,
        },
    };
    let handle = unsafe {
        OpenProcess(
            PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
            0,
            generation.pid,
        )
    };
    if handle.is_null() {
        return if unsafe { GetLastError() } == ERROR_INVALID_PARAMETER {
            Ok(true)
        } else {
            Err(REJECTED.into())
        };
    }
    let handle = Owned(handle);
    if unsafe { WaitForSingleObject(handle.0, 0) } == WAIT_OBJECT_0 {
        return Ok(true);
    }
    let mut times = [FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    }; 4];
    let [created, exited, kernel, user] = &mut times;
    if unsafe { GetProcessTimes(handle.0, created, exited, kernel, user) } == 0 {
        return Err(REJECTED.into());
    }
    Ok(
        (((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64).to_string()
            != generation.started_at,
    )
}
fn reconcile(state: &mut State) -> Result<(), String> {
    let boot = process::boot_id()?;
    let mut gone = Vec::new();
    for (key, record) in &state.runtimes {
        if record.supervisor.boot_id != boot
            || (job_members(&record.job_name)?.is_empty()
                && absent(&record.child)?
                && absent(&record.supervisor)?)
        {
            gone.push(key.clone());
        }
    }
    for key in gone {
        state.runtimes.remove(&key);
    }
    let mut gone = Vec::new();
    for (key, host) in &state.hosts {
        if host.controller.boot_id != boot
            || (job_members(&host.job_name)?.is_empty()
                && absent(&host.controller)?
                && absent(&host.runtime_child)?)
        {
            gone.push(key.clone());
        }
    }
    for key in gone {
        state.hosts.remove(&key);
    }
    Ok(())
}
fn owner_registered(root: &Path, sid: &str) -> bool {
    crate::paths::paired_executors(root).into_iter().any(|id| {
        std::fs::read_to_string(
            crate::paths::executors_root(root)
                .join(id)
                .join(crate::paths::PAIRED_BY_FILE),
        )
        .is_ok_and(|value| value.trim() == sid)
    })
}
fn inventory(state: &State, caller: &Process, release: &str) -> Result<Vec<Record>, String> {
    if !state.hosts.is_empty() {
        return Err(REJECTED.into());
    }
    let initial = process::snapshot()?;
    let mut retained = Vec::new();
    for entry in &initial {
        let lower = entry.name.to_ascii_lowercase();
        if lower == "node.exe" || lower.contains("nessie") || lower == "electron.exe" {
            let current = Process::open(entry.pid)?;
            // Service and signed native companion executables contain no
            // provider material. Actual Node children require creation proof.
            if lower == "nessie-executor-service.exe"
                || lower == "nessie-executor-tray.exe"
                || lower == "nessie-executor-native.exe"
            {
                current.signed(PIN)?;
                if lower == "nessie-executor-native.exe"
                    && entry.pid != caller.generation.pid
                    && !state
                        .runtimes
                        .values()
                        .any(|record| record.supervisor == current.generation)
                {
                    return Err(REJECTED.into());
                }
            } else {
                let record = state
                    .runtimes
                    .values()
                    .find(|record| {
                        record.child == current.generation
                            && record.supervisor.pid == entry.parent
                            && record.release_digest == release
                    })
                    .ok_or(REJECTED)?;
                let members = job_members(&record.job_name)?;
                let mut expected = vec![record.child.pid];
                if initial.iter().any(|entry| {
                    entry.pid == caller.generation.pid && entry.parent == record.child.pid
                }) {
                    expected.push(caller.generation.pid);
                    expected.sort_unstable();
                }
                if members != expected {
                    return Err(REJECTED.into());
                }
                if record.owner_sid != caller.sid || record.session_id == 0 {
                    return Err(REJECTED.into());
                }
            }
            retained.push(current);
        }
    }
    let after = process::snapshot()?;
    if retained.iter().any(|process| {
        !process.alive()
            || !after
                .iter()
                .any(|entry| entry.pid == process.generation.pid)
    }) {
        return Err(REJECTED.into());
    }
    // Every creation row is checked against the kernel too, regardless of its
    // name in the process table. An old/elevated or another-owner runtime blocks.
    let records: Vec<Record> = state.runtimes.values().cloned().collect();
    if !records.iter().any(|record| {
        record.child.pid
            == initial
                .iter()
                .find(|entry| entry.pid == caller.generation.pid)
                .map_or(0, |entry| entry.parent)
    }) || records.iter().any(|record| {
        record.owner_sid != caller.sid
            || record.session_id == 0
            || record.release_digest != release
            || job_members(&record.job_name).map_or(true, |members| {
                let mut expected = vec![record.child.pid];
                if initial.iter().any(|entry| {
                    entry.pid == caller.generation.pid && entry.parent == record.child.pid
                }) {
                    expected.push(caller.generation.pid);
                    expected.sort_unstable();
                }
                members != expected
            })
    }) {
        return Err(REJECTED.into());
    }
    Ok(records)
}
pub fn handle(
    pipe: windows_sys::Win32::Foundation::HANDLE,
    root: &Path,
    sid: Option<&str>,
    operation: Operation,
) -> Result<serde_json::Value, String> {
    let _lock = ADMISSION.lock().map_err(|_| REJECTED)?;
    nessie_windows_common::custody::validate(&operation)?;
    let mut pid = 0;
    if unsafe { GetNamedPipeClientProcessId(pipe, &mut pid) } == 0 || pid == 0 {
        return Err(REJECTED.into());
    }
    let caller = Process::open(pid)?;
    if !caller.alive()
        || Some(caller.sid.as_str()) != sid
        || caller.image.file_name().and_then(|value| value.to_str())
            != Some("nessie-executor-native.exe")
    {
        return Err(REJECTED.into());
    }
    caller.signed(PIN)?;
    let release = nessie_windows_common::release::load_at(&caller.image, PIN)?;
    let store = Store::new(root);
    let mut state = store.read()?;
    reconcile(&mut state)?;
    let response = match operation {
        Operation::Register {
            child_pid,
            job_name,
            release_digest,
            kind,
        } => {
            let machine = kind == RuntimeKind::MachineAttestation;
            if machine
                && (caller.session != 0
                    || (caller.sid != "S-1-5-18"
                        && caller.sid
                            != nessie_windows_common::service_channel::service_account_sid()?))
            {
                return Err(REJECTED.into());
            }
            if release.digest != release_digest
                || (!machine
                    && (state.fences.values().any(|fence| fence.revoked)
                        || state
                            .fences
                            .values()
                            .any(|fence| fence.owner_sid != caller.sid)))
            {
                return Err(REJECTED.into());
            }
            let child = Process::open(child_pid)?;
            let parent = process::snapshot()?
                .into_iter()
                .find(|entry| entry.pid == child_pid)
                .ok_or(REJECTED)?
                .parent;
            if parent != pid
                || child.sid != caller.sid
                || child.session != caller.session
                || child.image != release.runtime.node_executable
                || job_members(&job_name)? != vec![child_pid]
            {
                return Err(REJECTED.into());
            }
            let name: Vec<u16> = std::ffi::OsStr::new(&job_name)
                .encode_wide()
                .chain(Some(0))
                .collect();
            let job = Owned(unsafe { OpenJobObjectW(JOB_OBJECT_QUERY, 0, name.as_ptr()) });
            let mut contained = 0;
            if job.0.is_null()
                || unsafe { IsProcessInJob(child.handle.0, job.0, &mut contained) } == 0
                || contained == 0
            {
                return Err(REJECTED.into());
            }
            let record = Record {
                protocol_version: 1,
                guard_version: VERSION,
                supervisor: caller.generation.clone(),
                child: child.generation,
                owner_sid: caller.sid.clone(),
                session_id: caller.session,
                release_digest,
                job_name,
                kind,
            };
            let key = format!("{}-{}", pid, caller.generation.started_at);
            if state.runtimes.contains_key(&key) {
                return Err(REJECTED.into());
            }
            state.runtimes.insert(key, record.clone());
            serde_json::json!({"registered":true,"record":record})
        }
        Operation::Inventory { nonce } => {
            process::interactive(&caller)?;
            if !owner_registered(root, &caller.sid) {
                return Err(REJECTED.into());
            }
            let records = inventory(&state, &caller, &release.digest)?;
            if state.fences.contains_key(&nonce) {
                return Err(REJECTED.into());
            }
            state.fences.insert(
                nonce.clone(),
                Fence {
                    owner_sid: caller.sid.clone(),
                    controller: caller.generation.clone(),
                    revoked: false,
                    clear_requested: false,
                },
            );
            serde_json::json!({"status":"verified","protocolVersion":1,"nonce":nonce,"guardVersion":VERSION,
                "releaseDigest":release.digest,"records":records.iter().map(|record|serde_json::json!({
                    "protocolVersion":1,"guardVersion":VERSION,"bootId":record.child.boot_id,
                    "supervisorPid":record.supervisor.pid,"supervisorStartedAt":record.supervisor.started_at,
                    "childPid":record.child.pid,"childStartedAt":record.child.started_at,
                    "releaseDigest":record.release_digest})).collect::<Vec<_>>()})
        }
        Operation::Release { nonce } => {
            let fence = state.fences.get(&nonce).ok_or(REJECTED)?;
            if fence.controller != caller.generation || fence.owner_sid != caller.sid {
                return Err(REJECTED.into());
            }
            // It remains a durable protection fence until a separately verified
            // clear. The probe finishing cannot prove credential deletion.
            serde_json::json!({"released":true,"epoch":nonce})
        }
        Operation::Revoke { epoch } => {
            process::interactive(&caller)?;
            let fence = state.fences.get_mut(&epoch).ok_or(REJECTED)?;
            if fence.owner_sid != caller.sid {
                return Err(REJECTED.into());
            }
            fence.revoked = true;
            serde_json::json!({"revoked":true,"epoch":epoch})
        }
        Operation::Clear { epoch } => {
            // The signed helper independently proves owner-file deletion before
            // this operation. Existing complete jobs still block actual clearance.
            process::interactive(&caller)?;
            let fence = state.fences.get(&epoch).ok_or(REJECTED)?;
            if fence.owner_sid != caller.sid
                || !fence.revoked
                || state
                    .runtimes
                    .values()
                    .any(|record| record.owner_sid == caller.sid)
                || state
                    .hosts
                    .values()
                    .any(|host| host.owner_sid == caller.sid)
            {
                return Err(REJECTED.into());
            }
            // Independent unknown runtimes still block clearance. Cooperatively
            // deleting rows cannot clear an old/user/elevated token holder.
            for entry in process::snapshot()? {
                let name = entry.name.to_ascii_lowercase();
                if name == "node.exe"
                    || name == "nessie-executor-runtime.exe"
                    || name == "electron.exe"
                {
                    let observed = Process::open(entry.pid)?;
                    if observed.sid == caller.sid || observed.elevated {
                        return Err(REJECTED.into());
                    }
                }
            }
            state.fences.remove(&epoch);
            serde_json::json!({"cleared":true,"epoch":epoch})
        }
        Operation::HostAcquire { nonce } => {
            if !state.fences.is_empty() || state.hosts.contains_key(&nonce) {
                return Err(REJECTED.into());
            }
            let parent = process::snapshot()?
                .into_iter()
                .find(|entry| entry.pid == pid)
                .ok_or(REJECTED)?
                .parent;
            let runtime = state
                .runtimes
                .values()
                .find(|record| record.child.pid == parent && record.owner_sid == caller.sid)
                .ok_or(REJECTED)?;
            state.hosts.insert(
                nonce.clone(),
                Host {
                    owner_sid: caller.sid.clone(),
                    controller: caller.generation.clone(),
                    runtime_child: runtime.child.clone(),
                    job_name: runtime.job_name.clone(),
                },
            );
            serde_json::json!({"acquired":true,"nonce":nonce})
        }
        Operation::HostRelease { nonce } => {
            let host = state.hosts.get(&nonce).ok_or(REJECTED)?;
            if host.controller != caller.generation || host.owner_sid != caller.sid {
                return Err(REJECTED.into());
            }
            let mut expected = vec![host.runtime_child.pid, caller.generation.pid];
            expected.sort_unstable();
            if job_members(&host.job_name)? != expected {
                return Err(REJECTED.into());
            }
            state.hosts.remove(&nonce);
            serde_json::json!({"released":true,"nonce":nonce})
        }
    };
    if !caller.alive() {
        return Err(REJECTED.into());
    }
    store.write(&state)?;
    Ok(response)
}
