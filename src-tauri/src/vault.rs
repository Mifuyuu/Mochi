//! Encrypts what is saved on this computer. The key is in the credential store of the system, so a
//! copy of the files says nothing. Programs that run as the user can still get both.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::prelude::{BASE64_STANDARD, Engine};

use crate::credentials;

/// Next to the tokens, which are named after addresses. No address is like this.
pub const KEY: &str = "database key";
const NONCE: usize = 12;

pub struct Vault(Aes256Gcm);

impl Vault {
    /// Makes a key if there is none. If the store does not answer, that is an error: a new key
    /// would make what is saved unreadable.
    pub fn open() -> Result<Vault, String> {
        let key = credentials::load(KEY)?;
        let key = key.and_then(|key| BASE64_STANDARD.decode(key).ok()?.try_into().ok());
        if let Some(key) = key {
            return Ok(Vault::new(key));
        }
        let key = random();
        credentials::save(KEY, &BASE64_STANDARD.encode(key))?;
        Ok(Vault::new(key))
    }

    pub fn new(key: [u8; 32]) -> Vault {
        Vault(Aes256Gcm::new(&key.into()))
    }

    pub fn seal(&self, content: &[u8]) -> Vec<u8> {
        let nonce: [u8; NONCE] = random();
        let sealed = self.0.encrypt(&Nonce::from(nonce), content);
        [&nonce[..], &sealed.expect("the content is small")].concat()
    }

    /// None if it was sealed with another key, or changed since.
    pub fn unseal(&self, sealed: &[u8]) -> Option<Vec<u8>> {
        let (nonce, sealed) = sealed.split_first_chunk::<NONCE>()?;
        self.0.decrypt(&Nonce::from(*nonce), sealed).ok()
    }
}

pub fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("the system has random numbers");
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_same_key_opens_what_was_not_changed() {
        let vault = Vault::new([1; 32]);
        let mut sealed = vault.seal("สวัสดี".as_bytes());
        assert_ne!(sealed, vault.seal("สวัสดี".as_bytes()));
        assert_eq!(vault.unseal(&sealed).unwrap(), "สวัสดี".as_bytes());
        assert_eq!(Vault::new([2; 32]).unseal(&sealed), None);
        assert_eq!(vault.unseal(&sealed[..5]), None);
        *sealed.last_mut().unwrap() ^= 1;
        assert_eq!(vault.unseal(&sealed), None);
    }
}
