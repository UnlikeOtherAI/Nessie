//! Publisher trust from Security.framework, including the actual loaded helper.
//! No shell tool, environment-selected binary or development exception.
use crate::protocol::NativeError;
use std::{ffi::{c_void, CString}, os::unix::ffi::OsStrExt, path::Path};

type Reference = *const c_void;
const STRICT: u32 = 1 << 4; // Security.framework/SecStaticCode.h
const UTF8: u32 = 0x0800_0100;
fn refused() -> NativeError { NativeError::new("EXECUTOR_MACOS_PUBLISHER_REJECTED") }

#[link(name = "Security", kind = "framework")]
extern "C" {
    fn SecCodeCopySelf(flags: u32, code: *mut Reference) -> i32;
    fn SecCodeCheckValidity(code: Reference, flags: u32, requirement: Reference) -> i32;
    fn SecRequirementCreateWithString(text: Reference, flags: u32, requirement: *mut Reference) -> i32;
    fn SecStaticCodeCreateWithPath(path: Reference, flags: u32, code: *mut Reference) -> i32;
    fn SecStaticCodeCheckValidity(code: Reference, flags: u32, requirement: Reference) -> i32;
}
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFStringCreateWithCString(allocator: Reference, bytes: *const i8, encoding: u32) -> Reference;
    fn CFURLCreateFromFileSystemRepresentation(allocator: Reference, bytes: *const u8,
        length: isize, directory: u8) -> Reference;
    fn CFRelease(value: Reference);
}

struct Owned(Reference);
impl Owned {
    fn new(value: Reference) -> Result<Self, NativeError> {
        if value.is_null() { Err(refused()) } else { Ok(Self(value)) }
    }
}
impl Drop for Owned { fn drop(&mut self) { unsafe { CFRelease(self.0) } } }

fn requirement(team: &str) -> Result<Owned, NativeError> {
    if team.len() != 10 || !team.bytes().all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit()) {
        return Err(refused());
    }
    // Developer ID Application's extension excludes Apple Development, App
    // Store distribution and ad-hoc signatures even from the same team.
    let text = CString::new(format!("anchor apple generic and certificate leaf[subject.OU] = \"{team}\" \
        and certificate leaf[field.1.2.840.113635.100.6.1.13] exists")).map_err(|_| refused())?;
    let text = Owned::new(unsafe { CFStringCreateWithCString(std::ptr::null(), text.as_ptr(), UTF8) })?;
    let mut result = std::ptr::null();
    if unsafe { SecRequirementCreateWithString(text.0, 0, &mut result) } != 0 { return Err(refused()); }
    Owned::new(result)
}

fn release_team() -> Result<&'static str, NativeError> {
    option_env!("NESSIE_DESKTOP_SIGNING_TEAM_ID").ok_or_else(refused)
}

pub fn require_current_release() -> Result<(), NativeError> {
    let requirement = requirement(release_team()?)?;
    let mut code = std::ptr::null();
    if unsafe { SecCodeCopySelf(0, &mut code) } != 0 { return Err(refused()); }
    let code = Owned::new(code)?;
    if unsafe { SecCodeCheckValidity(code.0, STRICT, requirement.0) } != 0 { return Err(refused()); }
    Ok(())
}

/// The native creator verifies each installed executable, never a supplied
/// "signed" boolean or a hash manifest by itself.
pub fn require_file(path: &Path) -> Result<(), NativeError> {
    require_current_release()?;
    if !path.is_absolute() { return Err(refused()); }
    let requirement = requirement(release_team()?)?;
    let bytes = path.as_os_str().as_bytes();
    let url = Owned::new(unsafe { CFURLCreateFromFileSystemRepresentation(std::ptr::null(),
        bytes.as_ptr(), bytes.len() as isize, 0) })?;
    let mut code = std::ptr::null();
    if unsafe { SecStaticCodeCreateWithPath(url.0, 0, &mut code) } != 0 { return Err(refused()); }
    let code = Owned::new(code)?;
    if unsafe { SecStaticCodeCheckValidity(code.0, STRICT, requirement.0) } != 0 { return Err(refused()); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unsigned_test_process_and_forged_pins_never_grant_release_trust() {
        assert!(require_current_release().is_err());
        assert!(require_file(&std::env::current_exe().unwrap()).is_err());
        for team in ["", "adhoc", "lowercase1", "ABCDEFGHI\" or true"] {
            assert!(requirement(team).is_err());
        }
    }
}
