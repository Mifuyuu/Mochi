use std::path::Path;

fn main() {
    add_client();
    // Tauri does not notice new icons by itself.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}

/// Takes the Google client from the file in `MOCHI_CLIENT`, if any, so that people can sign in without
/// one of their own. A program cannot keep it from those who take it apart, and Google does not expect
/// that. Under a new random key each time, it is at least not there to be read or searched for.
fn add_client() {
    println!("cargo:rerun-if-env-changed=MOCHI_CLIENT");
    let (mut key, mut locked) = (Vec::new(), Vec::new());
    if let Ok(path) = std::env::var("MOCHI_CLIENT") {
        println!("cargo:rerun-if-changed={path}");
        let file = std::fs::read(path).expect("the file in MOCHI_CLIENT can be read");
        let file: serde_json::Value = serde_json::from_slice(&file).expect("it is JSON");
        let field = |name| {
            file["installed"][name]
                .as_str()
                .expect("it is of a desktop app")
        };
        let client = format!("{}\n{}", field("client_id"), field("client_secret"));
        key = vec![0; client.len()];
        getrandom::fill(&mut key).expect("the system has random numbers");
        locked = client.bytes().zip(&key).map(|(a, b)| a ^ b).collect();
    }
    let code = format!("static KEY: &[u8] = &{key:?};\nstatic LOCKED: &[u8] = &{locked:?};\n");
    let folder = std::env::var("OUT_DIR").expect("Cargo sets it");
    std::fs::write(Path::new(&folder).join("client.rs"), code).expect("it can be written");
}
