use crate::protocol::NativeError;

#[cfg(not(windows))]
pub fn run(_argv: &[String]) -> Result<(), NativeError> {
    Err(NativeError::new("EXECUTOR_NATIVE_UNSUPPORTED_PLATFORM"))
}

/// Windows CRT argv quoting, without invoking a shell.
#[cfg_attr(not(windows), allow(dead_code))]
fn quote(arg: &str) -> String {
    let mut result = String::from("\"");
    let mut slashes = 0;
    for ch in arg.chars() {
        if ch == '\\' {
            slashes += 1;
        } else {
            result.push_str(&"\\".repeat(if ch == '"' { slashes * 2 + 1 } else { slashes }));
            result.push(ch);
            slashes = 0;
        }
    }
    result.push_str(&"\\".repeat(slashes * 2));
    result.push('"');
    result
}

/// A genuinely new native console, with its own stdin/out handles. Inheriting
/// redirected handles can give a TTY client a false-positive "visible" state.
#[cfg(windows)]
pub fn run(argv: &[String]) -> Result<(), NativeError> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, CREATE_NEW_CONSOLE, PROCESS_INFORMATION, STARTUPINFOW,
        STARTF_USESHOWWINDOW, STARTF_USECOUNTCHARS,
    };
    let application: Vec<u16> = argv[0].encode_utf16().chain(Some(0)).collect();
    let mut command: Vec<u16> = argv.iter().map(|arg| quote(arg)).collect::<Vec<_>>().join(" ")
        .encode_utf16().chain(Some(0)).collect();
    if command.len() > 32_767 { return Err(NativeError::new("EXECUTOR_NATIVE_USAGE")); }
    let mut startup: STARTUPINFOW = unsafe { std::mem::zeroed() };
    startup.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    // Override the hidden startup state of the executor's own helper process.
    startup.dwFlags = STARTF_USESHOWWINDOW | STARTF_USECOUNTCHARS;
    startup.wShowWindow = 1; // SW_SHOWNORMAL
    startup.dwXCountChars = 120;
    startup.dwYCountChars = 36;
    let mut process: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
    let started = unsafe {
        CreateProcessW(application.as_ptr(), command.as_mut_ptr(), std::ptr::null(),
            std::ptr::null(), 0, CREATE_NEW_CONSOLE, std::ptr::null(),
            std::ptr::null(), &startup, &mut process)
    };
    if started == 0 { return Err(NativeError::new("EXECUTOR_TERMINAL_WINDOW_FAILED")); }
    unsafe { CloseHandle(process.hThread); CloseHandle(process.hProcess); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::quote;

    #[test]
    fn arguments_remain_literal() {
        assert_eq!(quote(""), "\"\"");
        assert_eq!(quote("a b"), "\"a b\"");
        assert_eq!(quote("a\\\"b"), "\"a\\\\\\\"b\"");
        assert_eq!(quote("C:\\folder\\"), "\"C:\\folder\\\\\"");
        assert_eq!(quote("x; $HOME"), "\"x; $HOME\"");
    }
}
