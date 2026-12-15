use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStdin, ChildStdout, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

use crate::telemetry::capture_fault;
use sentry::Level;
use tauri::{AppHandle, Manager};

use super::identity::{
    identity_from_store, record_connection_epoch, MachineIdentity, PlatformMachineIdentityStore,
};

const DIRECT_HOST_READY_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Default)]
pub(super) struct DirectHostSupervisor {
    /// A direct host is process-bound. It cannot survive a Desktop exit and
    /// must establish a fresh server lease before it may process anything.
    child: Option<Child>,
    parent_liveness: Option<ChildStdin>,
    host_id: Option<String>,
    organization_id: Option<String>,
}

impl DirectHostSupervisor {
    pub(super) fn start(
        &mut self,
        app: &AppHandle,
        host_id: &str,
        organization_id: &str,
    ) -> Result<(), String> {
        if self.is_running() {
            return Ok(());
        }
        let store =
            PlatformMachineIdentityStore::new(app).inspect_err(super::report_identity_fault)?;
        let identity = identity_from_store(&store)
            .inspect_err(super::report_identity_fault)?
            .ok_or_else(|| "Prepare local Ollama hosting before starting it.".to_owned())?;
        let input = direct_host_configuration(
            &super::configured_api_origin(cfg!(debug_assertions)),
            &identity,
            host_id,
            organization_id,
        )
        .inspect_err(super::report_identity_fault)?;
        let serialized = serde_json::to_vec(&input).map_err(|_| {
            capture_fault("local_inference", "direct_host", "protocol", Level::Error);
            "Nessie Desktop could not prepare protected local host material.".to_owned()
        })?;
        let receipt_directory = direct_host_receipt_directory(app).inspect_err(|_| {
            capture_fault(
                "local_inference",
                "storage",
                "receipt_directory",
                Level::Error,
            );
        })?;
        let mut command = crate::executor_companion::executor_command(app)?;
        command.args(["serve-direct-local-inference", "--config-stdin"]);
        command.stdin(Stdio::piped()).stdout(Stdio::piped());
        command.env(
            "NESSIE_DIRECT_LOCAL_INFERENCE_RECEIPT_DIR",
            receipt_directory,
        );
        let mut child = command.spawn().map_err(|_| {
            capture_fault("local_inference", "direct_host", "spawn", Level::Error);
            "Nessie Desktop could not start its protected local Ollama host.".to_owned()
        })?;
        let mut stdin = child.stdin.take().ok_or_else(|| {
            host_protocol_error(
                &mut child,
                "Nessie Desktop could not provide local host material securely.",
            )
        })?;
        stdin
            .write_all(&serialized)
            .and_then(|_| stdin.write_all(b"\n"))
            .map_err(|_| {
                host_protocol_error(
                    &mut child,
                    "Nessie Desktop could not provide local host material securely.",
                )
            })?;
        let stdout = child.stdout.take().ok_or_else(|| {
            host_protocol_error(
                &mut child,
                "Nessie Desktop could not read local host state.",
            )
        })?;
        let next_epoch = match wait_for_direct_host_ready(stdout, identity.connection_epoch) {
            Ok(epoch) => epoch,
            Err((fault, message)) => {
                capture_fault("local_inference", "direct_host", fault, Level::Warning);
                drop(stdin);
                reap_failed_start(&mut child);
                return Err(message);
            }
        };
        if let Err(error) = record_connection_epoch(&store, &identity, next_epoch) {
            capture_fault(
                "local_inference",
                "direct_host",
                "persist_epoch",
                Level::Error,
            );
            drop(stdin);
            reap_failed_start(&mut child);
            return Err(error);
        }
        self.child = Some(child);
        self.parent_liveness = Some(stdin);
        self.host_id = Some(host_id.to_owned());
        self.organization_id = Some(organization_id.to_owned());
        Ok(())
    }

    pub(super) fn stop(&mut self) {
        // A child that exited while idle must be attributed before closing stdin.
        self.is_running();
        // Closing stdin is the direct host's cross-platform graceful stop signal.
        // It sends its signed goodbye before returning; Desktop never force-kills a
        // model process and a failed goodbye still expires through the 60s lease.
        self.parent_liveness.take();
    }

    pub(super) fn is_running(&mut self) -> bool {
        let Some(child) = self.child.as_mut() else {
            return false;
        };
        match child.try_wait() {
            Ok(None) => true,
            Ok(Some(status)) => {
                if self.parent_liveness.take().is_some() {
                    let level = if status.success() {
                        Level::Warning
                    } else {
                        Level::Error
                    };
                    capture_fault("local_inference", "direct_host", "unexpected_exit", level);
                }
                self.child.take();
                self.host_id.take();
                self.organization_id.take();
                false
            }
            Err(_) => {
                capture_fault("local_inference", "direct_host", "wait", Level::Warning);
                // Keep the child until its exit can be confirmed.
                true
            }
        }
    }

    pub(super) fn host_context(&self) -> Result<(String, String), String> {
        match (self.host_id.clone(), self.organization_id.clone()) {
            (Some(host), Some(organization)) => Ok((host, organization)),
            _ => Err("Nessie Desktop could not verify the local host confirmation.".to_owned()),
        }
    }
}

fn host_protocol_error(child: &mut Child, message: &str) -> String {
    capture_fault("local_inference", "direct_host", "protocol", Level::Error);
    reap_failed_start(child);
    message.to_owned()
}

fn reap_failed_start(child: &mut Child) {
    let _ = child.kill();
    if child.wait().is_err() {
        capture_fault("local_inference", "direct_host", "wait", Level::Warning);
    }
}

fn direct_host_configuration(
    api_base_url: &str,
    identity: &MachineIdentity,
    host_id: &str,
    organization_id: &str,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "apiBaseUrl": api_base_url,
        "connectionEpoch": identity.connection_epoch.to_string(),
        "hostId": host_id,
        "machinePrivateKey": identity.private_key_pkcs8_base64url()?,
        "organizationId": organization_id,
        "receiptJournalKey": identity.receipt_journal_key_base64url()?,
    }))
}

fn direct_host_receipt_directory(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| {
            "Nessie Desktop could not resolve protected local inference storage.".to_owned()
        })?
        .join("local-inference");
    std::fs::create_dir_all(&directory).map_err(|_| {
        "Nessie Desktop could not prepare protected local inference storage.".to_owned()
    })?;
    Ok(directory)
}

fn parse_ready_epoch(line: &str, previous_epoch: u64) -> Result<u64, String> {
    if line.len() > 4_096 {
        return Err("Nessie Desktop could not verify local host state.".to_owned());
    }
    serde_json::from_str::<serde_json::Value>(line)
        .ok()
        .and_then(|value| value.get("connectionEpoch")?.as_str()?.parse::<u64>().ok())
        .filter(|epoch| *epoch > previous_epoch)
        .ok_or_else(|| "Nessie Desktop could not verify local host state.".to_owned())
}

fn wait_for_direct_host_ready(
    stdout: ChildStdout,
    previous_epoch: u64,
) -> Result<u64, (&'static str, String)> {
    let (sender, receiver) = mpsc::sync_channel(1);
    thread::Builder::new()
        .name("nessie-local-host-ready".into())
        .spawn(move || {
            let result = (|| {
                let mut reader = BufReader::new(stdout.take(4_097));
                let mut line = String::new();
                reader.read_line(&mut line).map_err(|_| {
                    (
                        "protocol",
                        "Nessie Desktop could not read local host state.".to_owned(),
                    )
                })?;
                parse_ready_epoch(&line, previous_epoch).map_err(|message| ("protocol", message))
            })();
            let _ = sender.send(result);
        })
        .map_err(|_| {
            (
                "readiness",
                "Nessie Desktop could not read local host state.".to_owned(),
            )
        })?;
    receiver
        .recv_timeout(DIRECT_HOST_READY_TIMEOUT)
        .map_err(|_| {
            (
                "readiness",
                "Nessie Desktop local host did not become ready in time.".to_owned(),
            )
        })?
}

#[cfg(test)]
mod tests {
    use super::{direct_host_configuration, parse_ready_epoch};
    use crate::local_inference::identity::{
        identity_from_store, record_connection_epoch, MachineIdentity, MachineIdentityStore,
    };
    use std::sync::Mutex;

    #[derive(Default)]
    struct FixtureStore(Mutex<Option<Vec<u8>>>);

    impl MachineIdentityStore for FixtureStore {
        fn delete(&self) -> Result<(), String> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }

        fn load(&self) -> Result<Option<Vec<u8>>, String> {
            Ok(self.0.lock().unwrap().clone())
        }

        fn store(&self, value: &[u8]) -> Result<(), String> {
            *self.0.lock().unwrap() = Some(value.to_vec());
            Ok(())
        }
    }

    #[test]
    fn direct_host_ready_epoch_must_advance() {
        assert_eq!(
            parse_ready_epoch(r#"{"connectionEpoch":"2"}"#, 1).unwrap(),
            2
        );
        assert!(parse_ready_epoch(r#"{"connectionEpoch":"1"}"#, 1).is_err());
        assert!(parse_ready_epoch(r#"{"connectionEpoch":"3"}"#, 3).is_err());
    }

    #[test]
    fn reconnect_persists_epoch_before_the_next_host_config_is_serialized() {
        let store = FixtureStore::default();
        let first = MachineIdentity::new(1, 1);
        record_connection_epoch(&store, &first, 2).unwrap();

        let restarted = identity_from_store(&store).unwrap().unwrap();
        let config =
            direct_host_configuration("http://127.0.0.1:5464", &restarted, "host", "org").unwrap();
        assert_eq!(config["connectionEpoch"], "2");
    }

    #[cfg(any(windows, unix))]
    #[test]
    fn stopping_an_already_exited_host_clears_its_context() {
        use super::DirectHostSupervisor;
        use std::process::{Command, Stdio};

        #[cfg(windows)]
        let child = Command::new("cmd")
            .args(["/C", "exit", "1"])
            .stdin(Stdio::piped())
            .spawn();
        #[cfg(unix)]
        let child = Command::new("sh")
            .args(["-c", "exit 1"])
            .stdin(Stdio::piped())
            .spawn();
        let mut child = child.unwrap();
        let parent_liveness = child.stdin.take();
        assert!(!child.wait().unwrap().success());
        let mut supervisor = DirectHostSupervisor {
            child: Some(child),
            parent_liveness,
            host_id: Some("host".into()),
            organization_id: Some("org".into()),
        };

        supervisor.stop();
        assert!(!supervisor.is_running());
        assert!(supervisor.child.is_none());
        assert!(supervisor.parent_liveness.is_none());
        assert!(supervisor.host_context().is_err());
        supervisor.stop();
    }
}
