//! Refresh tokens and the key of the [`vault`](crate::vault), in the credential store of the system: Credential Manager on Windows, the
//! keychain on macOS.

use keyring::{Entry, Error};

const APP: &str = "Mochi Mail";

pub fn load(email: &str) -> Result<Option<String>, String> {
    match entry(email)?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(failed(error)),
    }
}

pub fn save(email: &str, token: &str) -> Result<(), String> {
    entry(email)?.set_password(token).map_err(failed)
}

/// Does nothing if there is no token.
pub fn delete(email: &str) -> Result<(), String> {
    match entry(email)?.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(error) => Err(failed(error)),
    }
}

fn entry(email: &str) -> Result<Entry, String> {
    Entry::new(APP, email).map_err(failed)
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
}
