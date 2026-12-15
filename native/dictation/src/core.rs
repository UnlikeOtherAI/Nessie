//! The C++ core is the only durable settings/history owner. Rust supplies the
//! verified speech engine and platform file paths, never a parallel database.
use serde_json::Value;
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::Path,
};
// Force the bundled SQLite library into the final link.
use libsqlite3_sys as _;

unsafe extern "C" {
    fn nd_open(path: *const c_char, readonly: c_int) -> *mut c_void;
    fn nd_close(core: *mut c_void);
    fn nd_free(value: *mut c_char);
    fn nd_error(core: *mut c_void) -> *mut c_char;
    fn nd_library(core: *mut c_void, action: *const c_char, payload: *const c_char) -> *mut c_char;
    fn nd_settings(core: *mut c_void) -> *mut c_char;
    fn nd_set_enabled(core: *mut c_void, value: c_int) -> c_int;
    fn nd_set_history(core: *mut c_void, value: c_int) -> c_int;
    fn nd_set_shortcut(core: *mut c_void, value: *const c_char) -> c_int;
    fn nd_history(core: *mut c_void) -> *mut c_char;
    fn nd_clear_history(core: *mut c_void) -> c_int;
    fn nd_model_ready(core: *mut c_void, value: c_int) -> c_int;
    fn nd_begin(core: *mut c_void, count: usize, rate: c_int) -> u64;
    fn nd_cancel(core: *mut c_void, session: u64) -> c_int;
    fn nd_complete_transcript(core: *mut c_void, session: u64, text: *const c_char) -> *mut c_char;
}
pub struct Core(*mut c_void);
// Access is exclusively through the owner's Mutex. C++ also serializes SQLite.
unsafe impl Send for Core {}
impl Drop for Core {
    fn drop(&mut self) {
        unsafe {
            nd_close(self.0);
        }
    }
}
impl Core {
    pub fn open(directory: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(directory).map_err(|_| "storage")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(directory, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| "storage")?;
        }
        let path = directory.join("dictation.sqlite3");
        let migrate = !path.exists();
        let path = CString::new(path.to_string_lossy().as_bytes()).map_err(|_| "storage")?;
        let handle = unsafe { nd_open(path.as_ptr(), 0) };
        if handle.is_null() {
            return Err("storage".into());
        }
        let core = Self(handle);
        if migrate && directory.join("disabled").exists() {
            core.enable(false)?;
        }
        Ok(core)
    }
    fn check(&self, success: c_int) -> Result<(), String> {
        if success != 0 {
            Ok(())
        } else {
            let error = unsafe { nd_error(self.0) };
            if error.is_null() {
                return Err("runtime".into());
            }
            let message = unsafe { CStr::from_ptr(error) }
                .to_string_lossy()
                .into_owned();
            unsafe {
                nd_free(error);
            }
            Err(message)
        }
    }
    fn json(&self, text: *mut c_char) -> Result<Value, String> {
        if text.is_null() {
            self.check(0)?;
            return Err("storage".into());
        }
        let result = serde_json::from_slice(unsafe { CStr::from_ptr(text) }.to_bytes())
            .map_err(|_| "storage".into());
        unsafe {
            nd_free(text);
        }
        result
    }
    pub fn library(&self, action: &str, payload: &Value) -> Result<Value, String> {
        let action = CString::new(action).map_err(|_| "request")?;
        let payload = CString::new(payload.to_string()).map_err(|_| "request")?;
        self.json(unsafe { nd_library(self.0, action.as_ptr(), payload.as_ptr()) })
    }
    pub fn settings(&self) -> Result<Value, String> {
        self.json(unsafe { nd_settings(self.0) })
    }
    pub fn history(&self) -> Result<Value, String> {
        self.json(unsafe { nd_history(self.0) })
    }
    pub fn clear(&self) -> Result<(), String> {
        self.check(unsafe { nd_clear_history(self.0) })
    }
    pub fn enable(&self, value: bool) -> Result<(), String> {
        self.check(unsafe { nd_set_enabled(self.0, value.into()) })
    }
    pub fn retain(&self, value: bool) -> Result<(), String> {
        self.check(unsafe { nd_set_history(self.0, value.into()) })
    }
    pub fn unready(&self) -> Result<(), String> {
        self.check(unsafe { nd_model_ready(self.0, 0) })
    }
    pub fn ready(&self) -> Result<(), String> {
        self.check(unsafe { nd_model_ready(self.0, 1) })
    }
    pub fn shortcut(&self, value: &str) -> Result<(), String> {
        let value = CString::new(value).map_err(|_| "shortcut")?;
        self.check(unsafe { nd_set_shortcut(self.0, value.as_ptr()) })
    }
    pub fn begin(&self, count: usize) -> Result<u64, String> {
        let session = unsafe { nd_begin(self.0, count, 16000) };
        self.check((session != 0).into())?;
        Ok(session)
    }
    pub fn cancel(&self, session: u64) -> Result<(), String> {
        self.check(unsafe { nd_cancel(self.0, session) })
    }
    pub fn complete(&self, session: u64, text: &str) -> Result<String, String> {
        let text = CString::new(text).map_err(|_| "transcription")?;
        let result = unsafe { nd_complete_transcript(self.0, session, text.as_ptr()) };
        if result.is_null() {
            self.check(0)?;
            return Err("transcription".into());
        }
        let text = unsafe { CStr::from_ptr(result) }
            .to_string_lossy()
            .into_owned();
        unsafe {
            nd_free(result);
        }
        Ok(text)
    }
}
