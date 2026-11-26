//! Windows uses separate icons for the small window chrome and the taskbar.
//! Tauri's default decodes only the first ICO frame (16px) and sets ICON_SMALL.
//! Load the native multi-resolution resource instead, retaining both handles
//! for the application's lifetime so every window can share them safely.

use std::io;
use std::ptr::null;

use tauri::{Manager, WebviewWindow};
use windows_sys::Win32::Foundation::HINSTANCE;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, WM_SETICON,
};

// tauri-build embeds the configured bundle ICO under this resource identifier.
const APP_ICON_RESOURCE: *const u16 = 32512usize as *const u16;

/// Use the installed shortcut's taskbar group even when the app is opened directly.
pub fn set_taskbar_identity(identifier: &str) -> io::Result<()> {
    let identifier: Vec<u16> = identifier.encode_utf16().chain(Some(0)).collect();
    let status = unsafe { SetCurrentProcessExplicitAppUserModelID(identifier.as_ptr()) };
    if status < 0 {
        return Err(io::Error::other(format!(
            "Set taskbar identity failed ({status:#x})"
        )));
    }
    Ok(())
}

pub struct WindowIcons {
    // Win32 icon handles are process-wide, not thread-affine. Store their values
    // so Tauri can own this state across its event-loop and command threads.
    small: usize,
    large: usize,
}

impl WindowIcons {
    pub fn load() -> io::Result<Self> {
        let module = unsafe { GetModuleHandleW(null()) };
        if module.is_null() {
            return Err(io::Error::last_os_error());
        }
        Self::load_from(module, APP_ICON_RESOURCE, 0)
    }

    fn load_from(module: HINSTANCE, source: *const u16, flags: u32) -> io::Result<Self> {
        let small = load_icon(module, source, 32, flags)?;
        match load_icon(module, source, 256, flags) {
            Ok(large) => Ok(Self { small, large }),
            Err(error) => {
                unsafe { DestroyIcon(small as _) };
                Err(error)
            }
        }
    }
}

impl Drop for WindowIcons {
    fn drop(&mut self) {
        // LoadImageW without LR_SHARED transfers ownership to this state.
        unsafe {
            DestroyIcon(self.small as _);
            DestroyIcon(self.large as _);
        }
    }
}

fn load_icon(module: HINSTANCE, source: *const u16, size: i32, flags: u32) -> io::Result<usize> {
    // Ask Windows to choose the matching frame from the executable's ICO,
    // rather than enlarging the first frame selected by Tauri code generation.
    let icon = unsafe { LoadImageW(module, source, IMAGE_ICON, size, size, flags) };
    if icon.is_null() {
        Err(io::Error::last_os_error())
    } else {
        Ok(icon as usize)
    }
}

pub fn install(window: &WebviewWindow) -> io::Result<()> {
    let hwnd = window.hwnd().map_err(io::Error::other)?;
    let icons = window.app_handle().state::<WindowIcons>();
    // WM_SETICON does not take ownership. The app retains these handles until
    // shutdown; the superseded small icon remains owned by Tauri.
    unsafe {
        SendMessageW(hwnd.0 as _, WM_SETICON, ICON_SMALL as _, icons.small as _);
        SendMessageW(hwnd.0 as _, WM_SETICON, ICON_BIG as _, icons.large as _);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::WindowIcons;
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::ptr::null_mut;
    use windows_sys::Win32::Graphics::Gdi::{DeleteObject, GetObjectW, BITMAP};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetIconInfo, ICONINFO, LR_LOADFROMFILE};

    #[test]
    fn loads_distinct_small_and_large_frames_from_the_bundle_ico() {
        // Cargo's library test executable does not carry tauri-build's resource
        // section. Exercise the same native frame selection against its source.
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("icons/icon.ico");
        let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let icons = WindowIcons::load_from(null_mut(), path.as_ptr(), LR_LOADFROMFILE)
            .expect("Windows must load Nessie's multi-resolution ICO");
        assert_ne!(icons.small, icons.large);
        for (icon, expected) in [(icons.small, 32), (icons.large, 256)] {
            unsafe {
                let mut info: ICONINFO = zeroed();
                assert_ne!(GetIconInfo(icon as _, &mut info), 0);
                let mut bitmap: BITMAP = zeroed();
                let read = GetObjectW(
                    info.hbmColor,
                    size_of::<BITMAP>() as i32,
                    &mut bitmap as *mut BITMAP as _,
                );
                DeleteObject(info.hbmColor);
                DeleteObject(info.hbmMask);
                assert_ne!(read, 0);
                assert_eq!((bitmap.bmWidth, bitmap.bmHeight), (expected, expected));
            }
        }
    }
}
