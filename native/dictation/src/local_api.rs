//! The loopback API's key and the per-user discovery file other apps read.
//! The key lives in the dictation data directory and survives restarts; the
//! discovery file `{ "url", "token" }` exists only while the API is on.
use crate::private_file;
use rand_core::{OsRng, RngCore};
use std::path::{Path, PathBuf};

/// The fixed per-user location other local apps look for.
pub fn discovery_path() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Library").join("Application Support"));
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(not(any(windows, target_os = "macos")))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")));
    base.map(|base| base.join("Nessie Dictation").join("local-api.json"))
}

pub fn secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    OsRng.try_fill_bytes(&mut bytes).map_err(|_| "service")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn valid(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// Reuses the persisted key, or creates and persists one. `fresh` replaces it.
pub fn key(directory: &Path, fresh: bool) -> Result<String, String> {
    let path = directory.join("local-api-token");
    if !fresh {
        if let Some(token) = private_file::read(&path)
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .filter(|token| valid(token))
        {
            return Ok(token);
        }
    }
    let token = secret()?;
    private_file::write(&path, token.as_bytes())?;
    Ok(token)
}

pub fn publish(path: &Path, url: &str, token: &str) -> Result<(), String> {
    let body = serde_json::json!({ "url": url, "token": token }).to_string();
    private_file::write(path, body.as_bytes())
}

/// Only withdraw a file that still names this listener: another Nessie app on
/// the same account may have published its own address since.
pub fn withdraw(path: &Path, url: &str) {
    let current = private_file::read(path)
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    if current.is_some_and(|value| value["url"] == url) {
        let _ = std::fs::remove_file(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn scratch(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("nessie-local-api-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        path
    }
    #[test]
    fn the_key_is_created_once_and_reused_until_replaced() {
        let directory = scratch("key");
        let first = key(&directory, false).unwrap();
        assert!(valid(&first));
        assert_eq!(key(&directory, false).unwrap(), first);
        let replaced = key(&directory, true).unwrap();
        assert_ne!(replaced, first);
        assert_eq!(key(&directory, false).unwrap(), replaced);
        // A damaged file is replaced instead of being served as a credential.
        std::fs::write(directory.join("local-api-token"), "not a key").unwrap();
        assert!(valid(&key(&directory, false).unwrap()));
        std::fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn the_discovery_file_holds_the_real_address_and_is_owner_only() {
        let directory = scratch("file");
        let path = directory.join("Nessie Dictation").join("local-api.json");
        publish(&path, "http://127.0.0.1:17861/v1/audio/transcriptions", "abc").unwrap();
        let value: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(value["url"], "http://127.0.0.1:17861/v1/audio/transcriptions");
        assert_eq!(value["token"], "abc");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        withdraw(&path, "http://127.0.0.1:50000/v1/audio/transcriptions");
        assert!(path.exists(), "another listener's file is left alone");
        withdraw(&path, "http://127.0.0.1:17861/v1/audio/transcriptions");
        assert!(!path.exists());
        std::fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn the_discovery_path_is_per_user() {
        let path = discovery_path().unwrap();
        assert!(path.ends_with(Path::new("Nessie Dictation").join("local-api.json")));
    }
}
