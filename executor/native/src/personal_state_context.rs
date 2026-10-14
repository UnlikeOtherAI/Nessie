//! Credential custody is tied to the actual process token, never HOME.
use crate::protocol::NativeError;
use std::path::PathBuf;

#[cfg(windows)]
pub fn protected_root() -> Result<PathBuf, NativeError> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{
        GetTokenInformation, IsWellKnownSid, TokenElevation, TokenSessionId, TokenUser,
        WinLocalServiceSid, WinLocalSystemSid, WinNetworkServiceSid, TOKEN_ELEVATION, TOKEN_QUERY,
        TOKEN_USER,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    #[link(name = "userenv")]
    extern "system" {
        fn GetUserProfileDirectoryW(token: HANDLE, path: *mut u16, size: *mut u32) -> i32;
    }
    let refused = || NativeError::new("EXECUTOR_PERSONAL_STATE_CONTEXT_REJECTED");
    let mut token: HANDLE = std::ptr::null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return Err(refused());
    }
    let result = (|| {
        let mut size = 0;
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 1 };
        if unsafe {
            GetTokenInformation(
                token,
                TokenElevation,
                (&mut elevation as *mut TOKEN_ELEVATION).cast(),
                std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                &mut size,
            )
        } == 0
            || elevation.TokenIsElevated != 0
        {
            return Err(refused());
        }
        unsafe { GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut size) };
        let mut session = 0_u32;
        if unsafe {
            GetTokenInformation(
                token,
                TokenSessionId,
                (&mut session as *mut u32).cast(),
                std::mem::size_of::<u32>() as u32,
                &mut size,
            )
        } == 0
            || session == 0
        {
            return Err(refused());
        }
        // Query TokenUser's buffer size again after reading the session id.
        unsafe { GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut size) };
        let mut user = vec![0_u8; size as usize];
        if user.is_empty()
            || unsafe {
                GetTokenInformation(token, TokenUser, user.as_mut_ptr().cast(), size, &mut size)
            } == 0
        {
            return Err(refused());
        }
        let sid = unsafe { (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid };
        for kind in [WinLocalSystemSid, WinLocalServiceSid, WinNetworkServiceSid] {
            if unsafe { IsWellKnownSid(sid, kind) } != 0 {
                return Err(refused());
            }
        }
        size = 0;
        unsafe { GetUserProfileDirectoryW(token, std::ptr::null_mut(), &mut size) };
        if size == 0 || size > 32_768 {
            return Err(refused());
        }
        let mut path = vec![0_u16; size as usize];
        if unsafe { GetUserProfileDirectoryW(token, path.as_mut_ptr(), &mut size) } == 0 {
            return Err(refused());
        }
        let end = path
            .iter()
            .position(|value| *value == 0)
            .ok_or_else(refused)?;
        let profile = PathBuf::from(std::ffi::OsString::from_wide(&path[..end]));
        if !profile.is_absolute() {
            return Err(refused());
        }
        Ok(profile.join(".nessie").join("personal-inference"))
    })();
    unsafe { CloseHandle(token) };
    result
}

#[cfg(not(windows))]
pub fn protected_root() -> Result<PathBuf, NativeError> {
    Err(NativeError::new("EXECUTOR_PERSONAL_STATE_UNSUPPORTED"))
}

/// Credential mutation has no development-build exception. Native unit tests
/// exercise the primitives directly; an unsigned helper cannot activate auth.
pub fn require_release() -> Result<(), NativeError> {
    #[cfg(windows)]
    {
        nessie_windows_provenance::require_release_signature(option_env!(
            "NESSIE_DESKTOP_WINDOWS_SIGNER_EKU"
        ))
        .map_err(|_| NativeError::new("EXECUTOR_PERSONAL_STATE_RELEASE_REJECTED"))
    }
    #[cfg(target_os = "macos")]
    {
        let executable = std::env::current_exe()
            .map_err(|_| NativeError::new("EXECUTOR_PERSONAL_STATE_RELEASE_REJECTED"))?;
        crate::macos_provenance::require_file(&executable)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err(NativeError::new("EXECUTOR_PERSONAL_STATE_UNSUPPORTED"))
    }
}
