fn main() {
    let include = std::env::var("DEP_SQLITE3_INCLUDE").expect("bundled SQLite headers");
    cc::Build::new()
        .cpp(true)
        // sherpa-onnx's pinned Windows archive is static-MT-Release. Match its
        // C++ runtime; mixing /MD and /MT fails the native linker.
        .static_crt(std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows"))
        .std("c++17")
        .include(include)
        .include("core/include")
        .file("core/src/core.cpp")
        .compile("nessie_dictation_core");
    println!("cargo:rerun-if-changed=core");
    println!("cargo:rerun-if-changed=platform");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var_os("CARGO_FEATURE_CAPTURE").is_some()
    {
        cc::Build::new()
            .cpp(true)
            .flag("-fobjc-arc")
            .file("platform/insertion.mm")
            .compile("dictation_insertion");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
    }
}
