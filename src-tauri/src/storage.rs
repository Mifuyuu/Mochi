//! Accounts, message details and settings in SQLite. Message bodies are never stored. What messages
//! say and who wrote them is encrypted, and so are the message being written and who the accounts are of.

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use base64::prelude::{BASE64_STANDARD, Engine};
use rusqlite::{Connection, OptionalExtension, Result, Row, TransactionBehavior, params};
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::mail::{
    Account, AccountId, Change, Folder, Key, Message, MessageId, Profile, Waiting, Written,
};
use crate::vault::Vault;

/// Each entry brings the database one version up. Add to the end; never change one that shipped.
const MIGRATIONS: &[&str] = &[
    "
    CREATE TABLE account (
        -- Never used again after the account is removed: a late answer may still name it.
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE
    ) STRICT;
    -- Ids are unique only within an account.
    CREATE TABLE message (
        account INTEGER NOT NULL REFERENCES account ON DELETE CASCADE,
        id TEXT NOT NULL,
        sender TEXT NOT NULL,
        recipients TEXT NOT NULL,
        subject TEXT NOT NULL,
        preview TEXT NOT NULL,
        received INTEGER NOT NULL,
        unread INTEGER NOT NULL,
        PRIMARY KEY (account, id)
    ) STRICT;
    CREATE TABLE message_folder (
        account INTEGER NOT NULL,
        folder TEXT NOT NULL,
        message TEXT NOT NULL,
        PRIMARY KEY (account, folder, message),
        FOREIGN KEY (account, message) REFERENCES message ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX message_folder_message ON message_folder (account, message);
    CREATE TABLE setting (
        name TEXT PRIMARY KEY,
        value TEXT NOT NULL
    ) STRICT;
",
    "
    ALTER TABLE account ADD COLUMN notify INTEGER NOT NULL DEFAULT 1;
",
    "
    ALTER TABLE message ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE message ADD COLUMN inbox INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE message ADD COLUMN trashed INTEGER NOT NULL DEFAULT 0;
    UPDATE message SET
        starred = EXISTS (SELECT 1 FROM message_folder f
            WHERE f.account = message.account AND f.message = message.id AND f.folder = 'STARRED'),
        inbox = EXISTS (SELECT 1 FROM message_folder f
            WHERE f.account = message.account AND f.message = message.id AND f.folder = 'INBOX');
",
    "
    ALTER TABLE account ADD COLUMN name TEXT NOT NULL DEFAULT '';
    ALTER TABLE account ADD COLUMN picture TEXT NOT NULL DEFAULT '';
",
    // The messages come again from Gmail, encrypted.
    "
    DELETE FROM message;
    ALTER TABLE message DROP COLUMN sender;
    ALTER TABLE message DROP COLUMN recipients;
    ALTER TABLE message DROP COLUMN subject;
    ALTER TABLE message DROP COLUMN preview;
    ALTER TABLE message ADD COLUMN sealed BLOB NOT NULL DEFAULT x'';
",
    // Until a folder is refreshed, none of its messages is important.
    "
    ALTER TABLE message ADD COLUMN important INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE message ADD COLUMN spam INTEGER NOT NULL DEFAULT 0;
",
    // Then `seal_accounts` encrypts what it holds, together with the name and picture.
    "
    ALTER TABLE account RENAME COLUMN email TO sealed;
",
    "
    ALTER TABLE account DROP COLUMN name;
    ALTER TABLE account DROP COLUMN picture;
",
    // Then `keep_key` moves the only key there was.
    "
    CREATE TABLE ai_key (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        hash BLOB NOT NULL UNIQUE,
        hint TEXT NOT NULL,
        made INTEGER NOT NULL DEFAULT (unixepoch()),
        used INTEGER
    ) STRICT;
",
    "
    ALTER TABLE account ADD COLUMN ai INTEGER NOT NULL DEFAULT 1;
    CREATE TABLE ai_draft (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account INTEGER NOT NULL REFERENCES account ON DELETE CASCADE,
        sealed BLOB NOT NULL
    ) STRICT;
",
];

/// The version after which `seal_accounts` runs.
const SEALS_ACCOUNTS: usize = 7;
/// The version after which `keep_key` runs.
const KEEPS_KEY: usize = 9;

/// The name of the setting that holds the message being written.
const DRAFT: &str = "draft";

/// The name of the setting that holds the signature of an account.
fn signature(account: AccountId) -> String {
    format!("signature {account}")
}

pub struct Store {
    db: Mutex<Connection>,
    vault: Vault,
}

impl Store {
    pub fn open(path: &Path, vault: Vault) -> Result<Store, String> {
        Connection::open(path)
            .map_err(|e| e.to_string())
            .and_then(|db| Store::new(db, vault))
    }

    #[cfg(test)]
    pub fn in_memory() -> Store {
        Store::new(Connection::open_in_memory().unwrap(), Vault::new([7; 32])).unwrap()
    }

    fn new(mut db: Connection, vault: Vault) -> Result<Store, String> {
        migrate(&mut db, &vault)?;
        let db = Mutex::new(db);
        Ok(Store { db, vault })
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap()
    }

    pub fn accounts(&self) -> Result<Vec<Account>> {
        self.accounts_in(&self.db())
    }

    /// Without those saved with a key that is gone. The user signs in to them again.
    fn accounts_in(&self, db: &Connection) -> Result<Vec<Account>> {
        let mut query = db.prepare("SELECT id, sealed, notify, ai FROM account ORDER BY id")?;
        let accounts = query.query_map([], |row| {
            let sealed: String = row.get(1)?;
            let content = BASE64_STANDARD.decode(sealed).ok();
            let content = content.and_then(|sealed| self.vault.unseal(&sealed));
            let Some((email, name, picture)) =
                content.and_then(|content| serde_json::from_slice(&content).ok())
            else {
                return Ok(None);
            };
            let id = row.get(0)?;
            Ok(Some(Account {
                id,
                signature: self.sealed(db, &signature(id))?.unwrap_or_default(),
                email,
                notify: row.get(2)?,
                ai: row.get(3)?,
                name,
                picture,
            }))
        })?;
        accounts.filter_map(Result::transpose).collect()
    }

    /// Returns the id of the account, which may be there already.
    pub fn add_account(&self, email: &str) -> Result<AccountId> {
        let db = self.db();
        let mut accounts = self.accounts_in(&db)?.into_iter();
        if let Some(account) = accounts.find(|account| account.email == email) {
            return Ok(account.id);
        }
        let profile = Profile {
            email: email.into(),
            ..Default::default()
        };
        let query = "INSERT INTO account (sealed) VALUES (?1) RETURNING id";
        db.query_row(query, [seal(&self.vault, &profile)], |row| row.get(0))
    }

    pub fn email(&self, account: AccountId) -> Result<Option<String>> {
        let mut accounts = self.accounts()?.into_iter();
        Ok(accounts.find(|a| a.id == account).map(|a| a.email))
    }

    pub fn set_profile(&self, account: AccountId, profile: &Profile) -> Result<()> {
        self.db().execute(
            "UPDATE account SET sealed = ?2 WHERE id = ?1",
            params![account, seal(&self.vault, profile)],
        )?;
        Ok(())
    }

    pub fn set_notify(&self, account: AccountId, notify: bool) -> Result<()> {
        self.db().execute(
            "UPDATE account SET notify = ?2 WHERE id = ?1",
            params![account, notify],
        )?;
        Ok(())
    }

    pub fn set_ai(&self, account: AccountId, ai: bool) -> Result<()> {
        self.db().execute(
            "UPDATE account SET ai = ?2 WHERE id = ?1",
            params![account, ai],
        )?;
        Ok(())
    }

    /// What AI apps wrote, oldest first, without what was saved with a key that is gone.
    pub fn ai_drafts(&self) -> Result<Vec<Waiting>> {
        let db = self.db();
        let mut query = db.prepare("SELECT id, account, sealed FROM ai_draft ORDER BY id")?;
        let drafts = query.query_map([], |row| {
            let sealed: Vec<u8> = row.get(2)?;
            let content = self.vault.unseal(&sealed);
            let Some(written) = content.and_then(|one| serde_json::from_slice(&one).ok()) else {
                return Ok(None);
            };
            Ok(Some(Waiting {
                id: row.get(0)?,
                account: row.get(1)?,
                written,
            }))
        })?;
        drafts.filter_map(Result::transpose).collect()
    }

    pub fn add_ai_draft(&self, account: AccountId, written: &Written) -> Result<()> {
        let sealed = self.vault.seal(json!(written).to_string().as_bytes());
        let query = "INSERT INTO ai_draft (account, sealed) VALUES (?1, ?2)";
        self.db().execute(query, params![account, sealed])?;
        Ok(())
    }

    pub fn remove_ai_draft(&self, id: u32) -> Result<()> {
        self.db()
            .execute("DELETE FROM ai_draft WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Removes the account with all of its mail.
    pub fn remove_account(&self, account: AccountId) -> Result<()> {
        let db = self.db();
        db.execute("DELETE FROM account WHERE id = ?1", [account])?;
        db.execute("DELETE FROM setting WHERE name = ?1", [signature(account)])?;
        // What was deleted would otherwise stay in the file. The account is gone even if this fails.
        if let Err(problem) = db.execute_batch("VACUUM") {
            eprintln!("could not clear what was deleted: {problem}");
        }
        Ok(())
    }

    /// The saved messages of a folder, newest first.
    pub fn messages(&self, account: AccountId, folder: Folder) -> Result<Vec<Message>> {
        let db = self.db();
        let mut query = db.prepare(
            "SELECT m.id, m.sealed, m.received, m.unread, m.starred, m.inbox, m.trashed,
                 m.important, m.spam
             FROM message_folder f JOIN message m ON m.account = f.account AND m.id = f.message
             WHERE f.account = ?1 AND f.folder = ?2
             ORDER BY m.received DESC, m.id DESC",
        )?;
        let messages =
            query.query_map(params![account, folder.label()], |row| self.message(row))?;
        // Those moved elsewhere since the folder was saved are still linked to it.
        let here = |message: &Result<Message>| message.as_ref().map_or(true, |m| m.is_in(folder));
        messages
            .filter_map(Result::transpose)
            .filter(here)
            .collect()
    }

    /// None if it was saved with a key that is gone. It then comes again from Gmail.
    fn message(&self, row: &Row<'_>) -> Result<Option<Message>> {
        let sealed: Vec<u8> = row.get(1)?;
        let content = self.vault.unseal(&sealed);
        let Some((from, to, subject, preview)) =
            content.and_then(|content| serde_json::from_slice(&content).ok())
        else {
            return Ok(None);
        };
        Ok(Some(Message {
            id: row.get(0)?,
            from,
            domain: None,
            doubtful: false,
            to,
            subject,
            preview,
            received: row.get(2)?,
            unread: row.get(3)?,
            starred: row.get(4)?,
            inbox: row.get(5)?,
            trashed: row.get(6)?,
            important: row.get(7)?,
            spam: row.get(8)?,
        }))
    }

    /// Makes `messages` the whole content of a folder. All of it is saved, or none.
    pub fn save_messages(
        &self,
        account: AccountId,
        folder: Folder,
        messages: &[Message],
    ) -> Result<()> {
        let mut db = self.db();
        let save = db.transaction()?;
        save.execute(
            "DELETE FROM message_folder WHERE account = ?1 AND folder = ?2",
            params![account, folder.label()],
        )?;
        {
            let mut upsert = save.prepare(
                "INSERT INTO message (account, id, sealed, received, unread, starred, inbox, trashed,
                     important, spam)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT (account, id) DO UPDATE SET
                     sealed = excluded.sealed, received = excluded.received,
                     unread = excluded.unread, starred = excluded.starred,
                     inbox = excluded.inbox, trashed = excluded.trashed,
                     important = excluded.important, spam = excluded.spam",
            )?;
            let mut link = save.prepare(
                "INSERT OR IGNORE INTO message_folder (account, folder, message)
                 VALUES (?1, ?2, ?3)",
            )?;
            for m in messages {
                let content = json!([m.from, m.to, m.subject, m.preview]).to_string();
                let sealed = self.vault.seal(content.as_bytes());
                upsert.execute(params![
                    account,
                    m.id,
                    sealed,
                    m.received,
                    m.unread,
                    m.starred,
                    m.inbox,
                    m.trashed,
                    m.important,
                    m.spam
                ])?;
                link.execute(params![account, folder.label(), m.id])?;
            }
        }
        // Messages that are in no folder any more.
        save.execute(
            "DELETE FROM message WHERE account = ?1 AND NOT EXISTS (
                 SELECT 1 FROM message_folder f
                 WHERE f.account = message.account AND f.message = message.id)",
            [account],
        )?;
        save.commit()
    }

    pub fn change(&self, account: AccountId, ids: &[MessageId], change: Change) -> Result<()> {
        let mut db = self.db();
        let changes = db.transaction()?;
        for id in ids {
            changes.execute(
                "UPDATE message SET unread = coalesce(?3, unread), starred = coalesce(?4, starred),
                     inbox = coalesce(?5, inbox), trashed = coalesce(?6, trashed),
                     important = coalesce(?7, important), spam = coalesce(?8, spam)
                 WHERE account = ?1 AND id = ?2",
                params![
                    account,
                    id,
                    change.unread,
                    change.starred,
                    change.inbox,
                    change.trashed,
                    change.important,
                    change.spam
                ],
            )?;
        }
        changes.commit()
    }

    /// The message being written, as the window left it.
    pub fn draft(&self) -> Result<Option<String>> {
        self.sealed(&self.db(), DRAFT)
    }

    pub fn save_draft(&self, draft: Option<&str>) -> Result<()> {
        self.save_sealed(DRAFT, draft)
    }

    pub fn set_signature(&self, account: AccountId, text: &str) -> Result<()> {
        self.save_sealed(
            &signature(account),
            Some(text).filter(|text| !text.is_empty()),
        )
    }

    /// The keys for AI apps, oldest first.
    pub fn keys(&self) -> Result<Vec<Key>> {
        let db = self.db();
        let mut query = db.prepare("SELECT id, name, hint, made, used FROM ai_key ORDER BY id")?;
        let keys = query.query_map([], |row| {
            Ok(Key {
                id: row.get(0)?,
                name: row.get(1)?,
                hint: row.get(2)?,
                made: row.get(3)?,
                used: row.get(4)?,
            })
        })?;
        keys.collect()
    }

    pub fn add_key(&self, name: &str, key: &str) -> Result<()> {
        add_key(&self.db(), name, key)
    }

    pub fn remove_key(&self, id: u32) -> Result<()> {
        self.db()
            .execute("DELETE FROM ai_key WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Whether there is such a key, which was then used now.
    pub fn use_key(&self, key: &str) -> Result<bool> {
        let query = "UPDATE ai_key SET used = unixepoch() WHERE hash = ?1";
        Ok(self.db().execute(query, [hash(key)])? > 0)
    }

    /// A setting that is encrypted. None if it was saved with a key that is gone.
    fn sealed(&self, db: &Connection, name: &str) -> Result<Option<String>> {
        unsealed(db, &self.vault, name)
    }

    fn save_sealed(&self, name: &str, content: Option<&str>) -> Result<()> {
        if let Some(content) = content {
            let sealed = self.vault.seal(content.as_bytes());
            return self.save_setting(name, &BASE64_STANDARD.encode(sealed));
        }
        let query = "DELETE FROM setting WHERE name = ?1";
        self.db().execute(query, [name])?;
        Ok(())
    }

    pub fn setting(&self, name: &str) -> Result<Option<String>> {
        setting(&self.db(), name)
    }

    pub fn save_setting(&self, name: &str, value: &str) -> Result<()> {
        self.db().execute(
            "INSERT INTO setting (name, value) VALUES (?1, ?2)
             ON CONFLICT (name) DO UPDATE SET value = excluded.value",
            [name, value],
        )?;
        Ok(())
    }
}

fn setting(db: &Connection, name: &str) -> Result<Option<String>> {
    let query = "SELECT value FROM setting WHERE name = ?1";
    db.query_row(query, [name], |row| row.get(0)).optional()
}

/// Who an account is of. Text, as the column is from before it was encrypted.
fn seal(vault: &Vault, profile: &Profile) -> String {
    let content = json!([profile.email, profile.name, profile.picture]).to_string();
    BASE64_STANDARD.encode(vault.seal(content.as_bytes()))
}

fn unsealed(db: &Connection, vault: &Vault, name: &str) -> Result<Option<String>> {
    let content = setting(db, name)?.and_then(|sealed| {
        let sealed = BASE64_STANDARD.decode(sealed).ok()?;
        String::from_utf8(vault.unseal(&sealed)?).ok()
    });
    Ok(content)
}

/// Enough for a key, which is random and long, unlike a password.
fn hash(key: &str) -> Vec<u8> {
    Sha256::digest(key).to_vec()
}

fn add_key(db: &Connection, name: &str, key: &str) -> Result<()> {
    let hint = &key[key.len().saturating_sub(4)..];
    let query = "INSERT INTO ai_key (name, hash, hint) VALUES (?1, ?2, ?3)";
    db.execute(query, params![name, hash(key), hint])?;
    Ok(())
}

/// Version 0.2.6 had one key, which the apps that have it keep using.
fn keep_key(db: &Connection, vault: &Vault) -> Result<()> {
    if let Some(key) = unsealed(db, vault, "ai key")? {
        add_key(db, "First key", &key)?;
    }
    db.execute("DELETE FROM setting WHERE name = 'ai key'", [])?;
    Ok(())
}

fn seal_accounts(db: &Connection, vault: &Vault) -> Result<()> {
    let mut query = db.prepare("SELECT id, sealed, name, picture FROM account")?;
    let accounts = query.query_map([], |row| {
        let profile = Profile {
            email: row.get(1)?,
            name: row.get(2)?,
            picture: row.get(3)?,
        };
        Ok((row.get(0)?, profile))
    })?;
    for (id, profile) in accounts.collect::<Result<Vec<(AccountId, _)>>>()? {
        db.execute(
            "UPDATE account SET sealed = ?2 WHERE id = ?1",
            params![id, seal(vault, &profile)],
        )?;
    }
    Ok(())
}

fn migrate(db: &mut Connection, vault: &Vault) -> Result<(), String> {
    let version = run_migrations(db, vault).map_err(|e| e.to_string())?;
    if version > MIGRATIONS.len() {
        return Err("it was saved by a newer version of Mochi".into());
    }
    Ok(())
}

/// Returns the version the database had.
fn run_migrations(db: &mut Connection, vault: &Vault) -> Result<usize> {
    db.pragma_update(None, "foreign_keys", true)?;
    // Taken before reading the version, so that two running copies do not both migrate.
    let upgrade = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: u32 = upgrade.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let version = version as usize;
    for (before, migration) in MIGRATIONS.iter().enumerate().skip(version) {
        upgrade.execute_batch(migration)?;
        if before + 1 == SEALS_ACCOUNTS {
            seal_accounts(&upgrade, vault)?;
        }
        if before + 1 == KEEPS_KEY {
            keep_key(&upgrade, vault)?;
        }
    }
    if version < MIGRATIONS.len() {
        upgrade.pragma_update(None, "user_version", MIGRATIONS.len() as u32)?;
    }
    upgrade.commit()?;
    if version < MIGRATIONS.len() {
        // What a migration deleted would otherwise stay in the file.
        db.execute_batch("VACUUM")?;
    }
    Ok(version)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        let store = Store::in_memory();
        for (id, email) in [(1, "a@example.com"), (2, "b@example.com")] {
            assert_eq!(store.add_account(email), Ok(id));
        }
        store
    }

    const READ: Change = Change {
        unread: Some(false),
        starred: None,
        important: None,
        inbox: None,
        spam: None,
        trashed: None,
    };

    fn mail(id: &str, received: i64) -> Message {
        Message {
            id: id.into(),
            from: "From".into(),
            domain: None,
            doubtful: false,
            to: "To".into(),
            subject: format!("Subject {id}"),
            preview: String::new(),
            received,
            unread: true,
            starred: true,
            important: false,
            inbox: true,
            spam: false,
            trashed: false,
        }
    }

    fn ids(store: &Store, account: AccountId, folder: Folder) -> Vec<String> {
        let messages = store.messages(account, folder).unwrap();
        messages.into_iter().map(|m| m.id).collect()
    }

    #[test]
    fn accounts_with_the_same_message_id_stay_apart() {
        let store = store();
        store
            .save_messages(1, Folder::Inbox, &[mail("x", 1)])
            .unwrap();
        let theirs = Message {
            subject: "Theirs".into(),
            ..mail("x", 1)
        };
        store.save_messages(2, Folder::Inbox, &[theirs]).unwrap();
        store.change(1, &["x".into()], READ).unwrap();

        let (ours, theirs) = (
            store.messages(1, Folder::Inbox).unwrap(),
            store.messages(2, Folder::Inbox).unwrap(),
        );
        assert_eq!(
            (ours[0].subject.as_str(), ours[0].unread),
            ("Subject x", false)
        );
        assert_eq!(
            (theirs[0].subject.as_str(), theirs[0].unread),
            ("Theirs", true)
        );

        store.save_messages(1, Folder::Inbox, &[]).unwrap();
        assert_eq!(ids(&store, 2, Folder::Inbox), ["x"]);
    }

    #[test]
    fn removing_an_account_removes_only_its_mail() {
        let store = store();
        for account in [1, 2] {
            store
                .save_messages(account, Folder::Inbox, &[mail("x", 1)])
                .unwrap();
        }
        store.remove_account(1).unwrap();
        assert_eq!(store.email(1), Ok(None));
        assert!(ids(&store, 1, Folder::Inbox).is_empty());
        assert_eq!(ids(&store, 2, Folder::Inbox), ["x"]);

        // An account added again is there once, and never gets the id of a removed one.
        assert_eq!(store.add_account("b@example.com"), Ok(2));
        store.remove_account(2).unwrap();
        assert!(store.add_account("a@example.com").unwrap() > 2);
    }

    #[test]
    fn saving_a_folder_replaces_it() {
        let store = store();
        let all = [mail("old", 1), mail("new", 3), mail("mid", 2)];
        store.save_messages(1, Folder::Inbox, &all).unwrap();
        store
            .save_messages(1, Folder::Starred, &[mail("old", 1)])
            .unwrap();
        assert_eq!(ids(&store, 1, Folder::Inbox), ["new", "mid", "old"]);

        // The server decides what is read, as it may be marked unread elsewhere.
        store.change(1, &["new".into()], READ).unwrap();
        store
            .save_messages(1, Folder::Inbox, &[mail("new", 3)])
            .unwrap();
        let inbox = store.messages(1, Folder::Inbox).unwrap();
        assert_eq!(inbox.len(), 1);
        assert!(inbox[0].unread);
        // Still in the other folder.
        assert_eq!(ids(&store, 1, Folder::Starred), ["old"]);
        // In no folder: gone.
        let query = "SELECT count(*) FROM message";
        let left: u32 = store.db().query_row(query, [], |row| row.get(0)).unwrap();
        assert_eq!(left, 2);
    }

    #[test]
    fn a_message_leaves_its_folders_and_can_come_back() {
        let store = store();
        const FOLDERS: [Folder; 5] = [
            Folder::Inbox,
            Folder::Starred,
            Folder::Archive,
            Folder::Spam,
            Folder::Trash,
        ];
        for folder in FOLDERS {
            store.save_messages(1, folder, &[mail("x", 1)]).unwrap();
        }
        let after = |change| {
            store.change(1, &["x".into()], change).unwrap();
            FOLDERS.map(|folder| ids(&store, 1, folder).len())
        };
        let inbox = |inbox| Change {
            inbox: Some(inbox),
            ..Default::default()
        };
        let trashed = |trashed| Change {
            trashed: Some(trashed),
            ..Default::default()
        };
        let spam = |spam| Change {
            spam: Some(spam),
            ..Default::default()
        };
        assert_eq!(after(inbox(false)), [0, 1, 1, 0, 0]);
        assert_eq!(after(spam(true)), [0, 0, 0, 1, 0]);
        assert_eq!(after(trashed(true)), [0, 0, 0, 0, 1]);
        assert_eq!(after(spam(false)), [0, 0, 0, 0, 1]);
        assert_eq!(after(trashed(false)), [0, 1, 1, 0, 0]);
        assert_eq!(after(inbox(true)), [1, 1, 0, 0, 0]);
        assert!(ids(&store, 1, Folder::Important).is_empty());
        assert!(store.messages(1, Folder::Inbox).unwrap()[0].unread);
    }

    #[test]
    fn a_failed_save_changes_nothing() {
        let store = store();
        store
            .save_messages(1, Folder::Inbox, &[mail("x", 1)])
            .unwrap();
        // There is no account 9.
        assert!(
            store
                .save_messages(9, Folder::Inbox, &[mail("y", 1)])
                .is_err()
        );
        assert_eq!(ids(&store, 1, Folder::Inbox), ["x"]);
        assert!(ids(&store, 9, Folder::Inbox).is_empty());
    }

    #[test]
    fn an_older_database_keeps_its_accounts_and_notifies() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(MIGRATIONS[0]).unwrap();
        db.execute_batch(
            "INSERT INTO account (email) VALUES ('a@x'), ('b@x');
             INSERT INTO message VALUES (1, 'm', '', '', '', '', 1, 0);
             INSERT INTO message_folder VALUES (1, 'INBOX', 'm');
             PRAGMA user_version = 1",
        )
        .unwrap();
        // As far as version 6, the last one with names that are not encrypted.
        for migration in &MIGRATIONS[1..6] {
            db.execute_batch(migration).unwrap();
        }
        db.execute_batch(
            "UPDATE account SET name = 'A', picture = 'data:a' WHERE id = 1;
             PRAGMA user_version = 6",
        )
        .unwrap();
        let store = Store::new(db, Vault::new([7; 32])).unwrap();
        assert_eq!(store.email(2).unwrap().as_deref(), Some("b@x"));
        store.set_notify(2, false).unwrap();
        // Signing in again changes nothing.
        store.add_account("b@x").unwrap();
        let accounts = store.accounts().unwrap();
        let notify: Vec<_> = accounts.iter().map(|a| (a.id, a.notify)).collect();
        assert_eq!(notify, [(1, true), (2, false)]);
        assert_eq!((&*accounts[0].name, &*accounts[0].picture), ("A", "data:a"));
        assert_eq!((&*accounts[1].name, &*accounts[1].picture), ("", ""));
        let profile = Profile {
            email: "b@x".into(),
            name: "มะลิ".into(),
            picture: "data:x".into(),
        };
        store.set_profile(2, &profile).unwrap();
        let accounts = store.accounts().unwrap();
        assert_eq!((accounts.len(), &*accounts[0].name), (2, "A"));
        assert_eq!(
            (&*accounts[1].name, &*accounts[1].picture),
            ("มะลิ", "data:x")
        );
        // Messages were not encrypted then, so they are fetched again.
        assert!(store.messages(1, Folder::Inbox).unwrap().is_empty());
    }

    #[test]
    fn data_survives_reopening_and_a_newer_database_is_refused() {
        let path = std::env::temp_dir().join(format!("mochi-test-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let open = |key| Store::open(&path, Vault::new([key; 32]));
        let store = open(1).unwrap();
        store.save_setting("theme", "dark").unwrap();
        store.add_account("a@x").unwrap();
        let secret = Message {
            from: "Secret sender".into(),
            to: "Secret recipient".into(),
            subject: "Secret subject".into(),
            preview: "Secret preview".into(),
            ..mail("x", 1)
        };
        store.save_messages(1, Folder::Inbox, &[secret]).unwrap();
        store.save_draft(Some("Secret draft")).unwrap();
        store.set_signature(1, "Secret signature").unwrap();
        store.add_key("Claude", "Secret key").unwrap();
        drop(store);
        let file = std::fs::read(&path).unwrap();
        assert!(!file.windows(6).any(|part| part == b"Secret"));
        assert!(!file.windows(3).any(|part| part == b"a@x"));

        // Without the key, what comes again from Gmail, the draft and who the accounts are of are
        // gone, but not the settings.
        let store = open(2).unwrap();
        assert!(store.messages(1, Folder::Inbox).unwrap().is_empty());
        // Nothing of an account that was removed stays in the file.
        let account = store.add_account("gone@example.com").unwrap();
        store.set_signature(account, "gone").unwrap();
        store.remove_account(account).unwrap();
        assert_eq!(store.setting(&signature(account)).unwrap(), None);
        let file = std::fs::read(&path).unwrap();
        assert!(!file.windows(5).any(|part| part == b"gone@"));
        assert_eq!(store.draft().unwrap(), None);
        assert!(store.accounts().unwrap().is_empty());
        assert_eq!(store.setting("theme").unwrap().as_deref(), Some("dark"));
        drop(store);

        let store = open(1).unwrap();
        let account = &store.accounts().unwrap()[0];
        assert_eq!(
            (&*account.email, &*account.signature),
            ("a@x", "Secret signature")
        );
        store.set_signature(1, "").unwrap();
        assert_eq!(store.accounts().unwrap()[0].signature, "");
        let saved = &store.messages(1, Folder::Inbox).unwrap()[0];
        assert_eq!(
            [&saved.from, &saved.to, &saved.subject, &saved.preview],
            [
                "Secret sender",
                "Secret recipient",
                "Secret subject",
                "Secret preview"
            ]
        );
        assert_eq!(store.draft().unwrap().as_deref(), Some("Secret draft"));
        store.save_draft(None).unwrap();
        assert_eq!(store.draft().unwrap(), None);
        assert_eq!(store.setting("theme").unwrap().as_deref(), Some("dark"));
        assert_eq!(store.setting("other").unwrap(), None);

        store.db().pragma_update(None, "user_version", 99).unwrap();
        drop(store);
        let error = open(1).err().unwrap();
        assert!(error.contains("newer version"));
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn what_ai_apps_wrote_waits_encrypted_and_goes_with_its_account() {
        let store = store();
        let written = |text: &str| Written {
            to: "a@x.org".into(),
            cc: String::new(),
            subject: "Hi".into(),
            text: text.into(),
            answers: None,
        };
        store.add_ai_draft(1, &written("First")).unwrap();
        store.add_ai_draft(2, &written("Second")).unwrap();
        store.add_ai_draft(1, &written("Third")).unwrap();
        let sealed: Vec<u8> = (store.db())
            .query_row("SELECT sealed FROM ai_draft", [], |row| row.get(0))
            .unwrap();
        assert!(!String::from_utf8_lossy(&sealed).contains("a@x.org"));
        let texts = || {
            let drafts = store.ai_drafts().unwrap().into_iter();
            drafts.map(|one| one.written.text).collect::<Vec<_>>()
        };
        assert_eq!(texts(), ["First", "Second", "Third"]);
        store.remove_ai_draft(1).unwrap();
        store.remove_account(2).unwrap();
        assert_eq!(texts(), ["Third"]);
    }

    #[test]
    fn a_key_works_until_it_is_deleted() {
        let store = store();
        assert!(!store.use_key("").unwrap() && store.keys().unwrap().is_empty());
        store.add_key("Claude", "mochi_abcd1234").unwrap();
        store.add_key("Claude", "mochi_other").unwrap();
        let first = store.keys().unwrap().remove(0);
        assert_eq!(
            (&*first.name, &*first.hint, first.used),
            ("Claude", "1234", None)
        );
        assert!(first.made > 1_700_000_000);
        assert!(!store.use_key("mochi_abcd").unwrap());
        assert!(store.use_key("mochi_abcd1234").unwrap());
        let used: Vec<_> = store
            .keys()
            .unwrap()
            .iter()
            .map(|key| key.used.is_some())
            .collect();
        assert_eq!(used, [true, false]);
        store.remove_key(first.id).unwrap();
        assert!(!store.use_key("mochi_abcd1234").unwrap());
        assert!(store.use_key("mochi_other").unwrap());
    }

    #[test]
    fn the_only_key_of_an_older_version_goes_on_working() {
        let mut db = Connection::open_in_memory().unwrap();
        let vault = Vault::new([7; 32]);
        for migration in &MIGRATIONS[..KEEPS_KEY - 1] {
            db.execute_batch(migration).unwrap();
        }
        let sealed = BASE64_STANDARD.encode(vault.seal(b"mochi_old1"));
        db.execute("INSERT INTO setting VALUES ('ai key', ?1)", [sealed])
            .unwrap();
        db.pragma_update(None, "user_version", KEEPS_KEY as u32 - 1)
            .unwrap();
        migrate(&mut db, &vault).unwrap();
        let store = Store {
            db: Mutex::new(db),
            vault,
        };
        assert!(store.use_key("mochi_old1").unwrap());
        assert_eq!(store.keys().unwrap()[0].name, "First key");
        assert_eq!(store.setting("ai key").unwrap(), None);
    }
}
