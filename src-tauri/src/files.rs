//! Files from messages, saved in the Downloads folder. Their names and content come from anyone.

use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::Path;
use std::process::Command;

/// Saves a file next to those already there, and returns the name it got.
pub fn save(folder: &Path, name: &str, content: &[u8]) -> Result<String, String> {
    let failed = |e| format!("Could not save the file: {e}");
    let name = safe(name);
    let (stem, extension) = split(&name);
    for n in 0.. {
        let name = match n {
            0 => name.clone(),
            n => format!("{stem} ({n}){extension}"),
        };
        let path = folder.join(&name);
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(failed(e)),
        };
        // Windows then warns before it runs the file, and Office opens it protected. Some disks
        // cannot hold the mark.
        if cfg!(windows) {
            let mark = folder.join(format!("{name}:Zone.Identifier"));
            let _ = fs::write(mark, "[ZoneTransfer]\r\nZoneId=3\r\n");
        }
        if let Err(e) = file.write_all(content) {
            drop(file);
            let _ = fs::remove_file(&path);
            return Err(failed(e));
        }
        return Ok(name);
    }
    unreachable!("some number is free")
}

/// Shows a saved file in its folder, without opening it.
pub fn show(folder: &Path, name: &str) -> Result<(), String> {
    let path = folder.join(safe(name));
    if !path.exists() {
        return Err("This file is no longer in the Downloads folder.".into());
    }
    #[cfg(windows)]
    let started = {
        use std::os::windows::process::CommandExt;
        // It has its own rules for quotes, and a safe name has none.
        let select = format!("/select,\"{}\"", path.display());
        Command::new("explorer").raw_arg(select).spawn()
    };
    #[cfg(not(windows))]
    let started = Command::new("open").arg("-R").arg(path).spawn();
    started
        .map(|_| ())
        .map_err(|e| format!("Could not open the folder: {e}"))
}

/// A name that stays in its folder, is allowed everywhere, and shows its real extension.
fn safe(name: &str) -> String {
    let name: String = name
        .chars()
        // These turn the direction of text around, so that “exe.pdf” can be a program.
        .filter(|c| !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .filter(|c| !c.is_control())
        .map(|c| if r#"<>:"/\|?*"#.contains(c) { '_' } else { c })
        .collect();
    let name = name.trim().trim_end_matches(['.', ' ']);
    let (stem, extension) = split(name);
    let extension: String = extension.chars().take(20).collect();
    let stem: String = stem.chars().take(80).collect();
    // Windows takes these for devices, whatever comes after the first dot.
    let first = stem
        .split('.')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase();
    let port = first.strip_prefix("COM").or(first.strip_prefix("LPT"));
    let device = matches!(&*first, "CON" | "PRN" | "AUX" | "NUL")
        || port.is_some_and(|n| n.chars().count() == 1);
    match (stem.is_empty(), device) {
        (true, _) => format!("file{extension}"),
        (_, true) => format!("_{stem}{extension}"),
        _ => format!("{stem}{extension}"),
    }
}

/// The name and its extension, with the dot.
fn split(name: &str) -> (&str, &str) {
    name.split_at(name.rfind('.').filter(|at| *at > 0).unwrap_or(name.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_from_a_message_are_made_safe() {
        for (name, expected) in [
            ("รายงาน 1.pdf", "รายงาน 1.pdf"),
            (r"..\..\evil.exe", ".._.._evil.exe"),
            ("/etc/x:y\n.txt. ", "_etc_x_y.txt"),
            ("invoice\u{202e}fdp.exe", "invoicefdp.exe"),
            ("con.txt", "_con.txt"),
            ("COM1.a.txt", "_COM1.a.txt"),
            ("..", "file"),
            ("", "file"),
        ] {
            assert_eq!(safe(name), expected);
            assert_eq!(safe(expected), expected);
        }
        assert_eq!(
            safe(&format!("{}.pdf", "ก".repeat(300))).chars().count(),
            84
        );
    }

    #[test]
    fn nothing_is_overwritten_and_files_are_marked() {
        let folder = std::env::temp_dir().join(format!("mochi-files-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let saved = [b"1", b"2", b"3"].map(|content| save(&folder, "a.b.txt", content).unwrap());
        assert_eq!(saved, ["a.b.txt", "a.b (1).txt", "a.b (2).txt"]);
        assert_eq!(fs::read(folder.join("a.b.txt")).unwrap(), b"1");
        if cfg!(windows) {
            let mark = fs::read_to_string(folder.join("a.b.txt:Zone.Identifier")).unwrap();
            assert!(mark.contains("ZoneId=3"));
        }
        assert!(show(&folder, "other.txt").is_err());
        fs::remove_dir_all(&folder).unwrap();
        assert!(save(&folder, "a.txt", b"").is_err());
    }
}
