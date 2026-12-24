fn main() {
    // Tauri does not notice new icons by itself.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
