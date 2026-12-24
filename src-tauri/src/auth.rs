//! Signing in with Google in the browser: OAuth 2.0 for desktop apps, with PKCE and a redirect to
//! this computer. <https://developers.google.com/identity/protocols/oauth2/native-app>

use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use serde_json::Value;
use sha2::{Digest, Sha256};
use url::form_urlencoded::Serializer;

/// Reading, sending and labels, but not deleting for good.
pub const SCOPE: &str = "https://www.googleapis.com/auth/gmail.modify";
/// The name and picture of the account. Mochi works without them.
pub const PROFILE: &str = "https://www.googleapis.com/auth/userinfo.profile";
const TIME_TO_SIGN_IN: Duration = Duration::from_secs(5 * 60);

/// What Google knows the app by. The secret of a desktop app is not confidential, but it is kept
/// out of the source and the logs all the same.
pub struct Client {
    pub id: String,
    pub secret: String,
}

impl Client {
    /// Reads the file downloaded from the Google Cloud console. Without one, takes the client that this
    /// copy of Mochi was built with.
    pub fn load(path: &Path) -> Result<Client, String> {
        Client::load_or(path, || Client::unlock(KEY, LOCKED))
    }

    fn load_or(path: &Path, built_in: impl Fn() -> Option<Client>) -> Result<Client, String> {
        let shown = path.display();
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(e) => {
                let missing = e.kind() == ErrorKind::NotFound;
                return missing.then(built_in).flatten().ok_or_else(|| {
                    format!(
                        "Mochi needs the OAuth client file from the Google Cloud console, saved as \
                         {shown}. It could not be read: {e}"
                    )
                });
            }
        };
        let file: Value = serde_json::from_str(&text).unwrap_or_default();
        let field = |name| file["installed"][name].as_str().map(String::from);
        match (field("client_id"), field("client_secret")) {
            (Some(id), Some(secret)) => Ok(Client { id, secret }),
            _ => Err(format!(
                "{shown} is not the file of an OAuth client of type “Desktop app”."
            )),
        }
    }

    /// Undoes what `build.rs` did. None if there was no client.
    fn unlock(key: &[u8], locked: &[u8]) -> Option<Client> {
        // Or the compiler does it already, and leaves the result in the program.
        let key = std::hint::black_box(key);
        let client = locked.iter().zip(key).map(|(a, b)| a ^ b).collect();
        let client = String::from_utf8(client).ok()?;
        let (id, secret) = client.split_once('\n')?;
        Some(Client {
            id: id.into(),
            secret: secret.into(),
        })
    }
}

include!(concat!(env!("OUT_DIR"), "/client.rs"));

/// What Google exchanges for tokens.
pub struct Grant {
    pub code: String,
    pub verifier: String,
    pub redirect: String,
}

/// Opens Google's page in the browser and waits for the user to finish there. `email` is the
/// account to suggest.
pub fn ask(
    page: &str,
    client: &Client,
    email: Option<&str>,
    open: impl Fn(&str) -> Result<(), String>,
    cancelled: &AtomicBool,
) -> Result<Grant, String> {
    let failed = |e| format!("Could not wait for the browser: {e}");
    let listener = TcpListener::bind("127.0.0.1:0").map_err(failed)?;
    let port = listener.local_addr().map_err(failed)?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (state, verifier) = (random()?, random()?);
    let challenge = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
    let mut query = Serializer::new(String::new());
    query
        .append_pair("client_id", &client.id)
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", &format!("{SCOPE} {PROFILE}"))
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state);
    match email {
        Some(email) => query.append_pair("login_hint", email),
        // Otherwise the browser may pick an account that was already added.
        None => query.append_pair("prompt", "select_account"),
    };
    open(&format!("{page}?{}", query.finish()))?;
    let code = wait(&listener, &state, cancelled)?;
    Ok(Grant {
        code,
        verifier,
        redirect,
    })
}

fn wait(listener: &TcpListener, state: &str, cancelled: &AtomicBool) -> Result<String, String> {
    let failed = |e| format!("Could not wait for the browser: {e}");
    listener.set_nonblocking(true).map_err(failed)?;
    let start = Instant::now();
    loop {
        if cancelled.load(Ordering::Relaxed) {
            return Err("Sign-in was cancelled.".into());
        }
        if start.elapsed() > TIME_TO_SIGN_IN {
            return Err("Sign-in took too long. Try again.".into());
        }
        // Browsers also open connections they do not use, which are skipped, as is any request
        // without the right state.
        if let Ok((stream, _)) = listener.accept()
            && let Some(answer) = answer(stream, state)
        {
            return answer;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Reads one request, and returns what it says if it is Google's answer.
fn answer(mut stream: TcpStream, state: &str) -> Option<Result<String, String>> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
    let mut request = BufReader::new((&stream).take(16 * 1024)).lines();
    let line = request.next()?.ok()?;
    // Closing with unread input could cut the reply off.
    while !request.next()?.ok()?.is_empty() {}

    let query = line.split(' ').nth(1)?.strip_prefix("/?");
    let field = |name| {
        let mut fields = url::form_urlencoded::parse(query?.as_bytes());
        fields.find(|(n, _)| n == name).map(|(_, v)| v.into_owned())
    };
    let ours = field("state").as_deref() == Some(state);
    // Google's answer still has to be checked, so this cannot say yet that all went well.
    let (status, page) = if !ours {
        ("404 Not Found", "There is nothing here.".into())
    } else if field("code").is_some() {
        let text = "Mochi takes it from here. You can close this tab and go back to it.";
        ("200 OK", page("yes", "All done here", text))
    } else {
        let text = "Google did not give it access to the account. You can close this tab, and \
                    try again in Mochi.";
        ("200 OK", page("no", "Mochi stayed outside", text))
    };
    let length = page.len();
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html\r\nContent-Length: {length}\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:\r\n\
         Cache-Control: no-store\r\nConnection: close\r\n\r\n{page}"
    );
    ours.then(|| match (field("code"), field("error").as_deref()) {
        (Some(code), _) => Ok(code),
        (None, Some("access_denied")) => Err("Access was not allowed in the browser.".into()),
        (None, error) => Err(format!(
            "Google refused the sign-in: {}",
            error.unwrap_or("no reason given")
        )),
    })
}

/// What the browser shows at the end. It has no scripts, as the address holds Google's answer.
fn page(class: &str, title: &str, text: &str) -> String {
    include_str!("signed-in.html")
        .replace("%class%", class)
        .replace("%title%", title)
        .replace("%text%", text)
}

fn random() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("No random numbers: {e}"))?;
    Ok(BASE64_URL_SAFE_NO_PAD.encode(bytes))
}

pub fn open_browser(url: &str) -> Result<(), String> {
    let (program, first) = if cfg!(windows) {
        ("rundll32", Some("url.dll,FileProtocolHandler"))
    } else {
        ("open", None)
    };
    std::process::Command::new(program)
        .args(first)
        .arg(url)
        .status()
        .map_err(|e| format!("Could not open the browser: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_counts_before_the_built_in_client() {
        let built_in = || Client::unlock(&[7, 9, 1], &[b'a' ^ 7, b'\n' ^ 9, b'b' ^ 1]);
        assert!(Client::unlock(&[], &[]).is_none());
        let path = std::env::temp_dir().join(format!("mochi-client-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let client = Client::load_or(&path, built_in).unwrap();
        assert_eq!((&*client.id, &*client.secret), ("a", "b"));
        assert!(Client::load_or(&path, || None).is_err());

        std::fs::write(
            &path,
            r#"{"installed":{"client_id":"c","client_secret":"d"}}"#,
        )
        .unwrap();
        let client = Client::load_or(&path, built_in).unwrap();
        assert_eq!((&*client.id, &*client.secret), ("c", "d"));
        // One that is damaged is told, not passed over.
        std::fs::write(&path, "{}").unwrap();
        assert!(Client::load_or(&path, built_in).is_err());
        std::fs::remove_file(&path).unwrap();
    }
}
