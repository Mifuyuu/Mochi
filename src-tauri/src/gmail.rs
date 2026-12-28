//! The Gmail API. <https://developers.google.com/workspace/gmail/api/reference/rest>

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use base64::prelude::{BASE64_STANDARD, Engine};
use serde_json::{Value, json};
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::{Agent, http::Response};
use url::form_urlencoded::Serializer;

use crate::auth::{self, Client};
use crate::brand;
#[cfg(not(test))]
use crate::credentials;
use crate::draft;
use crate::email;
use crate::mail::{Body, Change, Draft, Error, Folder, History, Message, MessageId, Page, Profile};
use crate::service::Server;
#[cfg(test)]
use tests::credentials;

/// Reading the details of a message costs 20 of the 6,000 units a user has per minute.
const PAGE_SIZE: usize = 50;
const CONNECTIONS: usize = 8;
const RETRIES: u32 = 3;
/// Uploads the mail as it is, which has room for files.
const SEND: &str = "messages/send?uploadType=multipart";
/// For the whole of a request, and for one with files, as some connections are slow.
const TIMEOUT: Duration = Duration::from_secs(30);
const FILE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// What is in no folder of its own.
const ARCHIVE: &str = "-in:inbox -in:sent -in:drafts -in:chats";
const MAX_ANSWER: u64 = 64 * 1024 * 1024;
const MAX_PICTURE: u64 = 1024 * 1024;

struct Addresses {
    consent: String,
    token: String,
    revoke: String,
    profile: String,
    mail: String,
    upload: String,
}

pub struct Gmail {
    client_file: PathBuf,
    agent: Agent,
    addresses: Addresses,
    open_browser: fn(&str) -> Result<(), String>,
    /// The wait before the first retry. It doubles each time.
    pause: Duration,
    /// Access tokens by email address, with when they expire. Kept in memory only.
    access: Mutex<HashMap<String, (String, Instant)>>,
}

/// The TLS of the system, which trusts what the browser trusts.
pub fn tls() -> TlsConfig {
    TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        .root_certs(RootCerts::PlatformVerifier)
        .build()
}

impl Gmail {
    pub fn new(client_file: PathBuf) -> Gmail {
        let agent = Agent::config_builder()
            .tls_config(tls())
            .timeout_global(Some(TIMEOUT))
            .http_status_as_error(false)
            .max_redirects(0)
            .max_idle_connections_per_host(CONNECTIONS)
            .build();
        Gmail {
            client_file,
            agent: agent.into(),
            addresses: Addresses {
                consent: "https://accounts.google.com/o/oauth2/v2/auth".into(),
                token: "https://oauth2.googleapis.com/token".into(),
                revoke: "https://oauth2.googleapis.com/revoke".into(),
                profile: "https://openidconnect.googleapis.com/v1/userinfo".into(),
                mail: "https://gmail.googleapis.com/gmail/v1/users/me".into(),
                upload: "https://gmail.googleapis.com/upload/gmail/v1/users/me".into(),
            },
            open_browser: auth::open_browser,
            pause: Duration::from_secs(1),
            access: Mutex::default(),
        }
    }

    /// Asks for tokens, with the id and secret of the app added to `fields`.
    fn tokens(&self, client: &Client, fields: &[(&str, &str)]) -> Result<Value, Error> {
        let app = [
            ("client_id", client.id.as_str()),
            ("client_secret", client.secret.as_str()),
        ];
        let form = app.iter().chain(fields).copied();
        let answer = self.agent.post(&self.addresses.token).send_form(form);
        let (status, answer) = read(answer)?;
        if status == 200 {
            return Ok(answer);
        }
        if answer["error"] == "invalid_grant" {
            return Err(Error::SignedOut);
        }
        let reason = answer["error_description"].as_str();
        let reason = reason.or(answer["error"].as_str()).unwrap_or("no reason");
        Err(Error::Failed(format!(
            "Google refused the sign-in ({status}): {reason}"
        )))
    }

    /// The name and picture, or none if the user did not allow it or Google does not answer: they
    /// are no reason to refuse a sign-in.
    fn profile(&self, token: &str) -> Option<(String, String)> {
        let request = self.agent.get(&self.addresses.profile);
        let request = request.header("Authorization", format!("Bearer {token}"));
        let (_, profile) = read(request.call()).ok()?;
        let picture = profile["picture"].as_str();
        let picture = picture.and_then(|address| self.picture(address));
        Some((
            profile["name"].as_str()?.into(),
            picture.unwrap_or_default(),
        ))
    }

    fn picture(&self, address: &str) -> Option<String> {
        let mut answer = self.agent.get(address).call().ok()?;
        let kind = answer.headers().get("Content-Type")?.to_str().ok()?;
        if answer.status() != 200 || !kind.starts_with("image/") {
            return None;
        }
        let start = format!("data:{kind};base64,");
        let picture = answer.body_mut().with_config().limit(MAX_PICTURE);
        Some(start + &BASE64_STANDARD.encode(picture.read_to_vec().ok()?))
    }

    /// A token other than `rejected`, which Gmail did not accept.
    fn access_token(&self, email: &str, rejected: Option<&str>) -> Result<String, Error> {
        // Held while asking for a token, so that only one of several requests does.
        let mut access = self.access.lock().unwrap();
        if let Some((token, expires)) = access.get(email)
            && *expires > Instant::now()
            && Some(token.as_str()) != rejected
        {
            return Ok(token.clone());
        }
        let refresh = credentials::load(email)?.ok_or(Error::SignedOut)?;
        let client = Client::load(&self.client_file)?;
        let fields = [("grant_type", "refresh_token"), ("refresh_token", &refresh)];
        let token = access_token(&self.tokens(&client, &fields)?)?;
        access.insert(email.into(), token.clone());
        Ok(token.0)
    }

    /// Adds and removes labels.
    fn modify(&self, email: &str, ids: &[MessageId], mut change: Value) -> Result<(), Error> {
        if let [id] = ids {
            self.call(email, &format!("messages/{id}/modify"), Some(&change))?;
            return Ok(());
        }
        // Costs as much as 10 single ones, for up to 1,000 messages.
        for ids in ids.chunks(1000) {
            change["ids"] = json!(ids);
            self.call(email, "messages/batchModify", Some(&change))?;
        }
        Ok(())
    }

    /// The id and name of each label that the user made. Gmail has others of its own.
    fn own_labels(&self, email: &str) -> Result<Vec<(String, String)>, Error> {
        let answer = self.call(email, "labels", None)?;
        let labels = answer["labels"].as_array().into_iter().flatten();
        let own = labels.filter(|label| label["type"] == "user");
        Ok(own
            .filter_map(|label| Some((text(&label["id"])?, text(&label["name"])?)))
            .collect())
    }

    /// Asks Gmail for `path`, or posts `body` to it.
    fn call(&self, email: &str, path: &str, body: Option<&Value>) -> Result<Value, Error> {
        let body = body.map(Value::to_string);
        let body = body
            .as_ref()
            .map(|body| ("application/json", body.as_bytes()));
        self.request(email, path, body)
    }

    /// The same with any body, which comes with its type.
    fn request(
        &self,
        email: &str,
        path: &str,
        body: Option<(&str, &[u8])>,
    ) -> Result<Value, Error> {
        let mut rejected: Option<String> = None;
        let mut retries = 0;
        loop {
            let token = self.access_token(email, rejected.as_deref())?;
            let answer = read(self.send(&token, path, body));
            // Nobody wants the same mail twice, so an answer that does not tell is not asked again.
            if path == SEND {
                match &answer {
                    Err(error) => return Err(unsure(&error.to_string())),
                    Ok((status, _)) if *status >= 500 => {
                        return Err(unsure(&format!("Gmail answered {status}.")));
                    }
                    _ => {}
                }
            }
            let (status, answer) = answer?;
            match status {
                200..300 => return Ok(answer),
                401 if rejected.is_none() => {
                    rejected = Some(token);
                    continue;
                }
                401 => return Err(Error::SignedOut),
                404 => return Err(Error::NoMessage),
                _ => {}
            }
            let reason = answer["error"]["errors"][0]["reason"].as_str();
            let limited = matches!(reason, Some("rateLimitExceeded" | "userRateLimitExceeded"));
            let passing = matches!(status, 429 | 500 | 502 | 503 | 504) || limited;
            if passing && retries < RETRIES {
                std::thread::sleep(self.pause * 2u32.pow(retries));
                retries += 1;
                continue;
            }
            return Err(Error::Failed(if limited || status == 429 {
                "Gmail is receiving too many requests. Wait a minute and try again.".into()
            } else {
                let reason = answer["error"]["message"].as_str();
                format!("Gmail answered {status}: {}", reason.unwrap_or("no reason"))
            }));
        }
    }

    fn send(
        &self,
        token: &str,
        path: &str,
        body: Option<(&str, &[u8])>,
    ) -> Result<Response<ureq::Body>, ureq::Error> {
        let addresses = &self.addresses;
        let (base, files) = match path {
            SEND => (&addresses.upload, true),
            path => (&addresses.mail, path.contains("/attachments/")),
        };
        let timeout = Some(if files { FILE_TIMEOUT } else { TIMEOUT });
        let url = format!("{base}/{path}");
        let token = format!("Bearer {token}");
        match body {
            None => {
                let request = self.agent.get(url).header("Authorization", token);
                request.config().timeout_global(timeout).build().call()
            }
            Some((kind, body)) => {
                let request = self.agent.post(url).header("Authorization", token);
                let request = request.header("Content-Type", kind);
                request.config().timeout_global(timeout).build().send(body)
            }
        }
    }

    /// The details of the messages with these ids, several at a time. Leaves out those deleted
    /// in the meantime.
    fn details(&self, email: &str, ids: &[MessageId]) -> Result<Vec<Message>, Error> {
        let next = AtomicUsize::new(0);
        let work = || {
            let mut messages = Vec::new();
            while let Some(id) = ids.get(next.fetch_add(1, Ordering::Relaxed)) {
                let path = format!(
                    "messages/{id}?format=metadata&metadataHeaders=From&metadataHeaders=To\
                     &metadataHeaders=Subject&metadataHeaders=Authentication-Results"
                );
                match self.call(email, &path, None) {
                    Ok(answer) => messages.push(message(&answer)),
                    Err(Error::NoMessage) => {}
                    Err(error) => {
                        // The others need not go on.
                        next.store(ids.len(), Ordering::Relaxed);
                        return Err(error);
                    }
                }
            }
            Ok(messages)
        };
        let mut messages = Vec::with_capacity(ids.len());
        std::thread::scope(|scope| {
            let threads: Vec<_> = (0..CONNECTIONS.min(ids.len()))
                .map(|_| scope.spawn(work))
                .collect();
            for thread in threads {
                messages.extend(thread.join().unwrap()?);
            }
            Ok::<_, Error>(())
        })?;
        messages.sort_by(|a, b| (b.received, &b.id).cmp(&(a.received, &a.id)));
        Ok(messages)
    }
}

impl Gmail {
    /// The messages with a label, or those found by a query.
    fn list(&self, email: &str, which: &[(&str, &str)], page: Option<&str>) -> Result<Page, Error> {
        let mut query = Serializer::new(String::new());
        query
            .extend_pairs(which)
            .append_pair("maxResults", &PAGE_SIZE.to_string());
        if let Some(page) = page {
            query.append_pair("pageToken", page);
        }
        let list = self.call(email, &format!("messages?{}", query.finish()), None)?;
        Ok(Page {
            messages: self.details(email, &ids(&list))?,
            next: list["nextPageToken"].as_str().map(String::from),
        })
    }
}

impl Server for Gmail {
    fn page(&self, email: &str, folder: Folder, page: Option<&str>) -> Result<Page, Error> {
        let label = ("labelIds", folder.label());
        match folder {
            Folder::Archive => self.list(email, &[("q", ARCHIVE)], page),
            // Gmail leaves these out unless told.
            Folder::Spam | Folder::Trash => {
                self.list(email, &[label, ("includeSpamTrash", "true")], page)
            }
            _ => self.list(email, &[label], page),
        }
    }

    fn search(&self, email: &str, query: &str, page: Option<&str>) -> Result<Page, Error> {
        self.list(email, &[("q", query)], page)
    }

    fn history(&self, email: &str, since: Option<&str>) -> Result<History, Error> {
        let mut history = History::default();
        let Some(since) = since else {
            let profile = self.call(email, "profile", None)?;
            history.at = text(&profile["historyId"]).ok_or_else(unexpected)?;
            return Ok(history);
        };
        let start = format!(
            "history?startHistoryId={since}&maxResults=500&historyTypes=messageAdded\
             &historyTypes=labelAdded&historyTypes=labelRemoved"
        );
        let mut path = start.clone();
        loop {
            let answer = self.call(email, &path, None)?;
            for record in answer["history"].as_array().into_iter().flatten() {
                let all = |name: &str| record[name].as_array().cloned().unwrap_or_default();
                let added = all("messagesAdded").into_iter();
                history
                    .added
                    .extend(added.filter_map(|one| text(&one["message"]["id"])));
                for (name, to) in [("labelsAdded", true), ("labelsRemoved", false)] {
                    for one in all(name) {
                        let change = relabelled(&one["labelIds"], to);
                        if let Some(id) = text(&one["message"]["id"])
                            && change != Change::default()
                        {
                            history.changes.push((id, change));
                        }
                    }
                }
            }
            history.at = text(&answer["historyId"]).ok_or_else(unexpected)?;
            let Some(next) = answer["nextPageToken"].as_str() else {
                return Ok(history);
            };
            let mut query = Serializer::new(String::new());
            query.append_pair("pageToken", next);
            path = format!("{start}&{}", query.finish());
        }
    }

    fn messages(&self, email: &str, ids: &[MessageId]) -> Result<Vec<Message>, Error> {
        self.details(email, ids)
    }

    fn deliver(&self, email: &str, mut draft: Draft) -> Result<(), Error> {
        for file in &mut draft.files {
            let Some(original) = file.original.take() else {
                continue;
            };
            let content = match self.file(email, &original.message, &original.part) {
                Err(Error::NoMessage) => {
                    let name = &file.name;
                    return Err(Error::Failed(format!(
                        "The message with “{name}” is no longer in Gmail. Remove the file to send the rest."
                    )));
                }
                file => file?.1,
            };
            file.data = BASE64_STANDARD.encode(content);
        }
        let original = match &draft.answers {
            None => Value::Null,
            Some(id) => match self.call(email, &format!("messages/{id}?format=metadata"), None) {
                // A reply to a deleted message is still a message.
                Err(Error::NoMessage) => Value::Null,
                original => original?,
            },
        };
        let mail = draft::write(email, &draft, original.get("payload"))?;
        let about = match original["threadId"].as_str() {
            Some(thread) => json!({"threadId": thread}),
            None => json!({}),
        };
        let upload = format!(
            "--=_upload\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{about}\r\n\
             --=_upload\r\nContent-Type: message/rfc822\r\n\r\n{mail}\r\n--=_upload--\r\n"
        );
        let kind = "multipart/related; boundary=\"=_upload\"";
        self.request(email, SEND, Some((kind, upload.as_bytes())))?;
        Ok(())
    }

    fn body(&self, email: &str, id: &MessageId) -> Result<Body, Error> {
        let message = self.call(email, &format!("messages/{id}?format=full"), None)?;
        email::read(&message["payload"], &|part| {
            self.attachment(email, id, part)
        })
    }

    fn attachment(&self, email: &str, id: &MessageId, part: &str) -> Result<Vec<u8>, Error> {
        let path = format!("messages/{id}/attachments/{part}");
        let answer = self.call(email, &path, None)?;
        email::bytes(answer["data"].as_str().unwrap_or_default())
    }

    fn file(&self, email: &str, id: &MessageId, part: &str) -> Result<(String, Vec<u8>), Error> {
        let message = self.call(email, &format!("messages/{id}?format=full"), None)?;
        let missing = || Error::Failed("This file is no longer in the message.".into());
        let part = email::part(&message["payload"], part).ok_or_else(missing)?;
        let body = &part["body"];
        let content = match body["attachmentId"].as_str() {
            Some(attachment) => self.attachment(email, id, attachment)?,
            None => email::bytes(body["data"].as_str().unwrap_or_default())?,
        };
        Ok((
            part["filename"].as_str().unwrap_or_default().into(),
            content,
        ))
    }

    fn change(&self, email: &str, ids: &[MessageId], change: Change) -> Result<(), Error> {
        let labels = [
            ("UNREAD", change.unread),
            ("STARRED", change.starred),
            ("IMPORTANT", change.important),
            ("INBOX", change.inbox),
            ("SPAM", change.spam),
            ("TRASH", change.trashed),
        ];
        let set_to = |value| {
            let labels = labels.iter().filter(move |(_, to)| *to == Some(value));
            labels.map(|(label, _)| *label).collect::<Vec<_>>()
        };
        let change = json!({"addLabelIds": set_to(true), "removeLabelIds": set_to(false)});
        self.modify(email, ids, change)
    }

    fn labels(&self, email: &str) -> Result<Vec<String>, Error> {
        let labels = self.own_labels(email)?.into_iter();
        Ok(labels.map(|(_, name)| name).collect())
    }

    fn label(&self, email: &str, ids: &[MessageId], label: &str, on: bool) -> Result<(), Error> {
        let labels = self.own_labels(email)?.into_iter();
        // Gmail has no two that differ only in this.
        let same = |name: &str| name.to_lowercase() == label.to_lowercase();
        let id = match labels.into_iter().find(|(_, name)| same(name)) {
            Some((id, _)) => id,
            None if on => {
                let made = self.call(email, "labels", Some(&json!({"name": label})))?;
                text(&made["id"]).ok_or_else(|| Error::Failed("Gmail made no label.".into()))?
            }
            None => return Err(Error::Failed(format!("There is no label “{label}”."))),
        };
        let place = if on { "addLabelIds" } else { "removeLabelIds" };
        self.modify(email, ids, json!({place: [id]}))
    }

    fn sign_in(&self, email: Option<&str>, cancelled: &AtomicBool) -> Result<Profile, Error> {
        let client = Client::load(&self.client_file)?;
        let page = &self.addresses.consent;
        let grant = auth::ask(page, &client, email, self.open_browser, cancelled)?;
        let fields = [
            ("grant_type", "authorization_code"),
            ("code", &grant.code),
            ("code_verifier", &grant.verifier),
            ("redirect_uri", &grant.redirect),
        ];
        let answer = self.tokens(&client, &fields)?;
        let granted = answer["scope"].as_str().unwrap_or_default();
        if !granted.split(' ').any(|scope| scope == auth::SCOPE) {
            return Err(Error::Failed(
                "Mochi was not given access to Gmail. Try again and allow it.".into(),
            ));
        }
        let access = access_token(&answer)?;
        let refresh = answer["refresh_token"].as_str().ok_or_else(unexpected)?;
        let (status, profile) = read(self.send(&access.0, "profile", None))?;
        let Some(email) = profile["emailAddress"].as_str() else {
            let reason = profile["error"]["message"].as_str();
            let reason = reason.unwrap_or("no reason");
            return Err(Error::Failed(format!("Gmail answered {status}: {reason}")));
        };
        let (name, picture) = self.profile(&access.0).unwrap_or_default();
        if cancelled.load(Ordering::Relaxed) {
            return Err(Error::Failed("Sign-in was cancelled.".into()));
        }
        credentials::save(email, refresh)?;
        self.access.lock().unwrap().insert(email.into(), access);
        Ok(Profile {
            email: email.into(),
            name,
            picture,
        })
    }

    fn sign_out(&self, email: &str) -> Result<(), Error> {
        let refresh = credentials::load(email)?;
        credentials::delete(email)?;
        self.access.lock().unwrap().remove(email);
        // The account is gone from here even if Google cannot be told.
        if let Some(refresh) = refresh {
            let answer = self.agent.post(&self.addresses.revoke);
            if answer.send_form([("token", refresh)]).is_err() {
                eprintln!("could not tell Google that an account was removed");
            }
        }
        Ok(())
    }
}

fn unsure(reason: &str) -> Error {
    Error::Failed(format!(
        "This may or may not have been sent. Look in Sent before you try again. {reason}"
    ))
}

fn text(value: &Value) -> Option<String> {
    value.as_str().map(String::from)
}

/// What it means for a message to get these labels, or to lose them.
fn relabelled(labels: &Value, to: bool) -> Change {
    let has = |label| {
        let mut labels = labels.as_array().into_iter().flatten();
        labels.any(|one| one == label).then_some(to)
    };
    Change {
        unread: has("UNREAD"),
        starred: has("STARRED"),
        important: has("IMPORTANT"),
        inbox: has("INBOX"),
        spam: has("SPAM"),
        trashed: has("TRASH"),
    }
}

/// The ids in a list of messages.
fn ids(list: &Value) -> Vec<MessageId> {
    let messages = list["messages"].as_array().into_iter().flatten();
    let ids = messages.filter_map(|message| message["id"].as_str());
    ids.map(String::from).collect()
}

fn message(answer: &Value) -> Message {
    let header = |name| email::header(&answer["payload"], name).to_string();
    let subject = header("Subject");
    let labels = answer["labelIds"].as_array();
    let has = |label| labels.is_some_and(|labels| labels.iter().any(|l| l == label));
    let received = answer["internalDate"].as_str().unwrap_or_default();
    let results = header("Authentication-Results");
    let from = email::one_way(&header("From"));
    Message {
        id: answer["id"].as_str().unwrap_or_default().into(),
        domain: brand::domain(&results, &from),
        doubtful: brand::is_doubtful(&results),
        from,
        to: email::one_way(&header("To")),
        subject: if subject.trim().is_empty() {
            "(no subject)".into()
        } else {
            subject
        },
        // Gmail escapes it as HTML.
        preview: email::unescape(answer["snippet"].as_str().unwrap_or_default()),
        received: received.parse::<i64>().unwrap_or_default() / 1000,
        unread: has("UNREAD"),
        starred: has("STARRED"),
        important: has("IMPORTANT"),
        inbox: has("INBOX"),
        spam: has("SPAM"),
        trashed: has("TRASH"),
    }
}

/// The token in an answer, with when to stop using it: a minute early.
fn access_token(answer: &Value) -> Result<(String, Instant), Error> {
    let token = answer["access_token"].as_str().ok_or_else(unexpected)?;
    let seconds = answer["expires_in"].as_u64().unwrap_or_default();
    let expires = Instant::now() + Duration::from_secs(seconds.min(86400).saturating_sub(60));
    Ok((token.into(), expires))
}

fn read(answer: Result<Response<ureq::Body>, ureq::Error>) -> Result<(u16, Value), Error> {
    let unreachable = |e| {
        Error::Failed(format!(
            "Could not reach Google. Check your connection. ({e})"
        ))
    };
    let mut answer = answer.map_err(unreachable)?;
    let body = answer.body_mut().with_config().limit(MAX_ANSWER);
    let body = body.read_to_vec().map_err(unreachable)?;
    let status = answer.status().as_u16();
    match serde_json::from_slice(&body) {
        Ok(body) => Ok((status, body)),
        Err(_) if status == 200 => Err(unexpected()),
        // Some errors are web pages.
        Err(_) => Ok((status, Value::Null)),
    }
}

fn unexpected() -> Error {
    Error::Failed("Google gave an answer that Mochi does not understand.".into())
}

#[cfg(test)]
mod tests;
