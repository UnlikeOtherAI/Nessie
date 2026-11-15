use crate::catalog::Entry;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::Path,
    time::Duration,
};
/// Marks a download the person started, so a relaunch resumes it.
pub const REQUESTED: &str = "requested";
const PARTIAL: &str = "model.partial";
pub struct ModelFile {
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
}
pub fn file(entry: &Entry) -> ModelFile {
    ModelFile {
        url: entry.url.clone(),
        bytes: entry.total_bytes,
        sha256: entry.sha256.clone(),
    }
}
pub fn verified(path: &Path, entry: &ModelFile) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    if file.metadata().map(|m| m.len()).ok() != Some(entry.bytes) {
        return false;
    }
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => hash.update(&buffer[..n]),
            Err(_) => return false,
        }
    }
    format!("{:x}", hash.finalize()) == entry.sha256
}
/// Bytes an unfinished download already holds; shown before the transfer reconnects.
/// The directory is named by the file's SHA-256, so a republished file never
/// continues another file's bytes.
pub fn partial_bytes(directory: &Path, entry: &ModelFile) -> u64 {
    fs::metadata(directory.join(PARTIAL))
        .map(|m| m.len())
        .ok()
        .filter(|&n| n < entry.bytes)
        .unwrap_or(0)
}
/// Where the response lets the partial file continue. A server that ignores
/// `Range` answers 200 with the whole file, so the file restarts from zero.
fn accept(status: u16, content_range: Option<&str>, offset: u64, entry: &ModelFile) -> Result<u64, String> {
    let expected = format!("bytes {}-{}/{}", offset, entry.bytes.saturating_sub(1), entry.bytes);
    match status {
        206 if offset > 0 && content_range == Some(expected.as_str()) => Ok(offset),
        206 | 416 => Err("integrity".into()),
        200 => Ok(0),
        _ => Err("download".into()),
    }
}
/// Appends (or, from zero, writes) the body, then checks the size and SHA-256
/// of the completed file. A completed file that fails the check is discarded.
fn receive(
    body: &mut impl Read,
    partial: &Path,
    offset: u64,
    entry: &ModelFile,
    progress: &impl Fn(u64),
) -> Result<(), String> {
    let mut output = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(offset == 0)
        .append(offset > 0)
        .open(partial)
        .map_err(|_| "storage")?;
    let mut count = offset;
    let mut buffer = vec![0u8; 256 * 1024];
    let read = loop {
        let size = match body.read(&mut buffer) {
            Ok(0) => break Ok(()),
            Ok(size) => size,
            Err(_) => break Err("download".to_owned()),
        };
        count += size as u64;
        if count > entry.bytes {
            drop(output);
            let _ = fs::remove_file(partial);
            return Err("integrity".into());
        }
        output.write_all(&buffer[..size]).map_err(|_| "storage")?;
        progress(count);
    };
    output.sync_all().map_err(|_| "storage")?;
    drop(output);
    // A dropped connection keeps its bytes for the next attempt.
    read?;
    if count < entry.bytes {
        return Err("download".into());
    }
    if !verified(partial, entry) {
        let _ = fs::remove_file(partial);
        return Err("integrity".into());
    }
    Ok(())
}
pub fn install_entry(directory: &Path, item: &Entry, progress: impl Fn(u64)) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|_| "storage")?;
    let entry = file(item);
    let destination = directory.join("model.gguf");
    if verified(&destination, &entry) {
        progress(entry.bytes);
        return Ok(());
    }
    let partial = directory.join(PARTIAL);
    let offset = partial_bytes(directory, &entry);
    if offset == 0 && partial.exists() {
        fs::remove_file(&partial).map_err(|_| "storage")?;
    }
    progress(offset);
    let client = reqwest::blocking::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(3600))
        .build()
        .map_err(|_| "download")?;
    let mut request = client.get(&entry.url);
    if offset > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={offset}-"));
    }
    let mut response = request.send().map_err(|_| "download")?;
    let range = response
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let offset = accept(response.status().as_u16(), range.as_deref(), offset, &entry)
        .inspect_err(|error| {
            if error == "integrity" {
                // The server no longer serves these bytes; the next attempt restarts.
                let _ = fs::remove_file(&partial);
            }
        })?;
    receive(&mut response, &partial, offset, &entry, &progress)?;
    if destination.exists() {
        fs::remove_file(&destination).map_err(|_| "storage")?;
    }
    fs::rename(partial, destination).map_err(|_| "storage".into())
}
#[cfg(test)]
#[path = "model_tests.rs"]
mod tests;
