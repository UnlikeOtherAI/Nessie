//! Best-effort paste only into the application that was foreground at capture.
//! Clipboard recovery is retained when permissions, focus or integrity levels differ.
#[derive(Clone, Copy)]
pub struct Target(usize);
impl Target {
    pub fn capture() -> Self {
        #[cfg(target_os = "macos")]
        {
            Self(unsafe { nessie_dictation_target() } as usize)
        }
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::{
                System::Threading::GetCurrentProcessId, UI::WindowsAndMessaging::*,
            };
            let window = GetForegroundWindow();
            let mut process = 0;
            GetWindowThreadProcessId(window, &mut process);
            Self(if process == GetCurrentProcessId() {
                0
            } else {
                window as usize
            })
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            Self(0)
        }
    }
    pub fn paste(self) -> bool {
        #[cfg(target_os = "macos")]
        {
            unsafe { nessie_dictation_paste(self.0 as i32) }
        }
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::UI::{
                Input::KeyboardAndMouse::*, WindowsAndMessaging::GetForegroundWindow,
            };
            if self.0 == 0 || GetForegroundWindow() as usize != self.0 {
                return false;
            }
            if [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN]
                .iter()
                .any(|key| GetAsyncKeyState(*key as i32) < 0)
            {
                return false;
            }
            let key = |code, flags| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: code,
                        wScan: 0,
                        dwFlags: flags,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            };
            let keys = [
                key(VK_CONTROL, 0),
                key(0x56, 0),
                key(0x56, KEYEVENTF_KEYUP),
                key(VK_CONTROL, KEYEVENTF_KEYUP),
            ];
            SendInput(
                keys.len() as u32,
                keys.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            ) == keys.len() as u32
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            let _ = self.0;
            false
        }
    }
}
impl Target {
    /// One named key for the phone keyboard, under the same focus and modifier
    /// rules as paste: never into Nessie itself or while a modifier is held.
    pub fn press(self, key: crate::receiver::Key) -> bool {
        use crate::receiver::Key;
        #[cfg(target_os = "macos")]
        {
            let code = match key {
                Key::Enter => 36,
                Key::Backspace => 51,
                Key::Tab => 48,
                Key::Escape => 53,
            };
            unsafe { nessie_dictation_key(self.0 as i32, code) }
        }
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::UI::{
                Input::KeyboardAndMouse::*, WindowsAndMessaging::GetForegroundWindow,
            };
            if self.0 == 0 || GetForegroundWindow() as usize != self.0 {
                return false;
            }
            if [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN]
                .iter()
                .any(|held| GetAsyncKeyState(*held as i32) < 0)
            {
                return false;
            }
            let code = match key {
                Key::Enter => VK_RETURN,
                Key::Backspace => VK_BACK,
                Key::Tab => VK_TAB,
                Key::Escape => VK_ESCAPE,
            };
            let input = |flags| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: code,
                        wScan: 0,
                        dwFlags: flags,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            };
            let keys = [input(0), input(KEYEVENTF_KEYUP)];
            SendInput(
                keys.len() as u32,
                keys.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            ) == keys.len() as u32
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            let _ = (self.0, key);
            false
        }
    }
}
#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn nessie_dictation_accessibility_allowed() -> bool;
    fn nessie_dictation_target() -> i32;
    fn nessie_dictation_paste(target: i32) -> bool;
    fn nessie_dictation_key(target: i32, code: u16) -> bool;
}

/// macOS requires Accessibility for automatic insertion; other desktop systems
/// do not have this grant. Microphone access is requested when recording starts.
pub fn accessibility_allowed() -> Option<bool> {
    #[cfg(target_os = "macos")]
    {
        Some(unsafe { nessie_dictation_accessibility_allowed() })
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

/// Rounds the corners of a native window.
///
/// # Safety
/// The caller dispatches this to AppKit's main thread with a live NSWindow.
#[cfg(target_os = "macos")]
pub unsafe fn round_window(window: usize) {
    unsafe extern "C" {
        fn nessie_dictation_round_window(pointer: *mut std::ffi::c_void);
    }
    unsafe {
        nessie_dictation_round_window(window as *mut std::ffi::c_void);
    }
}
