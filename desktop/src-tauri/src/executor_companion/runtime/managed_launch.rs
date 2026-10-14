//! Select the installed native release; its creator proves custody before Node runs.
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::{Path, PathBuf}};

const RELEASES: &str = "/Library/Application Support/Nessie Executor/releases";

pub(super) fn mac_helper(runtime: &Path) -> Option<PathBuf> {
    select(runtime, Path::new(RELEASES))
}

fn select(runtime: &Path, releases: &Path) -> Option<PathBuf> {
    let mut bytes = Vec::new();
    fs::File::open(runtime.join("manifest.json")).ok()?.take(65_537).read_to_end(&mut bytes).ok()?;
    if bytes.len() > 65_536 { return None; }
    let digest = format!("{:x}", Sha256::digest(&bytes));
    let release = releases.join(digest);
    for name in ["nessie-executor-native", "nessie-executor-runtime", "nessie-executor.cjs"] {
        if !fs::symlink_metadata(release.join(name)).ok()?.is_file() { return None; }
    }
    Some(release.join("nessie-executor-native"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_binds_exact_manifest_and_requires_the_complete_release() {
        let temporary = std::env::temp_dir().join(format!("nessie-desktop-native-{}", std::process::id()));
        let runtime = temporary.join("runtime");
        let releases = temporary.join("releases");
        fs::create_dir_all(&runtime).unwrap();
        let manifest = b"{\"fixture\":1}\n";
        fs::write(runtime.join("manifest.json"), manifest).unwrap();
        let selected = releases.join(format!("{:x}", Sha256::digest(manifest)));
        fs::create_dir_all(&selected).unwrap();
        for name in ["nessie-executor-native", "nessie-executor-runtime", "nessie-executor.cjs"] {
            fs::write(selected.join(name), "fixture").unwrap();
        }
        assert_eq!(select(&runtime, &releases), Some(selected.join("nessie-executor-native")));
        fs::remove_file(selected.join("nessie-executor.cjs")).unwrap();
        assert!(select(&runtime, &releases).is_none());
        fs::write(runtime.join("manifest.json"), b"{\"fixture\":2}\n").unwrap();
        assert!(select(&runtime, &releases).is_none());
        fs::write(runtime.join("manifest.json"), vec![0_u8; 65_537]).unwrap();
        assert!(select(&runtime, &releases).is_none());
        fs::remove_dir_all(&temporary).unwrap();
    }
}
