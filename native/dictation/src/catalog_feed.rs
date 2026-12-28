//! All native clients consume the same Nessie catalogue and select an engine variant.
use crate::catalog::{entries, Entry};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    io::Read,
    path::Path,
    sync::{Arc, RwLock},
    time::Duration,
};
const FEED: &str = "https://downloads.nessie.works/models/catalog/v1.json";
const MAX_BYTES: u64 = 4 * 1024 * 1024;
fn string<'a>(value: &'a Value, field: &str) -> Result<&'a str, String> {
    value[field].as_str().ok_or("catalog".into())
}
fn hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn segment(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
        && !value.starts_with('.')
}
fn version(value: &str) -> Option<(u32, u32, u32)> {
    let parts: Vec<_> = value.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    Some((
        parts[0].parse().ok()?,
        parts[1].parse().ok()?,
        parts[2].parse().ok()?,
    ))
}
pub fn parse(bytes: &[u8]) -> Result<Vec<Entry>, String> {
    if bytes.len() > MAX_BYTES as usize {
        return Err("catalog".into());
    }
    let data: Value = serde_json::from_slice(bytes).map_err(|_| "catalog")?;
    if data["schema"] != 1 {
        return Err("catalog".into());
    }
    let rows = data["models"].as_array().ok_or("catalog")?;
    if rows.is_empty() || rows.len() > 1000 {
        return Err("catalog".into());
    }
    let mut result = Vec::new();
    for model in rows {
        let variant = &model["variants"]["transcribe-cpp"];
        if variant.is_null() {
            continue;
        }
        if variant["runtime"] != "transcribe-cpp" || variant["format"] != "gguf" {
            return Err("catalog".into());
        }
        if version(string(variant, "engineVersion")?).ok_or("catalog")? > (0, 6, 0) {
            continue;
        }
        let id = string(model, "id")?;
        let files = variant["files"].as_array().ok_or("catalog")?;
        if files.len() != 1 || files[0]["name"] != "model.gguf" {
            return Err("catalog".into());
        }
        let file = &files[0];
        let sha = string(file, "sha256")?;
        let size = file["bytes"].as_u64().ok_or("catalog")?;
        let url = string(file, "url")?;
        let minimum_memory_bytes = variant["minimumMemoryBytes"].as_u64().ok_or("catalog")?;
        if !segment(id)
            || !hex(sha, 64)
            || size == 0
            || size > 32 * 1024_u64.pow(3)
            || url != format!("https://downloads.nessie.works/models/speech/{sha}/model.gguf")
            || minimum_memory_bytes < (8 * 1024_u64.pow(3)).max(size * 4)
            || minimum_memory_bytes > 1024_u64.pow(4)
        {
            return Err("catalog".into());
        }
        let languages: Vec<String> =
            serde_json::from_value(model["languages"].clone()).map_err(|_| "catalog")?;
        if languages.is_empty()
            || languages.len() > 200
            || languages
                .iter()
                .any(|c| !(2..=3).contains(&c.len()) || !c.bytes().all(|b| b.is_ascii_lowercase()))
        {
            return Err("catalog".into());
        }
        let grades: BTreeMap<String, String> =
            serde_json::from_value(model["grades"].clone()).map_err(|_| "catalog")?;
        if grades.iter().any(|(code, value)| {
            !languages.contains(code)
                || !["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D", "F"]
                    .contains(&value.as_str())
        }) {
            return Err("catalog".into());
        }
        let seconds = if model["secondsPer30s"].is_null() {
            None
        } else {
            let value = model["secondsPer30s"].as_f64().ok_or("catalog")?;
            if !value.is_finite() || value <= 0.0 {
                return Err("catalog".into());
            }
            Some(value)
        };
        let key = format!("{id}-{}", &sha[..12]);
        if result.iter().any(|entry: &Entry| entry.id == key) {
            return Err("catalog".into());
        }
        result.push(Entry {
            id: key,
            url: url.into(),
            total_bytes: size,
            sha256: sha.into(),
            languages,
            grades,
            seconds_per30s: seconds,
            minimum_memory_bytes,
        });
    }
    if result.is_empty() {
        return Err("catalog".into());
    }
    Ok(result)
}
fn combine(mut fresh: Vec<Entry>, pins: &[Entry], directory: &Path) -> Vec<Entry> {
    // Withdrawal removes available downloads. Only actual installations keep
    // their pinned descriptor; a removed installation must not return on restart.
    for entry in pins {
        if directory
            .join("models")
            .join(&entry.sha256)
            .join("installed")
            .is_file()
            && !fresh.iter().any(|e| e.id == entry.id)
        {
            fresh.push(entry.clone());
        }
    }
    fresh
}
pub fn start(directory: &Path, pins: Vec<Entry>) -> Arc<RwLock<Vec<Entry>>> {
    let cached = std::fs::read(directory.join("catalog-upstream.json"))
        .ok()
        .and_then(|b| parse(&b).ok());
    let store = Arc::new(RwLock::new(combine(
        cached.unwrap_or_else(entries),
        &pins,
        directory,
    )));
    let weak = Arc::downgrade(&store);
    let directory = directory.to_owned();
    std::thread::spawn(move || {
        loop {
            let Some(store) = weak.upgrade() else {
                return;
            };
            let refresh = || -> Result<(), String> {
                let client = reqwest::blocking::Client::builder()
                    .https_only(true)
                    .timeout(Duration::from_secs(15))
                    .redirect(reqwest::redirect::Policy::none())
                    .build()
                    .map_err(|_| "catalog")?;
                let response = client
                    .get(FEED)
                    .send()
                    .and_then(|r| r.error_for_status())
                    .map_err(|_| "catalog")?;
                let mut bytes = Vec::new();
                response
                    .take(MAX_BYTES + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| "catalog")?;
                let fresh = parse(&bytes)?;
                std::fs::write(directory.join("catalog-upstream.partial"), &bytes)
                    .map_err(|_| "storage")?;
                // Rename is atomic on Unix; Windows replacement requires removing the old cache.
                let cache = directory.join("catalog-upstream.json");
                #[cfg(windows)]
                if cache.exists() {
                    std::fs::remove_file(&cache).map_err(|_| "storage")?;
                }
                std::fs::rename(directory.join("catalog-upstream.partial"), cache)
                    .map_err(|_| "storage")?;
                let mut current = store.write().map_err(|_| "runtime")?;
                *current = combine(fresh, &current, &directory);
                Ok(())
            };
            let _ = refresh(); // Offline/invalid feeds retain the last validated catalogue.
            drop(store);
            std::thread::sleep(Duration::from_secs(24 * 60 * 60));
        }
    });
    store
}
#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Value {
        serde_json::from_slice(include_bytes!("../catalog.json")).unwrap()
    }
    #[test]
    fn accepts_common_catalogue_and_preserves_measurements() {
        let result = parse(&serde_json::to_vec(&fixture()).unwrap()).unwrap();
        assert_eq!(result.len(), fixture()["models"].as_array().unwrap().len());
        assert!(result.iter().any(|m| m.id == crate::catalog::DEFAULT));
        assert!(result
            .iter()
            .all(|m| m.url.starts_with("https://downloads.nessie.works/")));
    }
    #[test]
    fn rejects_untrusted_downloads_sizes_and_incompatible_schema() {
        for (field, value) in [
            ("url", "https://example.com/model.gguf"),
            ("name", "../model.gguf"),
            ("sha256", "bad"),
        ] {
            let mut input = fixture();
            input["models"][0]["variants"]["transcribe-cpp"]["files"][0][field] = value.into();
            assert!(parse(&serde_json::to_vec(&input).unwrap()).is_err());
        }
        let mut input = fixture();
        input["schema"] = 2.into();
        assert!(parse(&serde_json::to_vec(&input).unwrap()).is_err());
        input = fixture();
        input["models"][0]["variants"]["transcribe-cpp"]["minimumMemoryBytes"] = 1.into();
        assert!(parse(&serde_json::to_vec(&input).unwrap()).is_err());
    }
    #[test]
    fn skips_engine_versions_this_client_cannot_load() {
        let mut input = fixture();
        let total = input["models"].as_array().unwrap().len();
        input["models"][0]["variants"]["transcribe-cpp"]["engineVersion"] = "1.0.0".into();
        let parsed = parse(&serde_json::to_vec(&input).unwrap()).unwrap();
        assert_eq!(parsed.len(), total - 1);
        assert!(parsed
            .iter()
            .any(|m| m.id.starts_with("cohere-transcribe-2.0-nano-")));
    }
    #[test]
    fn withdrawal_preserves_only_installed_versions_and_not_the_bundled_inventory() {
        let old = parse(&serde_json::to_vec(&fixture()).unwrap()).unwrap();
        let mut input = fixture();
        input["models"].as_array_mut().unwrap().remove(0);
        input["models"].as_array_mut().unwrap().remove(0);
        let fresh = parse(&serde_json::to_vec(&input).unwrap()).unwrap();
        let directory = std::env::temp_dir().join(format!(
            "nessie-catalogue-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let installed = directory.join("models").join(&old[0].sha256);
        std::fs::create_dir_all(&installed).unwrap();
        std::fs::write(installed.join("installed"), b"1").unwrap();
        let result = combine(fresh.clone(), &old, &directory);
        assert!(result.iter().any(|e| e.id == old[0].id));
        assert!(!result.iter().any(|e| e.id == old[1].id));
        std::fs::remove_dir_all(&directory).unwrap();
        // A retained SQLite descriptor is not an installation after Remove.
        assert_eq!(combine(fresh.clone(), &old, &directory).len(), fresh.len());
    }
}
