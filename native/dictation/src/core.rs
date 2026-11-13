//! The C++ core is the only durable settings/history owner. Rust supplies the
//! verified sherpa engine and platform file paths, never a parallel database.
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
    fn nd_settings(core: *mut c_void) -> *mut c_char;
    fn nd_set_enabled(core: *mut c_void, value: c_int) -> c_int;
    fn nd_set_history(core: *mut c_void, value: c_int) -> c_int;
    fn nd_set_shortcut(core: *mut c_void, value: *const c_char) -> c_int;
    fn nd_history(core: *mut c_void) -> *mut c_char;
    fn nd_clear_history(core: *mut c_void) -> c_int;
    fn nd_model_ready(core: *mut c_void, value: c_int) -> c_int;
    fn nd_copy_text(text: *const c_char) -> *mut c_char;
    fn nd_transcribe(
        core: *mut c_void,
        pcm: *const i16,
        count: usize,
        callback: unsafe extern "C" fn(
            *mut c_void,
            u64,
            *const i16,
            usize,
            *mut *mut c_char,
        ) -> c_int,
        context: *mut c_void,
    ) -> *mut c_char;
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
    pub fn ready(&self) -> Result<(), String> {
        self.check(unsafe { nd_model_ready(self.0, 1) })
    }
    pub fn shortcut(&self, value: &str) -> Result<(), String> {
        let value = CString::new(value).map_err(|_| "shortcut")?;
        self.check(unsafe { nd_set_shortcut(self.0, value.as_ptr()) })
    }
    pub fn transcribe(
        &self,
        pcm: &[u8],
        engine: &sherpa_onnx::OfflineRecognizer,
    ) -> Result<String, String> {
        if pcm.len() % 2 != 0 {
            return Err("audio".into());
        }
        let samples: Vec<i16> = pcm
            .chunks_exact(2)
            .map(|p| i16::from_le_bytes([p[0], p[1]]))
            .collect();
        let text = unsafe {
            nd_transcribe(
                self.0,
                samples.as_ptr(),
                samples.len(),
                recognize,
                engine as *const _ as *mut c_void,
            )
        };
        if text.is_null() {
            self.check(0)?;
            return Err("transcription".into());
        }
        let value = unsafe { CStr::from_ptr(text) }
            .to_string_lossy()
            .into_owned();
        unsafe {
            nd_free(text);
        }
        Ok(value)
    }
}
unsafe extern "C" fn recognize(
    context: *mut c_void,
    _session: u64,
    pcm: *const i16,
    count: usize,
    output: *mut *mut c_char,
) -> c_int {
    // Never unwind across the C ABI. Both pointer lifetimes are bounded by nd_transcribe.
    let result = std::panic::catch_unwind(|| {
        let engine = unsafe { &*(context as *const sherpa_onnx::OfflineRecognizer) };
        let samples = unsafe { std::slice::from_raw_parts(pcm, count) };
        let bytes: Vec<u8> = samples.iter().flat_map(|p| p.to_le_bytes()).collect();
        let text = crate::engine::transcribe(engine, &bytes)?;
        let value = CString::new(text).map_err(|_| "transcription".to_string())?;
        unsafe {
            *output = nd_copy_text(value.as_ptr());
        }
        Ok::<(), String>(())
    });
    matches!(result, Ok(Ok(()))).into()
}
