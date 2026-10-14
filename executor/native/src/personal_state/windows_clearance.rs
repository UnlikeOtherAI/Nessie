use super::{failure, pin, pin_directories, rejected, text};
use crate::{personal_state_context, protocol::NativeError, state_security};
use std::{fs::File, io::Read};

/// Retain every owner-only directory through the service clearance call. Only
/// public guard metadata and file names are inspected; no provider bytes open.
pub fn verify_deletion() -> Result<Vec<File>, NativeError> {
    let root = personal_state_context::protected_root()?;
    let mut held = pin_directories(&root, &root, false)?;
    let guard = root.join("guard.json");
    held.push(pin(&guard, false)?);
    state_security::verify_owner_only_file(text(&guard)?)?;
    let mut bytes = Vec::new();
    File::open(&guard)
        .map_err(|_| failure())?
        .take(1_048_577)
        .read_to_end(&mut bytes)
        .map_err(|_| failure())?;
    if bytes.len() > 1_048_576 {
        return Err(rejected());
    }
    let guard: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| rejected())?;
    if guard["version"] != 1 || guard.get("protection") != Some(&serde_json::Value::Null) {
        return Err(rejected());
    }
    let profiles = root.join("profiles");
    if !profiles.try_exists().map_err(|_| failure())? {
        return Ok(held);
    }
    held.push(pin(&profiles, true)?);
    state_security::verify_owner_only(text(&profiles)?)?;
    let mut count = 0;
    for entry in std::fs::read_dir(&profiles).map_err(|_| failure())? {
        count += 1;
        if count > 256 {
            return Err(rejected());
        }
        let entry = entry.map_err(|_| failure())?;
        held.push(pin(&entry.path(), true)?);
        state_security::verify_owner_only(text(&entry.path())?)?;
        for item in std::fs::read_dir(entry.path()).map_err(|_| failure())? {
            let item = item.map_err(|_| failure())?;
            let name = item.file_name();
            let name = name.to_str().ok_or_else(rejected)?;
            if name == "credentials.json"
                || name == "companion-key.json"
                || name.starts_with(".draft-")
            {
                return Err(rejected());
            }
        }
    }
    Ok(held)
}
