//! Bounded, digest-CAS mutations. Secrets enter stdin and are never printed.
use crate::protocol::NativeError;

pub const MAX_BYTES: u64 = 4 * 1024 * 1024;
pub const IO: &str = "EXECUTOR_PERSONAL_STATE_IO_FAILURE";
pub const REJECTED: &str = "EXECUTOR_PERSONAL_STATE_REJECTED";
pub const CONFLICT: &str = "EXECUTOR_PERSONAL_STATE_CONFLICT";

pub fn digest(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

pub fn expected(value: &str) -> Result<Option<String>, NativeError> {
    if value == "absent" {
        return Ok(None);
    }
    if value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Ok(Some(value.to_owned()));
    }
    Err(NativeError::new(REJECTED))
}

pub fn read_bytes() -> Result<Vec<u8>, NativeError> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::io::stdin()
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| NativeError::new(IO))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(NativeError::new(REJECTED));
    }
    Ok(bytes)
}

#[cfg(windows)]
#[path = "personal_state/windows.rs"]
mod imp;

#[cfg(not(windows))]
mod imp {
    use super::NativeError;
    pub fn ensure_directory(_: &str) -> Result<(), NativeError> {
        Err(NativeError::new("EXECUTOR_PERSONAL_STATE_UNSUPPORTED"))
    }
    pub fn barrier(_: &str) -> Result<(), NativeError> {
        Err(NativeError::new("EXECUTOR_PERSONAL_STATE_UNSUPPORTED"))
    }
    pub fn mutate(_: &str, _: Option<&str>, _: Option<&[u8]>) -> Result<(), NativeError> {
        Err(NativeError::new("EXECUTOR_PERSONAL_STATE_UNSUPPORTED"))
    }
}

pub use imp::{barrier, ensure_directory, mutate};

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expected_digest_is_exact_and_absence_is_explicit() {
        assert_eq!(expected("absent").unwrap(), None);
        assert_eq!(expected(&"a".repeat(64)).unwrap(), Some("a".repeat(64)));
        for invalid in ["", "*", "null", "ABSENT", &"A".repeat(64), &"a".repeat(63)] {
            assert!(expected(invalid).is_err());
        }
        assert_eq!(
            digest(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
