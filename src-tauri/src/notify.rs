//! Notifications of the system.

/// What the system knows Mochi by.
#[cfg(windows)]
const APP: &str = "mail.mochi.desktop";

/// Tells Windows the name and icon to show, which it otherwise takes from an installer.
#[cfg(windows)]
pub fn register(folder: &std::path::Path) -> Result<(), String> {
    let icon = folder.join("icon.png");
    std::fs::write(&icon, include_bytes!("../icons/128x128.png")).map_err(|e| e.to_string())?;
    let path = format!(r"Software\Classes\AppUserModelId\{APP}");
    let key = windows_registry::CURRENT_USER.create(path);
    key.and_then(|key| {
        key.set_string("DisplayName", "Mochi")?;
        key.set_string("IconUri", &*icon.to_string_lossy())
    })
    .map_err(|e| e.to_string())
}

/// `clicked` runs if the user selects the notification while Mochi is still open.
#[cfg(windows)]
pub fn show(
    [title, text, account]: [&str; 3],
    clicked: impl Fn() + Send + 'static,
) -> Result<(), String> {
    let toast = tauri_winrt_notification::Toast::new(APP)
        .title(title)
        .text1(text)
        .text2(account)
        .on_activated(move |_| {
            clicked();
            Ok(())
        });
    toast.show().map_err(|e| e.to_string())
}

#[cfg(not(windows))]
pub fn register(_: &std::path::Path) -> Result<(), String> {
    Ok(())
}

/// shortcut: nothing happens on a click, until this is tried on a Mac.
#[cfg(not(windows))]
pub fn show(
    [title, text, account]: [&str; 3],
    _: impl Fn() + Send + 'static,
) -> Result<(), String> {
    let mut notification = notify_rust::Notification::new();
    let shown = notification
        .summary(title)
        .body(&format!("{text}\n{account}"))
        .show();
    shown.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(all(test, windows))]
mod tests {
    /// Shows a real one for a moment, so it runs only when asked for: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn windows_accepts_a_notification() {
        let folder = std::env::temp_dir();
        super::register(&folder).unwrap();
        super::show(
            ["Mochi <b>", "ทดสอบการแจ้งเตือน & \"test\"", "me@example.com"],
            || {},
        )
        .unwrap();
    }
}
