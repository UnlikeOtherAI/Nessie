use crate::protocol::NativeError;

#[cfg(not(windows))]
pub fn run(_argv: &[String]) -> Result<i32, NativeError> {
    Err(NativeError::new("EXECUTOR_NATIVE_UNSUPPORTED_PLATFORM"))
}

/// The parent session host owns containment. This child only provides ConPTY.
/// argv is already validated by the command parser; input and output are bytes.
#[cfg(windows)]
pub fn run(argv: &[String]) -> Result<i32, NativeError> {
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::{self, Read, Write};
    const FAILED: &str = "EXECUTOR_TERMINAL_FAILED";
    let failed = |stage| move |error: anyhow::Error| {
        let os_code = error.chain().find_map(|cause| {
            cause.downcast_ref::<io::Error>().and_then(io::Error::raw_os_error).or_else(|| {
                // portable-pty 0.9 formats CreatePseudoConsole's HRESULT instead of
                // retaining an io::Error. Accept only that exact numeric field.
                cause.to_string().strip_prefix("failed to create psuedo console: HRESULT ")?.parse().ok()
            })
        });
        NativeError { code: FAILED, stage: Some(stage), os_code }
    };
    let pair = native_pty_system().openpty(PtySize {
        rows: 36, cols: 120, pixel_width: 0, pixel_height: 0,
    }).map_err(failed("conpty_open"))?;
    let mut command = CommandBuilder::new(&argv[0]);
    command.args(&argv[1..]);
    command.cwd(std::env::current_dir().map_err(|error| NativeError::io(FAILED, "conpty_working_directory", error))?);
    let mut child = pair.slave.spawn_command(command).map_err(failed("conpty_spawn"))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(failed("conpty_reader"))?;
    let mut writer = pair.master.take_writer().map_err(failed("conpty_writer"))?;
    let mut killer = child.clone_killer();
    std::thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut writer);
        let _ = killer.kill();
    });
    let output = std::thread::spawn(move || {
        let mut bytes = [0_u8; 8192];
        let mut stdout = io::stdout().lock();
        while let Ok(count) = reader.read(&mut bytes) {
            if count == 0 || stdout.write_all(&bytes[..count]).is_err() { break; }
            if stdout.flush().is_err() { break; }
        }
    });
    let status = child.wait().map_err(|error| NativeError::io(FAILED, "conpty_wait", error))?;
    drop(pair.master);
    let _ = output.join();
    Ok(status.exit_code() as i32)
}
