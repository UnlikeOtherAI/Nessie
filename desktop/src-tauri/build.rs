mod kelpie_build;

fn main() {
    kelpie_build::prepare(std::path::Path::new(env!("CARGO_MANIFEST_DIR")));
    tauri_build::build()
}
