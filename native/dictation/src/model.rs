use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::Path,
    time::Duration,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub minimum_memory_bytes: u64,
    pub required_free_bytes: u64,
    pub files: Vec<ModelFile>,
}
#[derive(Deserialize)]
pub struct ModelFile {
    pub name: String,
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
}
pub fn manifest() -> Manifest {
    serde_json::from_str(include_str!("../model.json")).expect("bundled model manifest")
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
pub fn install(directory: &Path, progress: impl Fn(u64)) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|_| "storage")?;
    let client = reqwest::blocking::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(1800))
        .build()
        .map_err(|_| "download")?;
    let mut completed = 0;
    for entry in manifest().files {
        let destination = directory.join(&entry.name);
        if verified(&destination, &entry) {
            completed += entry.bytes;
            progress(completed);
            continue;
        }
        let partial = destination.with_extension("partial");
        let result = (|| {
            let mut response = client
                .get(&entry.url)
                .send()
                .and_then(|r| r.error_for_status())
                .map_err(|_| "download")?;
            let mut file = File::create(&partial).map_err(|_| "storage")?;
            let mut count = 0;
            let mut hash = Sha256::new();
            let mut buffer = [0u8; 256 * 1024];
            loop {
                let n = response.read(&mut buffer).map_err(|_| "download")?;
                if n == 0 {
                    break;
                }
                count += n as u64;
                if count > entry.bytes {
                    return Err("integrity");
                }
                file.write_all(&buffer[..n]).map_err(|_| "storage")?;
                hash.update(&buffer[..n]);
                progress(completed + count);
            }
            if count != entry.bytes || format!("{:x}", hash.finalize()) != entry.sha256 {
                return Err("integrity");
            }
            file.sync_all().map_err(|_| "storage")?;
            drop(file);
            if destination.exists() {
                fs::remove_file(&destination).map_err(|_| "storage")?;
            }
            fs::rename(&partial, &destination).map_err(|_| "storage")?;
            Ok(())
        })();
        if let Err(reason) = result {
            let _ = fs::remove_file(partial);
            return Err(reason.into());
        }
        completed += entry.bytes;
    }
    Ok(())
}
