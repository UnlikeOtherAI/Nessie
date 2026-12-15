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
use std::{env, io::{self, Write}};

const COMPONENT: nessie_executor_telemetry::Component =
    nessie_executor_telemetry::Component::NativeHelper;

fn report(stage: &'static str, error: &NativeError) {
    // Conflicts, invalid input and unsupported commands are ordinary refusals.
    if error.code == "EXECUTOR_PROMOTION_CONFLICT"
        && (error.os_code.is_none() || error.os_code == Some(libc::EEXIST))
    {
        return;
    }
    if error.code == "EXECUTOR_PROMOTION_UNSAFE_PATH"
        && matches!(error.os_code, None | Some(libc::ENOENT | libc::ENOTDIR | libc::ELOOP))
    {
        return;
    }
    if !matches!(error.code, "EXECUTOR_NATIVE_UNSUPPORTED_PLATFORM"
        | "EXECUTOR_PROMOTION_MANIFEST_INVALID" | "EXECUTOR_JOB_PARENT_GONE") {
        nessie_executor_telemetry::capture_fault(COMPONENT, error.stage.unwrap_or(stage), error.code, error.os_code);
    }
}

fn write_response(mut output: impl Write, response: &impl serde::Serialize) -> Result<(), NativeError> {
    let encoded = serde_json::to_vec(response)
        .map_err(|_| NativeError::new("EXECUTOR_NATIVE_RESPONSE_FAILED"))?;
    output.write_all(&encoded).and_then(|()| output.write_all(b"\n")).and_then(|()| output.flush())
        .map_err(|error| NativeError::io("EXECUTOR_NATIVE_RESPONSE_FAILED", "protocol_write", error))
}

fn respond(response: &impl serde::Serialize) -> Result<(), NativeError> {
    write_response(io::stdout().lock(), response)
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
    })
}

#[cfg(unix)]
fn run_promotion() -> Result<(), NativeError> {
    let request = promotion::read_promotion_request()?;
    promotion::apply(3, 4, &request)?;
    respond(&PromotionResponse {
        code: None,
        manifest_digest: request.manifest_digest,
        promotion_id: request.promotion_id,
        run_id: request.run_id,
        status: PromotionStatus::Applied,
    })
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
            respond(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Secured,
            })
        }
        Command::SecureServiceDirectory(path) => {
            state_security::secure_service_directory(path)?;
            respond(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Secured,
            })
        }
        Command::VerifyOwnerOnly(path) => {
            state_security::verify_owner_only(path)?;
            respond(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Verified,
            })
        }
        Command::VerifyOwnerOnlyFile(path) => {
            state_security::verify_owner_only_file(path)?;
            respond(&StateSecurityResponse {
                code: None,
                status: StateSecurityStatus::Verified,
            })
        }
    }
}

/// A refusal answers in the shape of the command that was asked for, so a
/// caller parses one response type per command and never a foreign one. An
/// unparsable argv keeps answering in the promotion shape, as it always has.
fn reject(command: Option<&Command>, error: &NativeError) -> Result<(), NativeError> {
    match command {
        Some(Command::JobRun(_)) | Some(Command::TerminalRun(_)) => {
            write_response(io::stderr().lock(), &JobRunResponse {
                code: Some(error.code.to_owned()),
                status: JobRunStatus::Rejected,
            })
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
            respond(&StateSecurityResponse {
                code: Some(error.code.to_owned()),
                status: StateSecurityStatus::Rejected,
            })
        }
        Some(Command::WorkspaceApply) | None => respond(&PromotionResponse {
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
        if error.code != "EXECUTOR_NATIVE_RESPONSE_FAILED" {
            if let Err(write_error) = reject(command.as_ref(), &error) {
                report("protocol_write", &write_error);
            }
        }
        let refused = matches!(command, Some(Command::JobRun(_)));
        exit_with_child(if refused { JOB_RUN_REFUSED_EXIT_CODE } else { 1 });
    }
}
