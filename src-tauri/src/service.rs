//! Mail from the server, with what is known of it saved on this computer. Everything here blocks:
//! call it from a background thread.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use crate::mail::{Account, AccountId, Body, Error, Folder, Message, MessageId, Page};
use crate::storage::Store;

/// Where the mail comes from. Accounts are known by their email address.
pub trait Server: Send + Sync {
    /// The newest messages of a folder, or those of `page`, the `next` of the page before.
    fn page(&self, email: &str, folder: Folder, page: Option<&str>) -> Result<Page, Error>;
    /// The ids of the newest messages in the inbox. Costs little, so it can be asked often.
    fn newest(&self, email: &str) -> Result<Vec<MessageId>, Error>;
    /// The messages with these ids, newest first, without those deleted in the meantime.
    fn messages(&self, email: &str, ids: &[MessageId]) -> Result<Vec<Message>, Error>;
    fn body(&self, email: &str, id: &MessageId) -> Result<Body, Error>;
    fn attachment(&self, email: &str, id: &MessageId, part: &str) -> Result<Vec<u8>, Error>;
    fn mark_read(&self, email: &str, id: &MessageId) -> Result<(), Error>;
    /// Lets the user sign in, suggesting `email`, and returns the address they chose.
    fn sign_in(&self, email: Option<&str>, cancelled: &AtomicBool) -> Result<String, Error>;
    fn sign_out(&self, email: &str) -> Result<(), Error>;
}

pub struct Service {
    server: Box<dyn Server>,
    store: Store,
    /// When messages were last marked read here: a list asked for earlier may not know.
    read: Mutex<HashMap<(AccountId, MessageId), Instant>>,
}

impl Service {
    pub fn new(server: impl Server + 'static, store: Store) -> Service {
        Service {
            server: Box::new(server),
            store,
            read: Mutex::default(),
        }
    }

    pub fn accounts(&self) -> Result<Vec<Account>, Error> {
        self.store.accounts().map_err(storage)
    }

    /// Adds the account the user signs in to, or signs it in again if it is already there.
    pub fn sign_in(&self, email: Option<&str>, cancelled: &AtomicBool) -> Result<AccountId, Error> {
        let email = self.server.sign_in(email, cancelled)?;
        self.store.add_account(&email).map_err(storage)
    }

    pub fn remove(&self, account: AccountId) -> Result<(), Error> {
        self.server.sign_out(&self.email(account)?)?;
        self.store.remove_account(account).map_err(storage)
    }

    fn email(&self, account: AccountId) -> Result<String, Error> {
        let email = self.store.email(account).map_err(storage)?;
        email.ok_or_else(|| Error::Failed("This account was removed.".into()))
    }

    /// The messages seen last time, to show while [`refresh`](Service::refresh) runs.
    pub fn saved(&self, account: AccountId, folder: Folder) -> Result<Vec<Message>, Error> {
        self.store.messages(account, folder).map_err(storage)
    }

    /// Fetches the first page of a folder, and saves it for next time.
    pub fn refresh(&self, account: AccountId, folder: Folder) -> Result<Page, Error> {
        let page = self.page(account, folder, None)?;
        self.store
            .save_messages(account, folder, &page.messages)
            .map_err(storage)?;
        Ok(page)
    }

    /// Fetches the page that the one before it calls `next`.
    pub fn page(
        &self,
        account: AccountId,
        folder: Folder,
        next: Option<&str>,
    ) -> Result<Page, Error> {
        let start = Instant::now();
        let mut page = self.server.page(&self.email(account)?, folder, next)?;
        let read = self.read.lock().unwrap();
        for message in &mut page.messages {
            let read = read.get(&(account, message.id.clone()));
            message.unread &= read.is_none_or(|read| *read < start);
        }
        Ok(page)
    }

    pub fn newest(&self, account: AccountId) -> Result<Vec<MessageId>, Error> {
        self.server.newest(&self.email(account)?)
    }

    pub fn messages(&self, account: AccountId, ids: &[MessageId]) -> Result<Vec<Message>, Error> {
        self.server.messages(&self.email(account)?, ids)
    }

    pub fn set_notify(&self, account: AccountId, notify: bool) -> Result<(), Error> {
        self.store.set_notify(account, notify).map_err(storage)
    }

    pub fn body(&self, account: AccountId, id: &MessageId) -> Result<Body, Error> {
        self.server.body(&self.email(account)?, id)
    }

    pub fn attachment(
        &self,
        account: AccountId,
        id: &MessageId,
        part: &str,
    ) -> Result<Vec<u8>, Error> {
        self.server.attachment(&self.email(account)?, id, part)
    }

    pub fn mark_read(&self, account: AccountId, id: &MessageId) -> Result<(), Error> {
        let now = || {
            let mut read = self.read.lock().unwrap();
            read.insert((account, id.clone()), Instant::now());
        };
        now();
        self.server.mark_read(&self.email(account)?, id)?;
        now();
        self.store.mark_read(account, id).map_err(storage)
    }

    pub fn setting(&self, name: &str) -> Result<Option<String>, Error> {
        self.store.setting(name).map_err(storage)
    }

    pub fn save_setting(&self, name: &str, value: &str) -> Result<(), Error> {
        self.store.save_setting(name, value).map_err(storage)
    }
}

fn storage(error: rusqlite::Error) -> Error {
    Error::Failed(format!(
        "Could not use the mail saved on this computer: {error}"
    ))
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::mpsc::{Receiver, Sender, channel};

    use super::*;

    /// Answers a page only when told to, always with one unread message.
    struct Slow {
        asked: Sender<()>,
        go: Mutex<Receiver<()>>,
    }

    impl Server for Slow {
        fn page(&self, _: &str, _: Folder, _: Option<&str>) -> Result<Page, Error> {
            self.asked.send(()).unwrap();
            self.go.lock().unwrap().recv().unwrap();
            let message = Message {
                id: "1".into(),
                from: String::new(),
                to: String::new(),
                subject: String::new(),
                preview: String::new(),
                received: 0,
                unread: true,
            };
            let messages = vec![message];
            Ok(Page {
                messages,
                next: None,
            })
        }

        fn newest(&self, _: &str) -> Result<Vec<MessageId>, Error> {
            unreachable!()
        }

        fn messages(&self, _: &str, _: &[MessageId]) -> Result<Vec<Message>, Error> {
            unreachable!()
        }

        fn body(&self, _: &str, _: &MessageId) -> Result<Body, Error> {
            unreachable!()
        }

        fn attachment(&self, _: &str, _: &MessageId, _: &str) -> Result<Vec<u8>, Error> {
            unreachable!()
        }

        fn mark_read(&self, _: &str, _: &MessageId) -> Result<(), Error> {
            Ok(())
        }

        fn sign_in(&self, _: Option<&str>, _: &AtomicBool) -> Result<String, Error> {
            unreachable!()
        }

        fn sign_out(&self, _: &str) -> Result<(), Error> {
            Ok(())
        }
    }

    #[test]
    fn a_message_read_during_a_refresh_stays_read_but_not_for_ever() {
        let (asked, was_asked) = channel();
        let (answer, go) = channel();
        let store = Store::in_memory();
        let account = store.add_account("a@example.com").unwrap();
        let go = Mutex::new(go);
        let service = Arc::new(Service::new(Slow { asked, go }, store));

        let unread = |during: &dyn Fn()| {
            let other = service.clone();
            let refresh = std::thread::spawn(move || other.refresh(account, Folder::Inbox));
            was_asked.recv().unwrap();
            during();
            answer.send(()).unwrap();
            refresh.join().unwrap().unwrap().messages[0].unread
        };
        assert!(!unread(&|| service
            .mark_read(account, &"1".into())
            .unwrap()));
        // Marked unread again elsewhere.
        assert!(unread(&|| {}));
        // An account removed meanwhile gets no mail.
        let other = service.clone();
        let refresh = std::thread::spawn(move || other.refresh(account, Folder::Inbox));
        was_asked.recv().unwrap();
        service.remove(account).unwrap();
        answer.send(()).unwrap();
        assert!(refresh.join().unwrap().is_err());
    }
}
