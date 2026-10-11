//! Windows uses separate icons for the small window chrome and the taskbar.
//! Tauri's default decodes only the first ICO frame (16px) and sets ICON_SMALL.
//! Load the native multi-resolution resource instead, retaining both handles
//! for the application's lifetime so every window can share them safely.

use std::io;
use std::ptr::null;

use tauri::{Manager, WebviewWindow};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, WM_SETICON,
};

// tauri-build embeds the configured bundle ICO under this resource identifier.
const APP_ICON_RESOURCE: *const u16 = 32512usize as *const u16;

pub struct WindowIcons {
    // Win32 icon handles are process-wide, not thread-affine. Store their values
    // so Tauri can own this state across its event-loop and command threads.
    small: usize,
    large: usize,
}

impl WindowIcons {
    pub fn load() -> io::Result<Self> {
        let small = load_icon(32)?;
        match load_icon(256) {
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

fn load_icon(size: i32) -> io::Result<usize> {
    // Ask Windows to choose the matching frame from the executable's ICO,
    // rather than enlarging the first frame selected by Tauri code generation.
    let icon = unsafe {
        let module = GetModuleHandleW(null());
        if module.is_null() {
            return Err(io::Error::last_os_error());
        }
        LoadImageW(module, APP_ICON_RESOURCE, IMAGE_ICON, size, size, 0)
    };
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
    use windows_sys::Win32::Graphics::Gdi::{DeleteObject, GetObjectW, BITMAP};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetIconInfo, ICONINFO};

    #[test]
    fn loads_distinct_small_and_large_frames_from_the_packaged_resource() {
        let icons = WindowIcons::load().expect("the executable must embed Nessie's ICO");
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
