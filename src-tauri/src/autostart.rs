//! Starting Mochi together with the computer.

/// What the system starts Mochi with. It then opens no window.
pub const QUIET: &str = "--background";
/// With a window after all. An update repeats what Mochi was started with and adds one of the two, so the
/// last one counts.
pub const SHOWN: &str = "--shown";

#[cfg(windows)]
pub use windows::{is_on, rename, set};

#[cfg(windows)]
mod windows {
    use windows_registry::{CURRENT_USER, Key, Result};

    const NAME: &str = "Mochi";
    /// The name until 0.2.8.
    const OLD: &str = "Mochi Mail";

    struct Keys {
        run: Key,
        /// What the user turned off in the settings of Windows or in Task Manager.
        approved: Key,
    }

    impl Keys {
        fn open(folder: &str) -> Result<Self> {
            Ok(Self {
                run: CURRENT_USER.create(format!(r"{folder}\Run"))?,
                approved: CURRENT_USER.create(format!(r"{folder}\Explorer\StartupApproved\Run"))?,
            })
        }

        /// With what the user turned off in Windows.
        fn rename(&self) -> Result<()> {
            let Ok(command) = self.run.get_string(OLD) else {
                return Ok(());
            };
            if let Ok(value) = self.approved.get_value(OLD) {
                self.approved.set_value(NAME, &value)?;
                self.approved.remove_value(OLD)?;
            }
            self.run.set_string(NAME, command)?;
            self.run.remove_value(OLD)
        }

        fn is_on(&self, command: &str) -> bool {
            let turned_off = self.approved.get_value(NAME);
            // Windows sets the lowest bit when it is off.
            let turned_off = turned_off.is_ok_and(|v| v.first().is_some_and(|b| b & 1 == 1));
            !turned_off && self.run.get_string(NAME).is_ok_and(|v| v == command)
        }

        fn set(&self, command: Option<&str>) -> Result<()> {
            if self.approved.get_type(NAME).is_ok() {
                self.approved.remove_value(NAME)?;
            }
            match command {
                Some(command) => self.run.set_string(NAME, command),
                None if self.run.get_type(NAME).is_ok() => self.run.remove_value(NAME),
                None => Ok(()),
            }
        }
    }

    fn keys() -> std::result::Result<Keys, String> {
        Keys::open(r"Software\Microsoft\Windows\CurrentVersion").map_err(|e| e.to_string())
    }

    fn command() -> std::result::Result<String, String> {
        let program = std::env::current_exe().map_err(|e| e.to_string())?;
        Ok(format!(r#""{}" {}"#, program.display(), super::QUIET))
    }

    /// Gives what an earlier version set its new name.
    pub fn rename() -> std::result::Result<(), String> {
        keys()?.rename().map_err(|e| e.to_string())
    }

    pub fn is_on() -> std::result::Result<bool, String> {
        Ok(keys()?.is_on(&command()?))
    }

    pub fn set(on: bool) -> std::result::Result<(), String> {
        let command = command()?;
        keys()?
            .set(on.then_some(&command))
            .map_err(|e| e.to_string())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn it_is_on_only_for_this_program_and_if_windows_agrees() {
            let folder = format!(r"Software\Mochi Mail Test {}", std::process::id());
            let keys = Keys::open(&folder).unwrap();
            assert!(!keys.is_on("a"));
            keys.set(None).unwrap();
            keys.set(Some("a")).unwrap();
            assert!(keys.is_on("a") && !keys.is_on("b"));
            let turned_off = [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
            let binary = windows_registry::Type::Bytes;
            keys.approved.set_bytes(NAME, binary, &turned_off).unwrap();
            assert!(!keys.is_on("a"));
            keys.set(Some("a")).unwrap();
            assert!(keys.is_on("a"));
            keys.set(None).unwrap();
            assert!(!keys.is_on("a"));

            // From an earlier version: on, then turned off in Windows.
            keys.run.set_string(OLD, "a").unwrap();
            keys.rename().unwrap();
            assert!(keys.is_on("a"));
            keys.run.set_string(OLD, "a").unwrap();
            keys.approved.set_bytes(OLD, binary, &turned_off).unwrap();
            keys.rename().unwrap();
            assert!(!keys.is_on("a") && keys.run.get_string(NAME).is_ok());
            assert!(keys.run.get_type(OLD).is_err() && keys.approved.get_type(OLD).is_err());
            CURRENT_USER.remove_tree(&folder).unwrap();
        }
    }
}

/// shortcut: not there on a Mac, until it can be tried on one.
#[cfg(not(windows))]
pub fn is_on() -> Result<bool, String> {
    Err("Mochi cannot start with a Mac yet.".into())
}

#[cfg(not(windows))]
pub fn rename() -> Result<(), String> {
    Ok(())
}

#[cfg(not(windows))]
pub fn set(_: bool) -> Result<(), String> {
    is_on().map(|_| ())
}
