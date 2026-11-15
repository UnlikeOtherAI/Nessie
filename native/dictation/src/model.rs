use crate::catalog::Entry;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::Path,
    time::Duration,
};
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
    let mut buffer = [0u8; 256 * 1024];
    loop {
        match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => hash.update(&buffer[..n]),
            Err(_) => return false,
        }
    }
    format!("{:x}", hash.finalize()) == entry.sha256
}
pub fn install_entry(directory: &Path, item: &Entry, progress: impl Fn(u64)) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|_| "storage")?;
    let entry = file(item);
    let destination = directory.join("model.gguf");
    if verified(&destination, &entry) {
        progress(entry.bytes);
        return Ok(());
    }
    let partial = directory.join("model.partial");
    let mut offset = fs::metadata(&partial).map(|m| m.len()).unwrap_or(0);
    if offset >= entry.bytes {
        fs::remove_file(&partial).map_err(|_| "storage")?;
        offset = 0;
    }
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
    let mut response = request
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| "download")?;
    if response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
        let range = response
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .ok_or("integrity")?;
        if range != format!("bytes {}-{}/{}", offset, entry.bytes - 1, entry.bytes) {
            return Err("integrity".into());
        }
    } else if response.status() == reqwest::StatusCode::OK {
        offset = 0;
    } else {
        return Err("download".into());
    }
    let mut output = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(offset == 0)
        .append(offset > 0)
        .open(&partial)
        .map_err(|_| "storage")?;
    let mut count = offset;
    let mut buffer = [0u8; 256 * 1024];
    loop {
        let size = response.read(&mut buffer).map_err(|_| "download")?;
        if size == 0 {
            break;
        }
        count += size as u64;
        if count > entry.bytes {
            drop(output);
            let _ = fs::remove_file(&partial);
            return Err("integrity".into());
        }
        output.write_all(&buffer[..size]).map_err(|_| "storage")?;
        progress(count);
    }
    output.sync_all().map_err(|_| "storage")?;
    drop(output);
    if !verified(&partial, &entry) {
        let _ = fs::remove_file(&partial);
        return Err("integrity".into());
    }
    if destination.exists() {
        fs::remove_file(&destination).map_err(|_| "storage")?;
    }
    fs::rename(partial, destination).map_err(|_| "storage".into())
}
