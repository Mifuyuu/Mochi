//! Looks for new mail while Mochi is open.

use std::collections::{HashMap, HashSet};

use crate::mail::{AccountId, Error, Message, MessageId};
use crate::service::Service;

/// What was seen in the inbox of each account.
#[derive(Default)]
pub struct Watch(HashMap<AccountId, Seen>);

struct Seen {
    ids: HashSet<MessageId>,
    /// When the newest message was received. Older ones that appear were only moved to the inbox.
    newest: i64,
}

impl Watch {
    /// The messages that arrived since the last look, newest first. The first look finds none.
    pub fn look(&mut self, service: &Service, account: AccountId) -> Result<Vec<Message>, Error> {
        let ids = service.newest(account)?;
        let Some(seen) = self.0.get_mut(&account) else {
            let first = service.messages(account, &ids[..ids.len().min(1)])?;
            let newest = first.first().map_or(0, |message| message.received);
            let ids = ids.into_iter().collect();
            self.0.insert(account, Seen { ids, newest });
            return Ok(Vec::new());
        };
        let unknown = ids.iter().filter(|id| !seen.ids.contains(*id));
        let unknown: Vec<_> = unknown.cloned().collect();
        let mut messages = service.messages(account, &unknown)?;
        messages.retain(|message| message.received >= seen.newest);
        if let Some(message) = messages.first() {
            seen.newest = message.received;
        }
        // Kept when they leave the inbox, as the user can bring them back.
        seen.ids.extend(ids);
        Ok(messages)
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
    use crate::mail::{Body, Change, Draft, Folder, Page, Profile};
    use crate::service::Server;
    use crate::storage::Store;

    /// The ids and times of an inbox, newest first, and how many messages were asked for.
    #[derive(Clone, Default)]
    struct Inbox(Arc<Mutex<(Mail, usize)>>);

    type Mail = Vec<(&'static str, i64)>;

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

    impl Server for Inbox {
        fn newest(&self, _: &str) -> Result<Vec<MessageId>, Error> {
            let inbox = self.0.lock().unwrap();
            Ok(inbox.0.iter().map(|(id, _)| id.to_string()).collect())
        }

        fn messages(&self, _: &str, ids: &[MessageId]) -> Result<Vec<Message>, Error> {
            let mut inbox = self.0.lock().unwrap();
            inbox.1 += ids.len();
            let known = inbox
                .0
                .iter()
                .filter(|(id, _)| ids.contains(&id.to_string()));
            Ok(known.map(|(id, received)| message(id, *received)).collect())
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
    fn only_mail_that_arrives_is_new() {
        let inbox = Inbox::default();
        let store = Store::in_memory();
        let account = store.add_account("a@example.com").unwrap();
        let service = Service::new(inbox.clone(), store);
        let mut watch = Watch::default();
        let mut look = |now: &[(&'static str, i64)]| {
            inbox.0.lock().unwrap().0 = now.to_vec();
            let new = watch.look(&service, account).unwrap();
            new.into_iter()
                .map(|message| message.id)
                .collect::<Vec<_>>()
        };
        assert!(look(&[("b", 20), ("a", 10)]).is_empty());
        assert_eq!(
            look(&[("d", 40), ("c", 30), ("b", 20), ("a", 10)]),
            ["d", "c"]
        );
        assert!(look(&[("d", 40), ("c", 30), ("b", 20), ("a", 10)]).is_empty());
        // One was archived, and an old one was moved back.
        assert!(look(&[("d", 40), ("b", 20), ("old", 5)]).is_empty());
        assert_eq!(look(&[("e", 50), ("d", 40)]), ["e"]);
        // The newest one is archived and brought back.
        assert!(look(&[("d", 40)]).is_empty());
        assert!(look(&[("e", 50), ("d", 40)]).is_empty());
        // Messages that are known already are not asked for again.
        assert_eq!(inbox.0.lock().unwrap().1, 5);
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
