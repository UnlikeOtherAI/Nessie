mod command;
mod job_run;
mod terminal_run;
// The workspace commands act on inherited directory descriptors with `openat`
// and friends, which have no Windows equivalent: the Windows helper exists for
// the state-security commands and `job-run`, and the parser above still knows
// every command so the argument contract is one table on every host.
#[cfg(unix)]
mod preflight;
#[cfg(unix)]
mod promotion;
#[cfg(unix)]
mod promotion_fs;
mod protocol;
mod state_security;

use command::{parse_command, Command};
use protocol::{
    JobRunResponse, JobRunStatus, NativeError, PreflightResponse, PreflightStatus,
    PromotionResponse, PromotionStatus, StateSecurityResponse, StateSecurityStatus,
    JOB_RUN_REFUSED_EXIT_CODE,
};
use std::env;

const COMPONENT: nessie_executor_telemetry::Component =
    nessie_executor_telemetry::Component::NativeHelper;

fn report(stage: &'static str, error: &NativeError) {
    // Conflicts, invalid input and unsupported commands are ordinary refusals.
    if error.code == "EXECUTOR_PROMOTION_CONFLICT"
        && (error.os_code.is_none() || error.os_code == Some(libc::EEXIST))
    {
        return;
    }
    if !matches!(error.code, "EXECUTOR_NATIVE_UNSUPPORTED_PLATFORM"
        | "EXECUTOR_PROMOTION_UNSAFE_PATH"
        | "EXECUTOR_PROMOTION_MANIFEST_INVALID" | "EXECUTOR_JOB_PARENT_GONE") {
        nessie_executor_telemetry::capture_fault(COMPONENT, error.stage.unwrap_or(stage), error.code, error.os_code);
    }
}

fn respond(response: &PreflightResponse) {
    let encoded = serde_json::to_string(response).expect("response is serializable");
    println!("{encoded}");
}

fn respond_promotion(response: &PromotionResponse) {
    let encoded = serde_json::to_string(response).expect("response is serializable");
    println!("{encoded}");
}

fn respond_state_security(response: &StateSecurityResponse) {
    let encoded = serde_json::to_string(response).expect("response is serializable");
    println!("{encoded}");
}

#[cfg(unix)]
fn run_preflight() -> Result<(), NativeError> {
    let request = preflight::read_request()?;
    preflight::preflight(3, 4, &request)?;
    respond(&PreflightResponse {
        code: None,
        manifest_digest: request.manifest_digest,
        run_id: request.run_id,
        status: PreflightStatus::Ready,
    });
    Ok(())
}

#[cfg(unix)]
fn run_promotion() -> Result<(), NativeError> {
    let request = promotion::read_promotion_request()?;
    promotion::apply(3, 4, &request)?;
    respond_promotion(&PromotionResponse {
        code: None,
        manifest_digest: request.manifest_digest,
        promotion_id: request.promotion_id,
        run_id: request.run_id,
        status: PromotionStatus::Applied,
    });
    Ok(())
}

#[cfg(not(unix))]
fn run_preflight() -> Result<(), NativeError> {
    Err(NativeError::new("EXECUTOR_NATIVE_UNSUPPORTED_PLATFORM"))
}

#[cfg(not(unix))]
fn run_promotion() -> Result<(), NativeError> {
    Err(NativeError::new("EXECUTOR_NATIVE_UNSUPPORTED_PLATFORM"))
}

fn run(command: &Command) -> Result<(), NativeError> {
    match command {
        // The program owns stdout and the exit code from here on, so the
        // helper says nothing on success and leaves with the program's code.
        Command::JobRun(argv) => exit_with_child(job_run::run(argv)?),
        Command::TerminalRun(argv) => exit_with_child(terminal_run::run(argv)?),
        Command::WorkspacePreflight => run_preflight(),
        Command::WorkspaceApply => run_promotion(),
        Command::SecureDirectory(path) => {
            state_security::secure_directory(path)?;
            respond_state_security(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Secured,
            });
            Ok(())
        }
        Command::SecureServiceDirectory(path) => {
            state_security::secure_service_directory(path)?;
            respond_state_security(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Secured,
            });
            Ok(())
        }
        Command::VerifyOwnerOnly(path) => {
            state_security::verify_owner_only(path)?;
            respond_state_security(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Verified,
            });
            Ok(())
        }
        Command::VerifyOwnerOnlyFile(path) => {
            state_security::verify_owner_only_file(path)?;
            respond_state_security(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Verified,
            });
            Ok(())
        }
    }
}

/// A refusal answers in the shape of the command that was asked for, so a
/// caller parses one response type per command and never a foreign one. An
/// unparsable argv keeps answering in the promotion shape, as it always has.
fn reject(command: Option<&Command>, error: &NativeError) {
    match command {
        Some(Command::JobRun(_)) | Some(Command::TerminalRun(_)) => {
            let encoded = serde_json::to_string(&JobRunResponse {
                code: Some(error.code.to_owned()),
                status: JobRunStatus::Rejected,
            })
            .expect("response is serializable");
            eprintln!("{encoded}");
        }
        Some(Command::WorkspacePreflight) => respond(&PreflightResponse {
            code: Some(error.code.to_owned()),
            manifest_digest: String::new(),
            run_id: String::new(),
            status: PreflightStatus::Rejected,
        }),
        Some(Command::SecureDirectory(_))
        | Some(Command::SecureServiceDirectory(_))
        | Some(Command::VerifyOwnerOnly(_))
        | Some(Command::VerifyOwnerOnlyFile(_)) => {
            respond_state_security(&StateSecurityResponse {
                code: Some(error.code.to_owned()),
                status: StateSecurityStatus::Rejected,
            })
        }
        Some(Command::WorkspaceApply) | None => respond_promotion(&PromotionResponse {
            code: Some(error.code.to_owned()),
            manifest_digest: String::new(),
            promotion_id: String::new(),
            run_id: String::new(),
            status: PromotionStatus::Rejected,
        }),
    }
}

fn exit_with_child(code: i32) -> ! {
    nessie_executor_telemetry::flush();
    std::process::exit(code);
}

fn main() {
    let _telemetry = nessie_executor_telemetry::init(COMPONENT, env!("CARGO_PKG_VERSION"));
    let arguments: Vec<String> = env::args().skip(1).collect();
    let outcome = match parse_command(&arguments) {
        Ok(command) => run(&command).map_err(|error| (Some(command), error)),
        Err(error) => Err((None, error)),
    };
    if let Err((command, error)) = outcome {
        let stage = match command.as_ref() {
            Some(Command::JobRun(_)) => Some("job_run"),
            Some(Command::TerminalRun(_)) => Some("conpty"),
            Some(Command::WorkspacePreflight) => Some("workspace_preflight"),
            Some(Command::WorkspaceApply) => Some("workspace_promotion"),
            Some(_) => Some("state_security"),
            None => None,
        };
        if let Some(stage) = stage {
            report(stage, &error);
        }
        reject(command.as_ref(), &error);
        let refused = matches!(command, Some(Command::JobRun(_)));
        exit_with_child(if refused { JOB_RUN_REFUSED_EXIT_CODE } else { 1 });
    }
}
