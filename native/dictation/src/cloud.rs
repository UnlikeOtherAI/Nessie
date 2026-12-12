//! Apple owns transport and account identity; the C++ store owns merge semantics.
use std::{
    ffi::{c_char, c_void, CStr, CString},
    path::Path,
};
unsafe extern "C" {
    fn nd_cloud_start(path: *const c_char) -> *mut c_void;
    fn nd_cloud_stop(handle: *mut c_void);
    fn nd_cloud_status(handle: *mut c_void) -> *mut c_char;
    fn nd_free(value: *mut c_char);
}
pub struct HistorySync(*mut c_void);
// The Objective-C adapter synchronizes its state and owns its serial work queue.
unsafe impl Send for HistorySync {}
unsafe impl Sync for HistorySync {}
impl HistorySync {
    pub fn start(directory: &Path) -> Self {
        let path = CString::new(
            directory
                .join("dictation.sqlite3")
                .to_string_lossy()
                .as_bytes(),
        );
        Self(
            path.map(|p| unsafe { nd_cloud_start(p.as_ptr()) })
                .unwrap_or(std::ptr::null_mut()),
        )
    }
    pub fn status(&self) -> String {
        let value = unsafe { nd_cloud_status(self.0) };
        if value.is_null() {
            return "icloud_unavailable".into();
        }
        let status = unsafe { CStr::from_ptr(value) }
            .to_string_lossy()
            .into_owned();
        unsafe {
            nd_free(value);
        }
        status
    }
}
impl Drop for HistorySync {
    fn drop(&mut self) {
        unsafe {
            nd_cloud_stop(self.0);
        }
    }
}
