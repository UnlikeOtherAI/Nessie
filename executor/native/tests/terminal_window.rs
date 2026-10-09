//! A hidden executor helper must create a visible console with real TTY handles.
#![cfg(windows)]

use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[test]
fn a_hidden_helper_opens_an_independent_visible_console() {
    let directory = tempfile::tempdir().unwrap();
    let report = directory.path().join("console.json");
    let script = directory.path().join("probe.ps1");
    let report_literal = report.to_string_lossy().replace('\'', "''");
    std::fs::write(&script, format!(r#"
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class Probe {{
[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle); }}'
@{{ visible=[Probe]::IsWindowVisible([Probe]::GetConsoleWindow()); columns=[Console]::BufferWidth;
inputRedirected=[Console]::IsInputRedirected; outputRedirected=[Console]::IsOutputRedirected }} |
ConvertTo-Json | Set-Content -Encoding UTF8 '{report_literal}'
"#)).unwrap();
    let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_owned());
    let output = Command::new(env!("CARGO_BIN_EXE_nessie-executor-native"))
        .args(["terminal-window", "--", &format!(r"{system_root}\System32\WindowsPowerShell\v1.0\powershell.exe"),
            "-NoProfile", "-NonInteractive", "-File", script.to_str().unwrap()])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW, as the executor launches the helper.
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let deadline = Instant::now() + Duration::from_secs(30);
    let observed = loop {
        if let Ok(text) = std::fs::read_to_string(&report) {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')) {
                break value;
            }
        }
        assert!(Instant::now() < deadline, "the console did not report its native state");
        std::thread::sleep(Duration::from_millis(100));
    };
    assert_eq!(observed["visible"], true);
    assert_eq!(observed["columns"], 120);
    assert_eq!(observed["inputRedirected"], false);
    assert_eq!(observed["outputRedirected"], false);
}
