//! Mail from the server, with what is known of it saved on this computer. Everything here blocks:
//! call it from a background thread.

use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use crate::mail::{
    Account, AccountId, Body, Change, Draft, Error, Folder, History, Key, Message, MessageId, Page,
    Profile, Waiting, Written,
};
use crate::storage::Store;

/// Where the mail comes from. Accounts are known by their email address.
pub trait Server: Send + Sync {
    /// The newest messages of a folder, or those of `page`, the `next` of the page before.
    fn page(&self, email: &str, folder: Folder, page: Option<&str>) -> Result<Page, Error>;
    /// The newest messages that Gmail finds, a page at a time too. It leaves out Spam and Trash
    /// unless the query names them.
    fn search(&self, email: &str, query: &str, page: Option<&str>) -> Result<Page, Error>;
    /// What happened after `since`, the `at` of an earlier one. Without it, only where to go on. Costs
    /// little, so it can be asked often. Fails with [`Error::NoMessage`] if that is too long ago.
    fn history(&self, email: &str, since: Option<&str>) -> Result<History, Error>;
    /// The messages with these ids, newest first, without those deleted in the meantime.
    fn messages(&self, email: &str, ids: &[MessageId]) -> Result<Vec<Message>, Error>;
    fn body(&self, email: &str, id: &MessageId) -> Result<Body, Error>;
    fn attachment(&self, email: &str, id: &MessageId, part: &str) -> Result<Vec<u8>, Error>;
    /// The name and content of a file in a message.
    fn file(&self, email: &str, id: &MessageId, part: &str) -> Result<(String, Vec<u8>), Error>;
    fn change(&self, email: &str, ids: &[MessageId], change: Change) -> Result<(), Error>;
    /// The names of the labels that the user made.
    fn labels(&self, email: &str) -> Result<Vec<String>, Error>;
    /// Puts such a label on messages, and makes it if there is none, or takes it off.
    fn label(&self, email: &str, ids: &[MessageId], label: &str, on: bool) -> Result<(), Error>;
    fn deliver(&self, email: &str, draft: Draft) -> Result<(), Error>;
    /// Lets the user sign in, suggesting `email`, and returns the account they chose.
    fn sign_in(&self, email: Option<&str>, cancelled: &AtomicBool) -> Result<Profile, Error>;
    fn sign_out(&self, email: &str) -> Result<(), Error>;
}

pub struct Service {
    server: Box<dyn Server>,
    store: Store,
    /// What was changed here, oldest first: a list asked for earlier may not know.
    changed: Mutex<Vec<Changed>>,
}

struct Changed {
    account: AccountId,
    ids: Vec<MessageId>,
    change: Change,
    /// When the server had made the change, or none while it is asked to.
    done: Option<Instant>,
}

impl Service {
    pub fn new(server: impl Server + 'static, store: Store) -> Service {
        Service {
            server: Box::new(server),
            store,
            changed: Mutex::default(),
        }
    }

    pub fn accounts(&self) -> Result<Vec<Account>, Error> {
        self.store.accounts().map_err(storage)
    }

    /// Adds the account the user signs in to, or signs it in again if it is already there.
    pub fn sign_in(&self, email: Option<&str>, cancelled: &AtomicBool) -> Result<AccountId, Error> {
        let profile = self.server.sign_in(email, cancelled)?;
        let account = self.store.add_account(&profile.email).map_err(storage)?;
        if !profile.name.is_empty() {
            self.store.set_profile(account, &profile).map_err(storage)?;
        }
        Ok(account)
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
        self.update(account, &mut page, start);
        page.messages.retain(|message| message.is_in(folder));
        Ok(page)
    }

    /// The window leaves out what was moved to Spam or Trash meanwhile.
    pub fn search(
        &self,
        account: AccountId,
        query: &str,
        next: Option<&str>,
    ) -> Result<Page, Error> {
        let start = Instant::now();
        let mut page = self.server.search(&self.email(account)?, query, next)?;
        self.update(account, &mut page, start);
        Ok(page)
    }

    /// Makes the changes in a page that was asked for at `start`, before they were made.
    fn update(&self, account: AccountId, page: &mut Page, start: Instant) {
        for changed in self.changed.lock().unwrap().iter() {
            if changed.account != account || changed.done.is_some_and(|done| done < start) {
                continue;
            }
            for message in &mut page.messages {
                if changed.ids.contains(&message.id) {
                    changed.change.apply(message);
                }
            }
        }
    }

    pub fn history(&self, account: AccountId, since: Option<&str>) -> Result<History, Error> {
        self.server.history(&self.email(account)?, since)
    }

    pub fn messages(&self, account: AccountId, ids: &[MessageId]) -> Result<Vec<Message>, Error> {
        self.server.messages(&self.email(account)?, ids)
    }

    pub fn draft(&self) -> Result<Option<String>, Error> {
        self.store.draft().map_err(storage)
    }

    pub fn save_draft(&self, draft: Option<&str>) -> Result<(), Error> {
        self.store.save_draft(draft).map_err(storage)
    }

    pub fn set_notify(&self, account: AccountId, notify: bool) -> Result<(), Error> {
        self.store.set_notify(account, notify).map_err(storage)
    }

    pub fn set_ai(&self, account: AccountId, ai: bool) -> Result<(), Error> {
        self.store.set_ai(account, ai).map_err(storage)
    }

    pub fn ai_drafts(&self) -> Result<Vec<Waiting>, Error> {
        self.store.ai_drafts().map_err(storage)
    }

    pub fn add_ai_draft(&self, account: AccountId, written: &Written) -> Result<(), Error> {
        self.store.add_ai_draft(account, written).map_err(storage)
    }

    pub fn remove_ai_draft(&self, id: u32) -> Result<(), Error> {
        self.store.remove_ai_draft(id).map_err(storage)
    }

    pub fn labels(&self, account: AccountId) -> Result<Vec<String>, Error> {
        self.server.labels(&self.email(account)?)
    }

    pub fn label(
        &self,
        account: AccountId,
        ids: &[MessageId],
        label: &str,
        on: bool,
    ) -> Result<(), Error> {
        self.server.label(&self.email(account)?, ids, label, on)
    }

    pub fn set_signature(&self, account: AccountId, text: &str) -> Result<(), Error> {
        self.store.set_signature(account, text).map_err(storage)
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

    pub fn file(
        &self,
        account: AccountId,
        id: &MessageId,
        part: &str,
    ) -> Result<(String, Vec<u8>), Error> {
        self.server.file(&self.email(account)?, id, part)
    }

    pub fn change(
        &self,
        account: AccountId,
        ids: &[MessageId],
        change: Change,
    ) -> Result<(), Error> {
        let email = self.email(account)?;
        self.changed.lock().unwrap().push(Changed {
            account,
            ids: ids.to_vec(),
            change,
            done: None,
        });
        let result = self.server.change(&email, ids, change);
        {
            let mut all = self.changed.lock().unwrap();
            let this = all.iter().position(|changed| {
                let same = changed.account == account && changed.ids == ids;
                same && changed.change == change && changed.done.is_none()
            });
            let this = this.expect("only its own call finishes a change");
            match &result {
                Ok(()) => all[this].done = Some(Instant::now()),
                Err(_) => drop(all.remove(this)),
            }
        }
        result?;
        self.store.change(account, ids, change).map_err(storage)
    }

    pub fn send(&self, account: AccountId, draft: Draft) -> Result<(), Error> {
        self.server.deliver(&self.email(account)?, draft)
    }

    pub fn keys(&self) -> Result<Vec<Key>, Error> {
        self.store.keys().map_err(storage)
    }

    pub fn add_key(&self, name: &str, key: &str) -> Result<(), Error> {
        self.store.add_key(name, key).map_err(storage)
    }

    pub fn remove_key(&self, id: u32) -> Result<(), Error> {
        self.store.remove_key(id).map_err(storage)
    }

    pub fn use_key(&self, key: &str) -> Result<bool, Error> {
        self.store.use_key(key).map_err(storage)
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
                domain: None,
                doubtful: false,
                to: String::new(),
                subject: String::new(),
                preview: String::new(),
                received: 0,
                unread: true,
                starred: false,
                important: false,
                inbox: true,
                spam: false,
                trashed: false,
            };
            let messages = vec![message];
            Ok(Page {
                messages,
                next: None,
            })
        }

        fn search(&self, _: &str, _: &str, _: Option<&str>) -> Result<Page, Error> {
            unreachable!()
        }

        fn history(&self, _: &str, _: Option<&str>) -> Result<History, Error> {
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

        fn file(&self, _: &str, _: &MessageId, _: &str) -> Result<(String, Vec<u8>), Error> {
            unreachable!()
        }

        fn change(&self, _: &str, ids: &[MessageId], _: Change) -> Result<(), Error> {
            if ids[0] == "1" {
                Ok(())
            } else {
                Err(Error::NoMessage)
            }
        }

        fn labels(&self, _: &str) -> Result<Vec<String>, Error> {
            unreachable!()
        }

        fn label(&self, _: &str, _: &[MessageId], _: &str, _: bool) -> Result<(), Error> {
            unreachable!()
        }

        fn deliver(&self, _: &str, _: Draft) -> Result<(), Error> {
            unreachable!()
        }

        fn sign_in(&self, _: Option<&str>, _: &AtomicBool) -> Result<Profile, Error> {
            unreachable!()
        }

        fn sign_out(&self, _: &str) -> Result<(), Error> {
            Ok(())
        }
    }

    #[test]
    fn a_message_changed_during_a_refresh_stays_so_but_not_for_ever() {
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
            let page = refresh.join().unwrap().unwrap();
            page.messages.first().map(|message| message.unread)
        };
        let change = |change| {
            service
                .change(account, &["1".into(), "3".into()], change)
                .unwrap()
        };
        let read = Change {
            unread: Some(false),
            ..Default::default()
        };
        let inbox = |inbox| Change {
            inbox: Some(inbox),
            ..Default::default()
        };
        assert_eq!(unread(&|| change(read)), Some(false));
        // Marked unread again elsewhere.
        assert_eq!(unread(&|| {}), Some(true));
        assert_eq!(unread(&|| change(inbox(false))), None);
        let archived_and_back = || {
            change(inbox(false));
            change(inbox(true));
        };
        assert_eq!(unread(&archived_and_back), Some(true));
        // A change that failed is forgotten.
        let failed = service.change(account, &["2".into()], read);
        assert_eq!(failed, Err(Error::NoMessage));
        assert!(
            service
                .changed
                .lock()
                .unwrap()
                .iter()
                .all(|c| c.ids[0] == "1")
        );
        // An account removed meanwhile gets no mail.
        let other = service.clone();
        let refresh = std::thread::spawn(move || other.refresh(account, Folder::Inbox));
        was_asked.recv().unwrap();
        service.remove(account).unwrap();
        answer.send(()).unwrap();
        assert!(refresh.join().unwrap().is_err());
    }
}
