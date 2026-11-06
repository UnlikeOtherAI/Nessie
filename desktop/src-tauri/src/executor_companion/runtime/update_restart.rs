//! A completed software drain keeps its restart intent through admission refusals.
use super::{ExecutorCompanionState, child_status, claim_connection, executor_state_dir, start_child,
    unowned_daemon_is_stopping, verified_runtime};
use std::{io::{Read, Write}, process::{Command, Stdio}, sync::atomic::Ordering, time::{Duration, Instant}};
use tauri::{AppHandle, Manager};

fn update_complete(app: &AppHandle) -> bool {
    let Ok(runtime) = verified_runtime(app) else { return false; };
    let name = if cfg!(windows) { "nessie-executor-native.exe" } else { "nessie-executor-native" };
    // This is the app's verified, unprivileged native IPC client. No Node is
    // launched merely to inspect an update while runtime creation is fenced.
    let mut command = Command::new(runtime.root.join(name));
    command.arg("update-control").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    for key in ["NODE_OPTIONS", "NODE_PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH"] {
        command.env_remove(key);
    }
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x08000000); }
    let Ok(mut child) = command.spawn() else { return false; };
    let supplied = child.stdin.take().is_some_and(|mut input| input.write_all(b"{\"operation\":\"status\"}\n").is_ok());
    let Some(output) = child.stdout.take() else { let _ = child.kill(); let _ = child.wait(); return false; };
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        output.take(16_385).read_to_end(&mut bytes).map(|_| bytes)
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    let succeeded = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Err(_) => { let _ = child.kill(); let _ = child.wait(); break false; },
            _ if Instant::now() >= deadline => { let _ = child.kill(); let _ = child.wait(); break false; },
            _ => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    let Ok(Ok(bytes)) = reader.join() else { return false; };
    if !supplied || !succeeded || bytes.len() > 16_384 { return false; }
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else { return false; };
    value["format"] == 1 && value["canInstall"] == true && value["draining"] == false
}

fn restart(app: &AppHandle, state: &ExecutorCompanionState, id: &str) -> Result<(), String> {
    let directory = executor_state_dir(app, id)?;
    {
        let mut children = state.children.lock().map_err(|_| "Executor state unavailable.")?;
        let status = child_status(&mut children, id);
        let Some(child) = children.get(id) else { return Ok(()); };
        if !child.resume_for_update || status != "stopped" || unowned_daemon_is_stopping(&directory) { return Ok(()); }
    }
    claim_connection(app, &directory)?;
    let mut children = state.children.lock().map_err(|_| "Executor state unavailable.")?;
    // A person may have pressed Stop while the connection claim was in flight.
    if state.shutting_down.load(Ordering::Acquire) || !children.get(id).is_some_and(|child| child.resume_for_update)
        || child_status(&mut children, id) != "stopped" || unowned_daemon_is_stopping(&directory) { return Ok(()); }
    let mut child = start_child(app, &directory)?;
    child.resume_for_update = true;
    children.insert(id.to_owned(), child);
    Ok(())
}

pub(super) fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        let state = app.state::<ExecutorCompanionState>();
        if state.shutting_down.load(Ordering::Acquire) { return; }
        let mut pending = Vec::new();
        if let Ok(mut children) = state.children.lock() {
            for id in children.keys().cloned().collect::<Vec<_>>() {
                let status = child_status(&mut children, &id);
                if children.get(&id).is_some_and(|child| child.resume_for_update) { pending.push((id, status)); }
            }
        }
        let ready = pending.iter().any(|(_, status)| *status == "running") && update_complete(&app);
        for (id, status) in pending {
            if status == "running" && ready {
                if let Ok(mut children) = state.children.lock() {
                    if let Some(child) = children.get_mut(&id) { child.resume_for_update = false; }
                }
            } else if status == "stopped" { let _ = restart(&app, state.inner(), &id); }
        }
        std::thread::sleep(Duration::from_secs(5));
    });
}

#[cfg(test)]
mod tests {
    use super::super::{child_status, ManagedExecutorDaemon};
    use std::{collections::BTreeMap, process::Command};
    fn exited(code: i32) -> ManagedExecutorDaemon {
        #[cfg(windows)]
        let mut command = { let mut value = Command::new("cmd.exe"); value.args(["/d", "/c", &format!("exit {code}")]); value };
        #[cfg(unix)]
        let mut command = { let mut value = Command::new("/bin/sh"); value.args(["-c", &format!("exit {code}")]); value };
        let mut child = command.spawn().unwrap();
        child.wait().unwrap();
        ManagedExecutorDaemon { child, parent_liveness: None, resume_for_update: false }
    }
    #[test]
    fn only_an_intentional_update_exit_keeps_the_existing_connection_for_restart() {
        let mut children = BTreeMap::from([("updated".into(), exited(75)), ("stopped".into(), exited(0))]);
        assert_eq!(child_status(&mut children, "updated"), "stopped");
        assert!(children["updated"].resume_for_update);
        assert_eq!(child_status(&mut children, "stopped"), "stopped");
        assert!(!children.contains_key("stopped"));
        let mut retry = exited(125);
        retry.resume_for_update = true;
        children.insert("retry".into(), retry);
        assert_eq!(child_status(&mut children, "retry"), "stopped");
        assert!(children["retry"].resume_for_update, "temporary native admission refusal keeps the update intent");
    }
}
