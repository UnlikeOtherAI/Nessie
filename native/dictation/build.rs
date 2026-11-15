fn main() {
    let include = std::env::var("DEP_SQLITE3_INCLUDE").expect("bundled SQLite headers");
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .include(include)
        .include("core/include")
        .file("core/src/core.cpp")
        .file("core/src/storage.cpp")
        .file("core/src/library.cpp")
        .file("core/src/history_sync.cpp")
        .compile("nessie_dictation_core");
    println!("cargo:rerun-if-changed=core");
    println!("cargo:rerun-if-changed=platform");
    println!("cargo:rerun-if-changed=apple");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        cc::Build::new()
            .cpp(true)
            .std("c++17")
            .flag("-fobjc-arc")
            .include("core/include")
            .file("apple/history_sync.mm")
            .compile("dictation_history_sync");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var_os("CARGO_FEATURE_CAPTURE").is_some()
    {
        cc::Build::new()
            .cpp(true)
            .flag("-fobjc-arc")
            .file("platform/insertion.mm")
            .compile("dictation_insertion");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
    }
}
