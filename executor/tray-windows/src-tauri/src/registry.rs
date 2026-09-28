//! The few registry strings this tray reads and writes: its own login entry,
//! the `nessie://` handler Nessie Desktop's installer registers, and the
//! notification identity toasts are shown under. One reader and one writer,
//! so the buffer handling and the "missing is not an error" rule are stated
//! once.

use windows_sys::Win32::System::Registry::{
    RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY, REG_SZ, RRF_RT_REG_SZ,
};

const ERROR_FILE_NOT_FOUND: u32 = 2;

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

/// A null name addresses the key's default value.
fn name_pointer(name: Option<&[u16]>) -> *const u16 {
    name.map_or(std::ptr::null(), <[u16]>::as_ptr)
}

/// A `REG_SZ` value, or `None` when the key or the value does not exist. Any
/// other failure — including a value of another type — is an error, never an
/// absence.
pub fn read_string(root: HKEY, key: &str, name: Option<&str>) -> Result<Option<String>, u32> {
    let key = wide(key);
    let name = name.map(wide);
    let mut size = 0_u32;
    let status = unsafe {
        RegGetValueW(root, key.as_ptr(), name_pointer(name.as_deref()), RRF_RT_REG_SZ,
            std::ptr::null_mut(), std::ptr::null_mut(), &mut size)
    };
    if status == ERROR_FILE_NOT_FOUND { return Ok(None); }
    if status != 0 { return Err(status); }
    let mut buffer = vec![0_u16; (size as usize / 2) + 1];
    let status = unsafe {
        RegGetValueW(root, key.as_ptr(), name_pointer(name.as_deref()), RRF_RT_REG_SZ,
            std::ptr::null_mut(), buffer.as_mut_ptr().cast(), &mut size)
    };
    if status == ERROR_FILE_NOT_FOUND { return Ok(None); }
    if status != 0 { return Err(status); }
    buffer.truncate(size as usize / 2);
    Ok(Some(String::from_utf16_lossy(&buffer).trim_end_matches('\0').to_owned()))
}

/// Writes one `REG_SZ` value, creating the key when it is missing.
pub fn write_string(root: HKEY, key: &str, name: Option<&str>, value: &str) -> Result<(), u32> {
    let key = wide(key);
    let name = name.map(wide);
    let value = wide(value);
    let status = unsafe {
        RegSetKeyValueW(root, key.as_ptr(), name_pointer(name.as_deref()), REG_SZ,
            value.as_ptr().cast(), (value.len() * 2) as u32)
    };
    if status == 0 { Ok(()) } else { Err(status) }
}

/// Deletes one value. A value that is already gone is the requested state.
pub fn delete_value(root: HKEY, key: &str, name: &str) -> Result<(), u32> {
    let key = wide(key);
    let name = wide(name);
    let status = unsafe { RegDeleteKeyValueW(root, key.as_ptr(), name.as_ptr()) };
    if status == 0 || status == ERROR_FILE_NOT_FOUND { Ok(()) } else { Err(status) }
}
