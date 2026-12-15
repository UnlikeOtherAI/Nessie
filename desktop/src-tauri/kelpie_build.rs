use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};

pub fn prepare(manifest: &Path) {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        prepare_windows(manifest);
        return;
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let manifest = manifest
        .canonicalize()
        .expect("canonical native manifest directory");
    let root = manifest
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .canonicalize()
        .expect("repository root");
    let out =
        PathBuf::from(std::env::var_os("OUT_DIR").expect("Cargo output directory")).join("kelpie");
    fs::create_dir_all(&out).expect("create native browser build output");
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => panic!("unsupported Apple browser architecture"),
    };
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    for config in ["tauri.conf.json", "tauri.appstore.conf.json"] {
        println!("cargo:rerun-if-changed={}", manifest.join(config).display());
    }
    println!(
        "cargo:rerun-if-changed={}",
        root.join("native/kelpie/apple").display()
    );
    println!(
        "cargo:rerun-if-changed={}",
        root.join("native/kelpie/.swiftlint.yml").display()
    );
    let sdk = root.join("vendor/kelpie");
    watch_sdk(
        &sdk,
        &[
            "core/apple",
            "core/native",
            "Tuist",
            "Tuist.swift",
            ".swiftlint.yml",
            "scripts/build-apple-sdk.sh",
            "scripts/prepare-macos-sdk-cef.sh",
            "scripts/stage-macos-cef.sh",
        ],
    );
    println!(
        "cargo:rerun-if-changed={}",
        root.join("scripts/prepare-kelpie-apple.sh").display()
    );
    let log = out.join("build.log");
    let output = fs::File::create(&log).expect("create native browser build log");
    let result = Command::new("bash")
        .arg(root.join("scripts/prepare-kelpie-apple.sh"))
        .arg(arch)
        .arg(&out)
        .arg(
            if std::env::var_os("CARGO_FEATURE_DIRECT_UPDATER").is_some()
                && std::env::var_os("CARGO_FEATURE_APP_STORE").is_none()
            {
                "chromium"
            } else {
                "webkit"
            },
        )
        .current_dir(&root)
        .stdout(Stdio::from(output.try_clone().expect("clone build log")))
        .stderr(Stdio::from(output))
        .status()
        .expect("start the Apple browser SDK build");
    require_build_success(result, "Apple", &log);
    let framework = out.join("NessieKelpie.framework");
    assert!(
        framework.join("NessieKelpie").is_file(),
        "native browser framework was not produced"
    );
    let stage = manifest.join("resources/kelpie");
    fs::create_dir_all(&stage).expect("create browser framework staging directory");
    let stage = stage
        .canonicalize()
        .expect("canonical browser staging directory");
    assert!(
        stage.starts_with(&manifest),
        "browser staging must stay inside the native worktree"
    );
    let marker = stage.join("generated.txt");
    let destination = stage.join("NessieKelpie.framework");
    if destination.exists() {
        let owned =
            fs::read_to_string(&marker).ok().as_deref() == Some("Nessie Kelpie build output\n");
        let plain_directory = fs::symlink_metadata(&destination)
            .map(|info| info.file_type().is_dir())
            .unwrap_or(false);
        assert!(
            owned && plain_directory,
            "refusing to replace an unowned native framework"
        );
        // A fixed child beneath this worktree's canonical manifest directory.
        fs::remove_dir_all(&destination).expect("replace generated native browser framework");
    }
    let result = Command::new("ditto")
        .arg(&framework)
        .arg(&destination)
        .status()
        .expect("stage native browser framework");
    assert!(result.success(), "could not stage the browser framework");
    fs::write(marker, "Nessie Kelpie build output\n").expect("mark generated browser output");
    println!("cargo:rustc-link-search=framework={}", out.display());
    println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
    // Cargo-run/test binaries also need the generated framework outside an app bundle.
    if std::env::var("PROFILE").as_deref() == Ok("debug") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,{}", out.display());
    }
}

fn prepare_windows(manifest: &Path) {
    assert_eq!(
        std::env::var("CARGO_CFG_TARGET_ARCH").as_deref(),
        Ok("x86_64"),
        "Windows browser requires x64"
    );
    let root = manifest
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .canonicalize()
        .expect("repository root");
    let root = windows_shell_path(&root);
    // MSVC still rejects CEF source paths at MAX_PATH; Cargo release OUT_DIR adds
    // enough nesting to hit that limit even in the short GitHub runner checkout.
    let out = root.join(".artifacts/k");
    fs::create_dir_all(&out).expect("create native browser build output");
    for file in [
        "native/kelpie/windows",
        "scripts/prepare-kelpie-windows.ps1",
        "desktop/src-tauri/tauri.conf.json",
        "desktop/src-tauri/icons/icon.ico",
        "desktop/scripts/sign-kelpie-windows.mjs",
    ] {
        println!("cargo:rerun-if-changed={}", root.join(file).display());
    }
    watch_sdk(
        &root.join("vendor/kelpie"),
        &[
            "core/windows",
            "core/native",
            "scripts/download-cef-windows.ps1",
            "scripts/brand-bootstrap-windows.ps1",
            "LICENSE",
        ],
    );
    for name in [
        "NESSIE_KELPIE_CEF_ROOT",
        "NESSIE_KELPIE_CEF_WRAPPER",
        "NESSIE_WINDOWS_SIGN_COMMAND",
        "TAURI_CONFIG",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let log = out.join("build.log");
    let output = fs::File::create(&log).expect("create native browser build log");
    let result = Command::new("pwsh")
        .args(["-NoProfile", "-NonInteractive", "-File"])
        .arg(root.join("scripts/prepare-kelpie-windows.ps1"))
        .arg("-BuildDirectory")
        .arg(&out)
        .current_dir(&root)
        .stdout(Stdio::from(output.try_clone().expect("clone build log")))
        .stderr(Stdio::from(output))
        .status()
        .expect("start the Windows browser SDK build");
    require_build_success(result, "Windows", &log);
}

fn require_build_success(result: ExitStatus, platform: &str, log: &Path) {
    if result.success() {
        return;
    }
    if let Ok(bytes) = fs::read(log) {
        let contents = String::from_utf8_lossy(&bytes);
        eprintln!("Last native browser build log lines:");
        let tail: Vec<_> = contents.lines().rev().take(80).collect();
        for line in tail.into_iter().rev() {
            eprintln!("{line}");
        }
    }
    panic!(
        "{platform} browser SDK build failed; full log: {}",
        log.display()
    );
}

fn watch_sdk(sdk: &Path, inputs: &[&str]) {
    let tracked = Command::new("git")
        .arg("-C")
        .arg(sdk)
        .arg("ls-files")
        .args(inputs)
        .output()
        .expect("list tracked browser SDK inputs");
    assert!(
        tracked.status.success(),
        "could not enumerate browser SDK sources"
    );
    for file in String::from_utf8(tracked.stdout)
        .expect("SDK source paths are UTF-8")
        .lines()
    {
        println!("cargo:rerun-if-changed={}", sdk.join(file).display());
    }
    let head = Command::new("git")
        .arg("-C")
        .arg(&sdk)
        .args(["rev-parse", "--path-format=absolute", "--git-path", "HEAD"])
        .output()
        .expect("locate browser SDK revision");
    assert!(
        head.status.success(),
        "could not locate the browser SDK revision"
    );
    println!(
        "cargo:rerun-if-changed={}",
        String::from_utf8(head.stdout)
            .expect("SDK Git path is UTF-8")
            .trim()
    );
}

// cmd.exe, pnpm.cmd and CMake subprocess working directories require drive paths.
fn windows_shell_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let mut components = path.components();
        if let Some(Component::Prefix(prefix)) = components.next() {
            if let Prefix::VerbatimDisk(drive) = prefix.kind() {
                let mut normal = PathBuf::from(format!("{}:", char::from(drive)));
                normal.extend(components);
                return normal;
            }
        }
    }
    path.to_owned()
}
