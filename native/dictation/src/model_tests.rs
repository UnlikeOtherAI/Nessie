use super::*;
use std::{cell::Cell, io::Cursor, path::PathBuf};

const BODY: &[u8] = b"local dictation weights for the resume regression";
fn entry(body: &[u8]) -> ModelFile {
    ModelFile {
        url: "https://downloads.nessie.works/test".into(),
        bytes: body.len() as u64,
        sha256: format!("{:x}", Sha256::digest(body)),
    }
}
fn scratch(name: &str) -> PathBuf {
    let directory = std::env::temp_dir().join(format!(
        "nessie-dictation-model-{name}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&directory);
    fs::create_dir_all(&directory).unwrap();
    directory
}
/// A connection that delivers `limit` bytes and then fails, as a dropped network does.
struct Dropping<'a>(&'a [u8], usize);
impl Read for Dropping<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        if self.1 == 0 {
            return Err(std::io::ErrorKind::ConnectionReset.into());
        }
        let size = buffer.len().min(self.1).min(self.0.len());
        buffer[..size].copy_from_slice(&self.0[..size]);
        self.0 = &self.0[size..];
        self.1 -= size;
        Ok(size)
    }
}

#[test]
fn a_partial_file_continues_from_its_byte_count_and_verifies_when_complete() {
    let directory = scratch("partial");
    let partial = directory.join(PARTIAL);
    let file = entry(BODY);
    let seen = Cell::new(0);
    let progress = |n| seen.set(n);
    // The first connection drops part way; its bytes stay on disk.
    let error = receive(&mut Dropping(BODY, 20), &partial, 0, &file, &progress).unwrap_err();
    assert_eq!(error, "download");
    assert_eq!(partial_bytes(&directory, &file), 20);
    // The relaunch asks for the rest and appends the 206 body.
    let range = format!("bytes 20-{}/{}", BODY.len() - 1, BODY.len());
    let offset = accept(206, Some(&range), 20, &file).unwrap();
    assert_eq!(offset, 20);
    receive(&mut Cursor::new(&BODY[20..]), &partial, offset, &file, &progress).unwrap();
    assert_eq!(seen.get(), BODY.len() as u64);
    assert!(verified(&partial, &file));
}
#[test]
fn a_server_without_range_support_restarts_the_file() {
    let directory = scratch("no-range");
    let partial = directory.join(PARTIAL);
    let file = entry(BODY);
    fs::write(&partial, &BODY[..12]).unwrap();
    // 200 means the whole file follows, so the old bytes are overwritten, not appended to.
    let offset = accept(200, None, 12, &file).unwrap();
    assert_eq!(offset, 0);
    receive(&mut Cursor::new(BODY), &partial, offset, &file, &|_| {}).unwrap();
    assert_eq!(fs::read(&partial).unwrap(), BODY);
}
#[test]
fn a_mismatched_range_or_completed_hash_is_rejected_and_discarded() {
    let directory = scratch("mismatch");
    let partial = directory.join(PARTIAL);
    let file = entry(BODY);
    // A range for another length or offset never extends these bytes.
    assert_eq!(accept(206, Some("bytes 20-99/100"), 20, &file).unwrap_err(), "integrity");
    assert_eq!(accept(206, None, 20, &file).unwrap_err(), "integrity");
    assert_eq!(accept(416, None, 20, &file).unwrap_err(), "integrity");
    assert_eq!(accept(503, None, 20, &file).unwrap_err(), "download");
    // Complete bytes with the wrong hash are removed so a retry restarts.
    let mut corrupt = BODY.to_vec();
    corrupt[0] ^= 1;
    let error = receive(&mut Cursor::new(corrupt), &partial, 0, &file, &|_| {}).unwrap_err();
    assert_eq!(error, "integrity");
    assert!(!partial.exists());
    // More bytes than the catalogue names are refused as they arrive.
    let error = receive(&mut Cursor::new([BODY, b"!"].concat()), &partial, 0, &file, &|_| {});
    assert_eq!(error.unwrap_err(), "integrity");
    assert!(!partial.exists());
}
#[test]
fn a_changed_catalogue_hash_never_continues_the_old_partial() {
    // Model directories are named by SHA-256: the republished file starts empty.
    let old = scratch("catalogue-old");
    let republished = scratch("catalogue-new");
    let file = entry(BODY);
    fs::write(old.join(PARTIAL), &BODY[..20]).unwrap();
    assert_eq!(partial_bytes(&old, &file), 20);
    assert_eq!(partial_bytes(&republished, &file), 0);
    // A partial at or beyond the named size is not resumable.
    fs::write(old.join(PARTIAL), BODY).unwrap();
    assert_eq!(partial_bytes(&old, &file), 0);
}
