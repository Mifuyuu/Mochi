//! Mail types, as the window gets them.

use serde::ser::SerializeStruct;
use serde::{Deserialize, Serialize, Serializer};

pub type AccountId = u32;
/// Unique only within an account.
pub type MessageId = String;

#[derive(Serialize)]
pub struct Account {
    pub id: AccountId,
    pub email: String,
    /// Empty if the user did not allow Mochi to see it, or signed in before it asked.
    pub name: String,
    /// As a `data:` address, or empty.
    pub picture: String,
    /// Whether new mail may show a notification.
    pub notify: bool,
    /// Whether AI apps may see it, once they may use mail at all.
    pub ai: bool,
    /// What goes under new messages, as HTML from the editor of the window, or empty.
    pub signature: String,
}

/// What an AI app wrote for the user to send. The first two are lists of addresses.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Written {
    pub to: String,
    pub cc: String,
    pub subject: String,
    pub text: String,
    /// The message it is a reply to.
    pub answers: Option<MessageId>,
}

/// One that waits until the user opens it.
#[derive(Debug, PartialEq, Serialize)]
pub struct Waiting {
    pub id: u32,
    pub account: AccountId,
    #[serde(flatten)]
    pub written: Written,
}

/// A key for an AI app, without the key itself, which is not kept.
#[derive(Serialize)]
pub struct Key {
    pub id: u32,
    pub name: String,
    /// Its last letters, to tell it from others.
    pub hint: String,
    /// In seconds since 1970, UTC.
    pub made: i64,
    pub used: Option<i64>,
}

/// Who signed in. The name and picture are as in [`Account`].
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Profile {
    pub email: String,
    pub name: String,
    pub picture: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Folder {
    Inbox,
    Starred,
    Important,
    Sent,
    Archive,
    Spam,
    Trash,
}

impl Folder {
    /// Gmail's label, also the name in the database. Gmail has none for the archive.
    pub fn label(self) -> &'static str {
        match self {
            Folder::Inbox => "INBOX",
            Folder::Starred => "STARRED",
            Folder::Important => "IMPORTANT",
            Folder::Sent => "SENT",
            Folder::Archive => "ARCHIVE",
            Folder::Spam => "SPAM",
            Folder::Trash => "TRASH",
        }
    }
}

/// What the message list shows. The body is fetched only when the message is opened.
#[derive(Clone, Serialize)]
pub struct Message {
    pub id: MessageId,
    /// As in the message, such as `Mali <mali@example.com>`.
    pub from: String,
    /// The domain of the sender, if it is proven. See [`crate::brand::domain`]. Not saved.
    pub domain: Option<String>,
    /// Gmail could not confirm the sender. See [`crate::brand::is_doubtful`]. Not saved.
    pub doubtful: bool,
    pub to: String,
    pub subject: String,
    pub preview: String,
    /// Seconds since 1970, UTC.
    pub received: i64,
    pub unread: bool,
    pub starred: bool,
    /// Gmail marks some by itself.
    pub important: bool,
    pub inbox: bool,
    pub spam: bool,
    pub trashed: bool,
}

impl Message {
    pub fn is_in(&self, folder: Folder) -> bool {
        match folder {
            Folder::Trash => self.trashed,
            Folder::Spam => self.spam && !self.trashed,
            _ if self.trashed || self.spam => false,
            Folder::Inbox => self.inbox,
            Folder::Starred => self.starred,
            Folder::Important => self.important,
            Folder::Sent => true,
            Folder::Archive => !self.inbox,
        }
    }
}

/// What the user changed about a message. The rest stays as it is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub unread: Option<bool>,
    pub starred: Option<bool>,
    pub important: Option<bool>,
    pub inbox: Option<bool>,
    pub spam: Option<bool>,
    pub trashed: Option<bool>,
}

impl Change {
    pub fn apply(self, message: &mut Message) {
        message.unread = self.unread.unwrap_or(message.unread);
        message.starred = self.starred.unwrap_or(message.starred);
        message.important = self.important.unwrap_or(message.important);
        message.inbox = self.inbox.unwrap_or(message.inbox);
        message.spam = self.spam.unwrap_or(message.spam);
        message.trashed = self.trashed.unwrap_or(message.trashed);
    }
}

/// What happened in a mailbox since an earlier look, here or elsewhere.
#[derive(Debug, Default, PartialEq)]
pub struct History {
    /// Where the next look goes on.
    pub at: String,
    /// The messages that were added, oldest first, in any folder.
    pub added: Vec<MessageId>,
    /// What became of messages, oldest first.
    pub changes: Vec<(MessageId, Change)>,
}

/// The body of a message. It comes from anyone: the window must not trust it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Body {
    pub html: bool,
    pub text: String,
    /// The pictures that came with the message.
    pub pictures: Vec<Picture>,
    /// The files that came with it.
    pub files: Vec<File>,
    /// Where the sender wants replies, if not where the message came from.
    pub reply_to: String,
    pub cc: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct File {
    /// Its place in the message, to fetch it by.
    pub part: String,
    pub name: String,
    /// Such as `image/png`.
    pub kind: String,
    /// In bytes.
    pub size: u64,
    /// Whether it is a picture that the text shows, so that it needs no place in the list.
    pub in_text: bool,
}

/// A message to send, as the user wrote it. The first three are lists of addresses.
#[derive(Default, Deserialize)]
pub struct Draft {
    pub to: String,
    pub cc: String,
    pub bcc: String,
    pub subject: String,
    pub text: String,
    /// The same with formatting, or empty if it has none.
    pub html: String,
    /// The message it is a reply to.
    pub answers: Option<MessageId>,
    #[serde(default)]
    pub files: Vec<Attached>,
}

/// A file to send.
#[derive(Deserialize)]
pub struct Attached {
    pub name: String,
    /// Such as `image/png`, or empty if it is not known.
    pub kind: String,
    /// In base64.
    pub data: String,
    /// Where to take the data from instead, for a file of a message that is forwarded.
    #[serde(default)]
    pub original: Option<Original>,
}

/// A file in a message of the same account.
#[derive(Deserialize)]
pub struct Original {
    pub message: MessageId,
    pub part: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Picture {
    /// What the HTML calls it, after “cid:”. May be empty.
    pub cid: String,
    pub name: String,
    /// The attachment id to fetch it by.
    pub part: Option<String>,
    /// A “data:” address, for a small one that came at once.
    pub data: Option<String>,
}

/// Some of the messages of a folder, newest first.
#[derive(Serialize)]
pub struct Page {
    pub messages: Vec<Message>,
    /// Asks the server for the page after this one, if there is one.
    pub next: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Error {
    /// The account has to sign in again.
    SignedOut,
    NoMessage,
    Failed(String),
}

impl From<String> for Error {
    fn from(error: String) -> Error {
        Error::Failed(error)
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Error::SignedOut => "Google has signed this account out of Mochi.",
            Error::NoMessage => "This message no longer exists.",
            Error::Failed(error) => error,
        })
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut error = serializer.serialize_struct("Error", 2)?;
        error.serialize_field("signedOut", &(*self == Error::SignedOut))?;
        error.serialize_field("message", &self.to_string())?;
        error.end()
    }
}
