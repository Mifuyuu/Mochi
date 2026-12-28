//! Against a made-up Google on this computer.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;

use super::*;
use crate::mail::{Attached, Original};

/// Stands in for the credential store of the system, which has its own test. Each test uses its
/// own addresses.
pub mod credentials {
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex};

    static TOKENS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);

    pub fn load(email: &str) -> Result<Option<String>, String> {
        Ok(TOKENS.lock().unwrap().get(email).cloned())
    }

    pub fn save(email: &str, token: &str) -> Result<(), String> {
        TOKENS.lock().unwrap().insert(email.into(), token.into());
        Ok(())
    }

    pub fn delete(email: &str) -> Result<(), String> {
        TOKENS.lock().unwrap().remove(email);
        Ok(())
    }
}

struct Request {
    /// The method and path, such as `GET /mail/profile`.
    line: String,
    token: String,
    body: String,
}

type Log = Arc<Mutex<Vec<String>>>;

/// Starts a server that answers with `answer`, and a client for it. Returns the requests too.
fn google(answer: impl Fn(&Request) -> (u16, Value) + Send + Sync + 'static) -> (Gmail, Log) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let (answer, log) = (Arc::new(answer), Log::default());
    let seen = log.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let (answer, seen) = (answer.clone(), seen.clone());
            std::thread::spawn(move || serve(stream.unwrap(), &*answer, &seen));
        }
    });

    // The port makes the name unique, as tests run at the same time.
    let port = address.rsplit(':').next().unwrap();
    let file = std::env::temp_dir().join(format!("mochi-client-{port}.json"));
    let client = json!({"installed": {"client_id": "app", "client_secret": "app-secret"}});
    std::fs::write(&file, client.to_string()).unwrap();
    let mut gmail = Gmail::new(file);
    gmail.addresses = Addresses {
        consent: format!("{address}/consent"),
        token: format!("{address}/token"),
        revoke: format!("{address}/revoke"),
        profile: format!("{address}/userinfo"),
        mail: format!("{address}/mail"),
        upload: format!("{address}/upload"),
    };
    gmail.pause = Duration::from_millis(1);
    (gmail, log)
}

fn serve(mut stream: TcpStream, answer: &dyn Fn(&Request) -> (u16, Value), log: &Log) {
    let mut reader = BufReader::new(&stream);
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    let (mut token, mut length) = (String::new(), 0);
    loop {
        let mut header = String::new();
        reader.read_line(&mut header).unwrap();
        let Some((name, value)) = header.trim().split_once(": ") else {
            break;
        };
        match name.to_ascii_lowercase().as_str() {
            "authorization" => token = value.trim_start_matches("Bearer ").into(),
            "content-length" => length = value.parse().unwrap(),
            _ => {}
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    let request = Request {
        line: line.trim_end_matches(" HTTP/1.1\r\n").into(),
        token,
        body: String::from_utf8(body).unwrap(),
    };
    log.lock().unwrap().push(request.line.clone());
    let (status, body) = answer(&request);
    let body = body.to_string();
    let length = body.len();
    // The type is only looked at for the picture of an account.
    let head = format!(
        "HTTP/1.1 {status} X\r\nContent-Length: {length}\r\nContent-Type: image/png\r\nConnection: close"
    );
    write!(stream, "{head}\r\n\r\n{body}").unwrap();
}

/// Gives the access token `access-<refresh token>`.
fn token(request: &Request) -> (u16, Value) {
    let fields: HashMap<_, _> = url::form_urlencoded::parse(request.body.as_bytes()).collect();
    assert_eq!(fields["client_id"], "app");
    assert_eq!(fields["client_secret"], "app-secret");
    let access = format!("access-{}", fields["refresh_token"]);
    (200, json!({"access_token": access, "expires_in": 3600}))
}

fn text(text: &str) -> Body {
    Body {
        html: false,
        text: text.into(),
        pictures: Vec::new(),
        files: Vec::new(),
        reply_to: String::new(),
        cc: String::new(),
    }
}

fn count(log: &Log, start: &str) -> usize {
    let log = log.lock().unwrap();
    log.iter().filter(|line| line.starts_with(start)).count()
}

fn details(id: &str, received: u32) -> Value {
    json!({
        "id": id,
        "labelIds": ["INBOX", "UNREAD", "IMPORTANT"],
        "snippet": "Tom &amp; Mali &#39;s &amp;lt;3",
        "internalDate": format!("{received}999"),
        "payload": {"headers": [
            {"name": "from", "value": "Mali <mali@example.com>"},
            {"name": "To", "value": "me@example.com"},
        ]},
    })
}

#[test]
fn a_page_has_the_details_of_its_messages_newest_first() {
    let (gmail, log) = google(|request| match request.line.as_str() {
        "POST /token" => token(request),
        "GET /mail/messages?labelIds=INBOX&maxResults=50&pageToken=a%2Bb" => {
            let ids: Vec<_> = (0..20).map(|n| json!({"id": n.to_string()})).collect();
            (200, json!({"messages": ids, "nextPageToken": "c"}))
        }
        "GET /mail/messages?labelIds=INBOX&maxResults=50" => {
            (200, json!({"messages": [{"id": "9"}, {"id": "8"}]}))
        }
        "GET /mail/messages?labelIds=SENT&maxResults=50" => (200, json!({})),
        "GET /mail/messages?labelIds=TRASH&includeSpamTrash=true&maxResults=50"
        | "GET /mail/messages?q=-in%3Ainbox+-in%3Asent+-in%3Adrafts+-in%3Achats&maxResults=50" => {
            (200, json!({"messages": [{"id": "6"}]}))
        }
        "GET /mail/messages?q=from%3Amali+%E0%B8%81%26&maxResults=50&pageToken=p" => {
            (200, json!({"messages": [{"id": "5"}]}))
        }
        line => {
            assert_eq!(request.token, "access-page");
            let id = line.strip_prefix("GET /mail/messages/").unwrap();
            let id = id.split('?').next().unwrap();
            match id {
                // Deleted since the list was made.
                "7" => (404, json!({"error": {"code": 404}})),
                id => (200, details(id, 100 + id.parse::<u32>().unwrap())),
            }
        }
    });
    credentials::save("page@x", "page").unwrap();
    let page = gmail.page("page@x", Folder::Inbox, Some("a+b")).unwrap();
    assert_eq!(page.next.as_deref(), Some("c"));
    let ids: Vec<_> = page.messages.iter().map(|m| m.id.as_str()).collect();
    assert_eq!((ids.len(), ids[0], ids[18]), (19, "19", "0"));
    let first = &page.messages[0];
    assert_eq!(first.from, "Mali <mali@example.com>");
    assert_eq!(first.to, "me@example.com");
    assert_eq!(first.subject, "(no subject)");
    assert_eq!(first.preview, "Tom & Mali 's &lt;3");
    assert!(!first.trashed && !first.spam);
    assert_eq!((first.received, first.unread), (119, true));
    assert_eq!(
        (first.inbox, first.important, first.starred),
        (true, true, false)
    );

    let ids = ["7".to_string(), "3".into(), "4".into()];
    let some = gmail.messages("page@x", &ids).unwrap();
    assert_eq!(some.iter().map(|m| &*m.id).collect::<Vec<_>>(), ["4", "3"]);

    let empty = gmail.page("page@x", Folder::Sent, None).unwrap();
    assert!(empty.messages.is_empty() && empty.next.is_none());
    for folder in [Folder::Trash, Folder::Archive] {
        let page = gmail.page("page@x", folder, None).unwrap();
        assert_eq!(page.messages[0].id, "6");
    }
    let found = gmail.search("page@x", "from:mali ก&", Some("p")).unwrap();
    assert_eq!(found.messages[0].id, "5");
    // One token does for all of it.
    assert_eq!(count(&log, "POST /token"), 1);
}

#[test]
fn accounts_use_their_own_tokens() {
    let (gmail, _) = google(|request| match request.line.as_str() {
        "POST /token" => token(request),
        _ => (
            200,
            json!({"payload": {
                "mimeType": "text/plain",
                "body": {"data": base64::Engine::encode(&base64::prelude::BASE64_URL_SAFE, &request.token)},
            }}),
        ),
    });
    for name in ["one", "two"] {
        credentials::save(&format!("{name}@own"), name).unwrap();
    }
    for name in ["one", "two", "one"] {
        let body = gmail.body(&format!("{name}@own"), &"1".into()).unwrap();
        assert_eq!(body, text(&format!("access-{name}")));
    }
    let nobody = gmail.body("three@own", &"1".into());
    assert_eq!(nobody, Err(Error::SignedOut));
}

#[test]
fn a_rejected_token_is_replaced_once() {
    let tokens = AtomicUsize::new(0);
    let (gmail, log) = google(move |request| match request.line.as_str() {
        "POST /token" => {
            let n = tokens.fetch_add(1, Ordering::Relaxed);
            (
                200,
                json!({"access_token": n.to_string(), "expires_in": 3600}),
            )
        }
        "POST /mail/messages/1/modify" if request.token == "1" => {
            let body: Value = serde_json::from_str(&request.body).unwrap();
            let trash = json!({"addLabelIds": ["TRASH"], "removeLabelIds": ["UNREAD", "INBOX"]});
            assert_eq!(body, trash);
            (200, json!({}))
        }
        "POST /mail/messages/batchModify" if request.token == "1" => {
            let body: Value = serde_json::from_str(&request.body).unwrap();
            let read = json!({"ids": ["1", "2"], "addLabelIds": [], "removeLabelIds": ["UNREAD"]});
            assert_eq!(body, read);
            (204, json!(null))
        }
        _ => (401, json!({"error": {"code": 401}})),
    });
    credentials::save("me@rejected", "r").unwrap();
    let trash = Change {
        unread: Some(false),
        inbox: Some(false),
        trashed: Some(true),
        ..Default::default()
    };
    assert_eq!(gmail.change("me@rejected", &["1".into()], trash), Ok(()));
    let read = Change {
        unread: Some(false),
        ..Default::default()
    };
    let both = ["1".into(), "2".into()];
    assert_eq!(gmail.change("me@rejected", &both, read), Ok(()));
    assert_eq!(count(&log, "POST /token"), 2);
    // A new token does not help here.
    let refused = gmail.body("me@rejected", &"2".into());
    assert_eq!(refused, Err(Error::SignedOut));
}

#[test]
fn an_expired_sign_in_is_told_apart_from_other_errors() {
    let (gmail, _) = google(|request| {
        if request.body.contains("expired") {
            (400, json!({"error": "invalid_grant"}))
        } else {
            (
                401,
                json!({"error": "invalid_client", "error_description": "Wrong app."}),
            )
        }
    });
    credentials::save("a@expired", "expired").unwrap();
    credentials::save("b@expired", "other").unwrap();
    let error = |email| gmail.body(email, &"1".into()).unwrap_err();
    assert_eq!(error("a@expired"), Error::SignedOut);
    assert!(
        error("b@expired")
            .to_string()
            .ends_with("(401): Wrong app.")
    );
}

#[test]
fn a_busy_server_is_asked_again_and_a_refusal_is_not() {
    let failures = AtomicUsize::new(0);
    let (gmail, log) = google(move |request| {
        let limit = json!({"error": {"errors": [{"reason": "rateLimitExceeded"}]}});
        match request.line.as_str() {
            "POST /token" => token(request),
            "GET /mail/messages/1?format=full" => match failures.fetch_add(1, Ordering::Relaxed) {
                0 => (403, limit),
                1 => (503, json!("busy")),
                _ => (200, json!({"payload": {}})),
            },
            "GET /mail/messages/2?format=full" => (403, limit),
            _ => (403, json!({"error": {"message": "Gmail API is off."}})),
        }
    });
    credentials::save("me@busy", "r").unwrap();
    let body = |id: &str| gmail.body("me@busy", &id.into());
    assert_eq!(body("1"), Ok(text("")));
    assert!(
        body("2")
            .unwrap_err()
            .to_string()
            .contains("too many requests")
    );
    assert_eq!(count(&log, "GET /mail/messages/2"), 4);
    assert!(
        body("3")
            .unwrap_err()
            .to_string()
            .ends_with("Gmail API is off.")
    );
    assert_eq!(count(&log, "GET /mail/messages/3"), 1);
}

#[test]
fn a_label_is_found_by_name_or_made() {
    let asked = Arc::new(Mutex::new(Vec::new()));
    let bodies = asked.clone();
    let (gmail, _) = google(move |request| {
        if request.line == "POST /token" {
            return token(request);
        }
        if request.body.is_empty() {
            assert_eq!(request.line, "GET /mail/labels");
            let labels = json!([
                {"id": "SPAM", "name": "SPAM", "type": "system"},
                {"id": "Label_1", "name": "Bills", "type": "user"},
            ]);
            return (200, json!({"labels": labels}));
        }
        let asked = format!("{} {}", request.line, request.body);
        bodies.lock().unwrap().push(asked);
        (200, json!({"id": "Label_2"}))
    });
    credentials::save("me@label", "r").unwrap();
    assert_eq!(gmail.labels("me@label"), Ok(vec!["Bills".into()]));
    let ids = ["1".into(), "2".into()];
    gmail.label("me@label", &ids[..1], "bills", false).unwrap();
    // One of Gmail's own is not taken for it.
    assert!(gmail.label("me@label", &ids, "SPAM", false).is_err());
    gmail.label("me@label", &ids, "Trips", true).unwrap();
    let expected = [
        r#"POST /mail/messages/1/modify {"removeLabelIds":["Label_1"]}"#,
        r#"POST /mail/labels {"name":"Trips"}"#,
        r#"POST /mail/messages/batchModify {"addLabelIds":["Label_2"],"ids":["1","2"]}"#,
    ];
    assert_eq!(*asked.lock().unwrap(), expected);
}

#[test]
fn a_reply_is_sent_in_its_thread_and_never_twice() {
    let (gmail, log) = google(|request| match request.line.as_str() {
        "POST /token" => token(request),
        "GET /mail/messages/1?format=metadata" => {
            let headers = json!([{"name": "Message-ID", "value": "<1@x>"}]);
            (
                200,
                json!({"threadId": "t1", "payload": {"headers": headers}}),
            )
        }
        "GET /mail/messages/gone?format=metadata" => (404, json!({})),
        "POST /upload/messages/send?uploadType=multipart" => {
            let mut parts = request.body.split("--=_upload").skip(1);
            let mut part = || parts.next().unwrap().split_once("\r\n\r\n").unwrap();
            let start = request
                .body
                .starts_with("--=_upload\r\nContent-Type: application/json");
            assert!(start && request.body.ends_with("\r\n--=_upload--\r\n"));
            let body: Value = serde_json::from_str(part().1.trim()).unwrap();
            let (kind, mail) = part();
            assert_eq!(kind, "\r\nContent-Type: message/rfc822");
            assert!(mail.starts_with("From: me@send\r\nTo: a@x.org\r\n"));
            assert_eq!(
                body["threadId"] == "t1",
                mail.contains("In-Reply-To: <1@x>")
            );
            let fails = mail.contains("Subject: Fails");
            (if fails { 503 } else { 200 }, body)
        }
        line => panic!("{line}"),
    });
    credentials::save("me@send", "r").unwrap();
    let send = |subject: &str, answers: Option<&str>| {
        let draft = Draft {
            to: "a@x.org".into(),
            subject: subject.into(),
            answers: answers.map(String::from),
            ..Default::default()
        };
        gmail.deliver("me@send", draft)
    };
    assert_eq!(send("Re: Hi", Some("1")), Ok(()));
    assert_eq!(send("Re: Hi", Some("gone")), Ok(()));
    assert_eq!(count(&log, "POST /upload/messages/send"), 2);
    let error = send("Fails", None).unwrap_err().to_string();
    assert!(error.contains("Look in Sent"), "{error}");
    assert_eq!(count(&log, "POST /upload/messages/send"), 3);
}

#[test]
fn a_file_is_found_by_its_place() {
    let (gmail, _) = google(|request| match request.line.as_str() {
        "POST /token" => token(request),
        "GET /mail/messages/1?format=full" => {
            let large = json!({"partId": "1", "filename": "a.pdf", "body": {"attachmentId": "x"}});
            let small = json!({"partId": "2", "filename": "b.txt", "body": {"data": "aGk="}});
            (
                200,
                json!({"payload": {"partId": "", "parts": [large, small]}}),
            )
        }
        "GET /mail/messages/1/attachments/x" => (200, json!({"data": "aG8="})),
        line => panic!("{line}"),
    });
    credentials::save("me@file", "r").unwrap();
    let file = |part| gmail.file("me@file", &"1".into(), part);
    assert_eq!(file("1"), Ok(("a.pdf".into(), b"ho".to_vec())));
    assert_eq!(file("2"), Ok(("b.txt".into(), b"hi".to_vec())));
    assert!(file("3").is_err());
}

#[test]
fn files_of_a_forwarded_message_go_with_it() {
    let (gmail, log) = google(|request| match request.line.as_str() {
        "POST /token" => token(request),
        "GET /mail/messages/1?format=full" => {
            let file = json!({"partId": "2", "filename": "b.txt", "body": {"data": "aGk_"}});
            (200, json!({"payload": {"partId": "", "parts": [file]}}))
        }
        "GET /mail/messages/gone?format=full" => (404, json!({})),
        "POST /upload/messages/send?uploadType=multipart" => {
            assert!(request.body.contains("filename=\"b.txt\"\r\n"));
            let file =
                "Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\naGk/\r\n";
            assert!(request.body.contains(file), "{}", request.body);
            (200, json!({}))
        }
        line => panic!("{line}"),
    });
    credentials::save("me@forward", "r").unwrap();
    let forward = |message: &str| {
        let file = Attached {
            name: "b.txt".into(),
            kind: "text/plain".into(),
            data: String::new(),
            original: Some(Original {
                message: message.into(),
                part: "2".into(),
            }),
        };
        let draft = Draft {
            to: "a@x.org".into(),
            files: vec![file],
            ..Default::default()
        };
        gmail.deliver("me@forward", draft)
    };
    assert_eq!(forward("1"), Ok(()));
    let gone = forward("gone").unwrap_err().to_string();
    assert!(gone.contains("b.txt"), "{gone}");
    assert_eq!(count(&log, "POST /upload/messages/send"), 1);
}

#[test]
fn attached_pictures_come_from_gmail_with_the_token() {
    let (gmail, _) = google(|request| match request.line.as_str() {
        "POST /token" => token(request),
        "GET /mail/messages/1/attachments/p2" => {
            assert_eq!(request.token, "access-r");
            (200, json!({"data": "aGk_"}))
        }
        line => panic!("{line}"),
    });
    credentials::save("me@picture", "r").unwrap();
    let picture = gmail.attachment("me@picture", &"1".into(), "p2");
    assert_eq!(picture, Ok(b"hi?".into()));
}

/// Plays the user: allows access, after other requests that are not Google's answer.
fn browser(url: &str) -> Result<(), String> {
    let (page, query) = url.split_once('?').unwrap();
    assert!(page.ends_with("/consent"));
    let query: HashMap<_, _> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    assert_eq!(query["scope"], format!("{} {}", auth::SCOPE, auth::PROFILE));
    assert_eq!(query["code_challenge_method"], "S256");
    std::thread::spawn(move || {
        let address = query["redirect_uri"].strip_prefix("http://").unwrap();
        let get = |path: &str| {
            let mut stream = TcpStream::connect(address).unwrap();
            write!(stream, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut answer = String::new();
            stream.read_to_string(&mut answer).unwrap();
            answer
        };
        drop(TcpStream::connect(address).unwrap());
        assert!(get("/favicon.ico").starts_with("HTTP/1.1 404"));
        assert!(get("/?state=wrong&code=stolen").starts_with("HTTP/1.1 404"));
        let state = &query["state"];
        // The made-up server checks the verifier against the challenge.
        let (code, title) = match query.get("login_hint").map(String::as_str) {
            Some("no@sign") => ("error=access_denied".into(), "Mochi stayed outside"),
            _ => (
                format!("code=4%2F{}", query["code_challenge"]),
                "All done here",
            ),
        };
        let shown = get(&format!("/?state={state}&{code}"));
        assert!(shown.contains(title) && shown.contains("close this tab"));
        assert!(!shown.contains(&query["code_challenge"]) && !shown.contains("%t"));
    });
    Ok(())
}

#[test]
fn signing_in_keeps_the_token_and_signing_out_revokes_it() {
    use base64::Engine;
    use sha2::Digest;
    let address = Arc::new(Mutex::new(String::new()));
    let own = address.clone();
    let allowed = Arc::new(AtomicBool::new(true));
    let profile = allowed.clone();
    let (mut gmail, log) = google(move |request| match request.line.as_str() {
        "GET /userinfo" if profile.load(Ordering::Relaxed) => {
            assert_eq!(request.token, "a");
            let picture = own.lock().unwrap().replace("userinfo", "picture");
            (200, json!({"name": "มะลิ", "picture": picture}))
        }
        "GET /userinfo" => (403, json!({})),
        // It goes to another server, which must not get the token.
        "GET /picture" => {
            assert_eq!(request.token, "");
            (200, json!(1))
        }
        "POST /token" => {
            let fields: HashMap<_, _> =
                url::form_urlencoded::parse(request.body.as_bytes()).collect();
            let digest = sha2::Sha256::digest(fields["code_verifier"].as_bytes());
            let challenge = base64::prelude::BASE64_URL_SAFE_NO_PAD.encode(digest);
            assert_eq!(fields["code"], format!("4/{challenge}"));
            assert!(fields["redirect_uri"].starts_with("http://127.0.0.1:"));
            (
                200,
                json!({
                    "access_token": "a", "refresh_token": "kept", "expires_in": 3600,
                    "scope": auth::SCOPE,
                }),
            )
        }
        "GET /mail/profile" => (200, json!({"emailAddress": "new@sign"})),
        "POST /revoke" => {
            assert_eq!(request.body, "token=kept");
            (200, json!({}))
        }
        line => panic!("{line}"),
    });
    gmail.open_browser = browser;
    *address.lock().unwrap() = gmail.addresses.profile.clone();
    let go = AtomicBool::new(false);
    let profile = |name: &str, picture: &str| Profile {
        email: "new@sign".into(),
        name: name.into(),
        picture: picture.into(),
    };
    let mali = profile("มะลิ", "data:image/png;base64,MQ==");
    assert_eq!(gmail.sign_in(None, &go), Ok(mali));
    // Without a name it works all the same.
    allowed.store(false, Ordering::Relaxed);
    assert_eq!(gmail.sign_in(None, &go), Ok(profile("", "")));
    assert_eq!(credentials::load("new@sign"), Ok(Some("kept".into())));

    let refused = gmail.sign_in(Some("no@sign"), &go).unwrap_err();
    assert_eq!(
        refused.to_string(),
        "Access was not allowed in the browser."
    );

    gmail.sign_out("new@sign").unwrap();
    assert_eq!(count(&log, "POST /revoke"), 1);
    assert_eq!(credentials::load("new@sign"), Ok(None));
    assert_eq!(gmail.body("new@sign", &"1".into()), Err(Error::SignedOut));
}

#[test]
fn signing_in_can_be_cancelled_and_needs_the_client_file() {
    let (mut gmail, _) = google(|_| panic!("nothing to ask"));
    gmail.open_browser = |_| Ok(());
    let cancelled = gmail.sign_in(None, &AtomicBool::new(true)).unwrap_err();
    assert_eq!(cancelled.to_string(), "Sign-in was cancelled.");

    gmail.client_file = "no-such-file.json".into();
    let missing = gmail.sign_in(None, &AtomicBool::new(false)).unwrap_err();
    assert!(missing.to_string().contains("no-such-file.json"));
}

#[test]
fn the_history_tells_what_was_added_and_what_became_of_messages() {
    let (gmail, _) = google(|request| match request.line.as_str() {
        "POST /token" => token(request),
        "GET /mail/profile" => (200, json!({"historyId": "7"})),
        line if line.contains("startHistoryId=1&") => (404, json!({})),
        line if line.contains("startHistoryId=9&") => (200, json!({"historyId": "9"})),
        line if line.contains("pageToken=a%2Bb") => (
            200,
            json!({"historyId": "9", "history": [
                {"labelsRemoved": [{"message": {"id": "a"}, "labelIds": ["UNREAD", "INBOX"]}]},
            ]}),
        ),
        line => {
            assert!(
                line.starts_with("GET /mail/history?startHistoryId=7&"),
                "{line}"
            );
            (
                200,
                json!({"historyId": "9", "nextPageToken": "a+b", "history": [
                    {"messages": [{"id": "a"}], "messagesAdded": [{"message": {"id": "a"}}]},
                    {"labelsAdded": [
                        {"message": {"id": "b"}, "labelIds": ["STARRED"]},
                        {"message": {"id": "b"}, "labelIds": ["CATEGORY_UPDATES"]},
                    ]},
                ]}),
            )
        }
    });
    credentials::save("history@x", "h").unwrap();
    let start = gmail.history("history@x", None).unwrap();
    assert_eq!(
        start,
        History {
            at: "7".into(),
            ..Default::default()
        }
    );
    let starred = Change {
        starred: Some(true),
        ..Default::default()
    };
    let archived = Change {
        unread: Some(false),
        inbox: Some(false),
        ..Default::default()
    };
    assert_eq!(
        gmail.history("history@x", Some("7")).unwrap(),
        History {
            at: "9".into(),
            added: vec!["a".into()],
            changes: vec![("b".into(), starred), ("a".into(), archived)],
        }
    );
    assert!(
        gmail
            .history("history@x", Some("9"))
            .unwrap()
            .added
            .is_empty()
    );
    assert_eq!(gmail.history("history@x", Some("1")), Err(Error::NoMessage));
}
