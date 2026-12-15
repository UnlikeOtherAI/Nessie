//! The installed native factory; its creator proves custody before Node runs.
//!
//! Once Nessie Computer's protected root exists, every executor command runs
//! through `current/nessie-executor-native managed-runtime`, exactly as the
//! Nessie Computer menu app does. The desktop never pins a release by its own
//! bundled manifest and never falls back to its bundled Node: a pinned or
//! direct Node is what made Nessie Desktop an old entrypoint, so the runtime
//! swap that repairs a stale install waited for it to quit. That contract is
//! what the `NessieExecutor*` keys in `Info.plist` declare.
use std::path::{Path, PathBuf};

const ROOT: &str = "/Library/Application Support/Nessie Executor";

pub(super) fn mac_helper() -> Option<PathBuf> {
    factory(Path::new(ROOT))
}

/// A partial installed update fails at its fixed factory; it never silently
/// starts the older Node bundled in this app instead.
fn factory(root: &Path) -> Option<PathBuf> {
    root.exists().then(|| root.join("current").join("nessie-executor-native"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_installed_root_always_selects_its_current_factory() {
        let temporary = std::env::temp_dir().join(format!("nessie-desktop-native-{}", std::process::id()));
        let root = temporary.join("Nessie Executor");
        assert_eq!(factory(&root), None, "no Nessie Computer: the bundled runtime runs");
        std::fs::create_dir_all(&root).unwrap();
        assert_eq!(factory(&root), Some(root.join("current").join("nessie-executor-native")),
            "selected even before `current` exists, so a partial install fails there");
        std::fs::remove_dir_all(&temporary).unwrap();
    }
}
