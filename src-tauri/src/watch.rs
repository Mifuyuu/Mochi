//! Looks for what changed in the mail while Mochi is open.

use std::collections::HashMap;

use serde::Serialize;

use crate::mail::{AccountId, Change, Error, Message, MessageId};
use crate::service::Service;

/// Nobody reads the notices of more, and the details of each cost a part of what Gmail allows.
const MOST: usize = 50;

/// How far the history of each account was read.
#[derive(Default)]
pub struct Watch(HashMap<AccountId, String>);

/// What is new since the last look.
#[derive(Default, Serialize)]
pub struct News {
    /// What arrived in the inbox, newest first.
    pub messages: Vec<Message>,
    /// What became of messages, here or elsewhere, oldest first.
    pub changes: Vec<(MessageId, Change)>,
    /// Whether messages were added to other folders, such as Sent.
    pub elsewhere: bool,
    /// The last look was too long ago to know, so the lists have to be loaded again.
    pub lost: bool,
}

impl Watch {
    /// The first look only finds where to begin.
    pub fn look(&mut self, service: &Service, account: AccountId) -> Result<News, Error> {
        let since = self.0.get(&account);
        let (history, lost) = match service.history(account, since.map(String::as_str)) {
            Err(Error::NoMessage) if since.is_some() => (service.history(account, None)?, true),
            history => (history?, false),
        };
        let newest = &history.added[history.added.len().saturating_sub(MOST)..];
        let mut messages = Vec::new();
        if !newest.is_empty() {
            messages = service.messages(account, newest)?;
            // The others are drafts, or were sent or sorted by a filter.
            messages.retain(|message| message.inbox);
        }
        let elsewhere = messages.len() < newest.len();
        // Not before, so that the next look finds what could not be loaded.
        self.0.insert(account, history.at);
        Ok(News {
            messages,
            changes: history.changes,
            elsewhere,
            lost,
        })
    }
}

/// The lines of the notifications for new messages, each with the message it is about, if one.
/// Nobody wants ten of them at once.
pub fn notices(messages: Vec<Message>) -> Vec<(String, String, Option<Message>)> {
    if messages.len() > 3 {
        let title = format!("{} new messages", messages.len());
        return vec![(title, String::new(), None)];
    }
    let notice = |message: Message| {
        (
            sender(&message.from),
            message.subject.clone(),
            Some(message),
        )
    };
    messages.into_iter().map(notice).collect()
}

/// The name in an address such as `Mali <mali@example.com>`, or the address without one.
fn sender(from: &str) -> String {
    let (name, address) = from.split_once('<').unwrap_or((from, ""));
    match name.trim().trim_matches('"').trim() {
        "" => address.trim_end_matches('>').into(),
        name => name.into(),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::mail::{Body, Draft, Folder, History, Page, Profile};
    use crate::service::Server;
    use crate::storage::Store;

    /// What it answers next, and since when it was asked.
    #[derive(Clone, Default)]
    struct Mailbox(Arc<Mutex<Asked>>);

    type Asked = (Vec<Answer>, Vec<Option<String>>);

    type Answer = Result<History, Error>;

    fn message(id: &str, received: i64) -> Message {
        Message {
            id: id.into(),
            from: format!("{id} <{id}@example.com>"),
            domain: None,
            doubtful: false,
            to: String::new(),
            subject: "Hi".into(),
            preview: String::new(),
            received,
            unread: true,
            starred: false,
            important: false,
            spam: false,
            inbox: true,
            trashed: false,
        }
    }

    impl Server for Mailbox {
        fn history(&self, _: &str, since: Option<&str>) -> Result<History, Error> {
            let mut mailbox = self.0.lock().unwrap();
            mailbox.1.push(since.map(String::from));
            mailbox.0.remove(0)
        }

        fn messages(&self, _: &str, ids: &[MessageId]) -> Result<Vec<Message>, Error> {
            if ids.iter().any(|id| id == "offline") {
                return Err(Error::Failed("offline".into()));
            }
            let inbox = |id: &MessageId| Message {
                inbox: !id.starts_with("sent"),
                ..message(id, 1)
            };
            Ok(ids.iter().map(inbox).collect())
        }

        fn search(&self, _: &str, _: &str, _: Option<&str>) -> Result<Page, Error> {
            unreachable!()
        }

        fn page(&self, _: &str, _: Folder, _: Option<&str>) -> Result<Page, Error> {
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

        fn change(&self, _: &str, _: &[MessageId], _: Change) -> Result<(), Error> {
            unreachable!()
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
            unreachable!()
        }
    }

    #[test]
    fn a_look_finds_what_happened_since_the_last_one() {
        let mailbox = Mailbox::default();
        let store = Store::in_memory();
        let account = store.add_account("a@example.com").unwrap();
        let service = Service::new(mailbox.clone(), store);
        let mut watch = Watch::default();
        let read = Change {
            unread: Some(false),
            ..Default::default()
        };
        let history = |at: &str, added: &[&str]| {
            Ok(History {
                at: at.into(),
                added: added.iter().map(|id| id.to_string()).collect(),
                changes: vec![("old".into(), read)],
            })
        };
        let mut look = |answers: Vec<Answer>| {
            mailbox.0.lock().unwrap().0 = answers;
            let news = watch.look(&service, account).ok()?;
            assert_eq!(news.changes, [("old".into(), read)]);
            let ids = news.messages.into_iter().map(|message| message.id);
            Some((ids.collect::<Vec<_>>(), news.elsewhere, news.lost))
        };
        assert_eq!(look(vec![history("1", &[])]), Some((vec![], false, false)));
        // One that was sent is no new mail.
        let arrived = look(vec![history("2", &["a", "sent"])]);
        assert_eq!(arrived, Some((vec!["a".into()], true, false)));
        // What could not be loaded is asked for again.
        assert_eq!(look(vec![history("3", &["offline"])]), None);
        assert_eq!(
            look(vec![history("4", &["b"])]),
            Some((vec!["b".into()], false, false))
        );
        // Such as after two weeks asleep.
        let late = vec![Err(Error::NoMessage), history("9", &[])];
        assert_eq!(look(late), Some((vec![], false, true)));
        let many: Vec<_> = (0..MOST + 1).map(|id| id.to_string()).collect();
        let many: Vec<_> = many.iter().map(String::as_str).collect();
        assert_eq!(look(vec![history("10", &many)]).unwrap().0.len(), MOST);
        let since = mailbox.0.lock().unwrap().1.clone();
        let since: Vec<_> = since.iter().map(|since| since.as_deref()).collect();
        assert_eq!(
            since,
            [
                None,
                Some("1"),
                Some("2"),
                Some("2"),
                Some("4"),
                None,
                Some("9")
            ]
        );
    }

    #[test]
    fn many_messages_share_one_notification() {
        let some = |count| notices((0..count).map(|_| message("mali", 1)).collect());
        assert_eq!(some(3).len(), 3);
        assert_eq!((&*some(1)[0].0, &*some(1)[0].1), ("mali", "Hi"));
        let many = some(4);
        assert_eq!(
            (many.len(), &*many[0].0, many[0].2.is_none()),
            (1, "4 new messages", true)
        );
        assert_eq!(sender(r#""Suwan, Mali" <m@x>"#), "Suwan, Mali");
        assert_eq!(
            (sender("<m@x>"), sender("m@x")),
            ("m@x".into(), "m@x".into())
        );
    }
}
