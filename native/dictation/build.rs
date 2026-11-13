fn main() {
    let include = std::env::var("DEP_SQLITE3_INCLUDE").expect("bundled SQLite headers");
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .include(include)
        .include("core/include")
        .file("core/src/core.cpp")
        .compile("nessie_dictation_core");
    println!("cargo:rerun-if-changed=core");
}
