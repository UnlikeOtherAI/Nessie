//! Installed factories select their own release; Desktop retains its consumer protocol.
use std::{fs, path::{Path, PathBuf}};

const UNAVAILABLE: &str = "Nessie Desktop's packaged executor runtime is unavailable.";

pub(super) fn helper() -> Result<Option<PathBuf>, String> {
    #[cfg(target_os = "macos")]
    let root = PathBuf::from("/Library/Application Support/Nessie Executor");
    #[cfg(target_os = "linux")]
    let root = PathBuf::from("/usr/lib/nessie-executor");
    #[cfg(windows)]
    let root = nessie_windows_common::update_admission::known_folder(
        &windows_sys::Win32::UI::Shell::FOLDERID_ProgramFiles,
    )?.join("Nessie Executor");
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    return Ok(None);
    #[cfg(any(target_os = "macos", target_os = "linux", windows))]
    {
        let directory = if cfg!(windows) { root.clone() } else { root.join("current") };
        let selected = select(&root, &directory, cfg!(windows))?;
        #[cfg(windows)]
        if let Some(path) = &selected {
            // Match the service's protected directory, exact hashes and publisher.
            let mut release = nessie_windows_common::release::load_at(path,
                option_env!("NESSIE_DESKTOP_WINDOWS_SIGNER_EKU"))?;
            release.verify_launch_consumers(option_env!("NESSIE_DESKTOP_WINDOWS_SIGNER_EKU"))?;
        }
        Ok(selected)
    }
}

fn select(root: &Path, release: &Path, windows: bool) -> Result<Option<PathBuf>, String> {
    match fs::symlink_metadata(root) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(UNAVAILABLE.into()),
        Ok(metadata) if !metadata.is_dir() || metadata.file_type().is_symlink() => return Err(UNAVAILABLE.into()),
        _ => {},
    }
    let helper = if windows { "nessie-executor-native.exe" } else { "nessie-executor-native" };
    let node = if windows { "nessie-executor-runtime.exe" } else { "nessie-executor-runtime" };
    for name in [helper, node, "nessie-executor.cjs"] {
        let entry = fs::symlink_metadata(release.join(name)).map_err(|_| UNAVAILABLE)?;
        if !entry.is_file() || entry.file_type().is_symlink() { return Err(UNAVAILABLE.into()); }
    }
    Ok(Some(release.join(helper)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installed_repair_never_falls_back_to_an_older_bundled_runtime() {
        let temporary = std::env::temp_dir().join(format!("nessie-desktop-native-{}", std::process::id()));
        assert_eq!(select(&temporary, &temporary.join("current"), false).unwrap(), None);
        let selected = temporary.join("current");
        fs::create_dir_all(&selected).unwrap();
        assert!(select(&temporary, &selected, false).is_err());
        for name in ["nessie-executor-native", "nessie-executor-runtime", "nessie-executor.cjs"] {
            fs::write(selected.join(name), "fixture").unwrap();
        }
        assert_eq!(select(&temporary, &selected, false).unwrap(), Some(selected.join("nessie-executor-native")));
        fs::remove_file(selected.join("nessie-executor.cjs")).unwrap();
        assert!(select(&temporary, &selected, false).is_err());
        fs::remove_dir_all(&temporary).unwrap();
    }
}
