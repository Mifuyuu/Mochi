//! Refresh tokens and the key of the [`vault`](crate::vault), in the credential store of the system: Credential Manager on Windows, the
//! keychain on macOS.

use keyring::{Entry, Error};

const APP: &str = "Mochi";
/// Its name until 0.2.8.
const OLD: &str = "Mochi Mail";

/// Windows can lose an entry when two programs write at once, even one that it said was saved. So what
/// is under the old name goes only once the new one was still there at a later time.
pub fn load(email: &str) -> Result<Option<String>, String> {
    if let Some(token) = read(APP, email)? {
        let _ = remove(OLD, email);
        return Ok(Some(token));
    }
    let token = read(OLD, email)?;
    if let Some(token) = &token {
        // If that fails, the old one is still there the next time.
        let _ = save(email, token);
    }
    Ok(token)
}

pub fn save(email: &str, token: &str) -> Result<(), String> {
    for _ in 0..3 {
        entry(APP, email)?.set_password(token).map_err(failed)?;
        if read(APP, email)?.is_some_and(|kept| kept == token) {
            return Ok(());
        }
    }
    Err("The password store of this computer did not keep what was saved.".into())
}

/// Does nothing if there is no token.
pub fn delete(email: &str) -> Result<(), String> {
    remove(OLD, email)?;
    remove(APP, email)
}

fn read(app: &str, email: &str) -> Result<Option<String>, String> {
    match entry(app, email)?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(failed(error)),
    }
}

fn remove(app: &str, email: &str) -> Result<(), String> {
    match entry(app, email)?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(error) => Err(failed(error)),
    }
}

fn entry(app: &str, email: &str) -> Result<Entry, String> {
    Entry::new(app, email).map_err(failed)
}

fn failed(error: Error) -> String {
    // Not the whole error: one kind holds the secret itself.
    let reason = match error {
        Error::BadEncoding(_) => "it holds something else".into(),
        error => error.to_string(),
    };
    format!("Could not use the password store of this computer: {reason}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Uses the real store, with an address nobody can have.
    #[test]
    fn a_token_is_kept_until_it_is_deleted() {
        let email = format!("self-test-{}@mochi.invalid", std::process::id());
        assert_eq!(load(&email), Ok(None));
        save(&email, "first").unwrap();
        save(&email, "second").unwrap();
        let kept = load(&email);
        delete(&email).unwrap();
        assert_eq!(kept, Ok(Some("second".into())));
        assert_eq!(load(&email), Ok(None));
        assert_eq!(delete(&email), Ok(()));
    }

    #[test]
    fn a_token_from_an_earlier_version_moves_to_the_new_name() {
        let email = format!("self-test-old-{}@mochi.invalid", std::process::id());
        let keep = || entry(OLD, &email).unwrap().set_password("kept").unwrap();
        keep();
        let first = load(&email);
        let both = (read(APP, &email), read(OLD, &email));
        let second = load(&email);
        let one = (read(APP, &email), read(OLD, &email));
        // Signing out leaves neither.
        keep();
        delete(&email).unwrap();
        let kept = || Ok(Some("kept".into()));
        assert_eq!((first, second), (kept(), kept()));
        assert_eq!(both, (kept(), kept()));
        assert_eq!(one, (kept(), Ok(None)));
        assert_eq!(load(&email), Ok(None));
    }
}
