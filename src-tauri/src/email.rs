//! The text and pictures of a message, from the parts Gmail splits it into.

use base64::Engine;
use base64::alphabet::URL_SAFE;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use base64::prelude::BASE64_STANDARD;
use encoding_rs::{Encoding, WINDOWS_1252};
use serde_json::Value;
use url::Url;

use crate::mail::{Body, Error, File, Picture};

const BASE64: GeneralPurpose = GeneralPurpose::new(
    &URL_SAFE,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent),
);

/// What a message shows. `fetch` gets the data of a part that is too large to come with the
/// message, by its attachment id.
pub fn read(
    payload: &Value,
    fetch: &dyn Fn(&str) -> Result<Vec<u8>, Error>,
) -> Result<Body, Error> {
    let mut pictures = Vec::new();
    find_pictures(payload, &mut pictures)?;
    let mut files = Vec::new();
    find_files(payload, &mut files);
    let texts = texts(payload, fetch)?;
    let html = texts.iter().any(|text| text.html);
    let texts = texts.into_iter().map(|text| {
        if text.html == html {
            return text.text;
        }
        let text = text.text.replace('&', "&amp;").replace('<', "&lt;");
        format!("<div style=\"white-space: pre-wrap\">{text}</div>")
    });
    Ok(Body {
        html,
        text: texts.collect::<Vec<_>>().join("\n\n"),
        pictures,
        files,
        reply_to: one_way(header(payload, "Reply-To")),
        cc: one_way(header(payload, "Cc")),
    })
}

/// Without the invisible characters that turn the direction of text around or split words, with which
/// a name can look like another address, and “exe.pdf” can be a program.
pub fn one_way(text: &str) -> String {
    let hidden = |c| {
        matches!(c, '\u{61c}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}'
            | '\u{2060}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
    };
    text.replace(hidden, "")
}

/// The address if it is a web page or file, in the form a browser would use. Nothing else in a
/// message may be opened.
pub fn web_address(address: &str) -> Option<String> {
    let address = Url::parse(address.trim()).ok()?;
    let web = matches!(address.scheme(), "http" | "https") && address.has_host();
    web.then(|| address.into())
}

/// The characters that HTML writes as names or numbers, such as `&amp;`.
pub fn unescape(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        plain += &rest[..at];
        rest = &rest[at..];
        // The longest name here has 6 letters.
        let end = rest.bytes().take(10).position(|b| b == b';');
        let character = end.and_then(|end| match &rest[1..end] {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            "ndash" => Some('–'),
            "mdash" => Some('—'),
            "hellip" => Some('…'),
            "lsquo" => Some('‘'),
            "rsquo" => Some('’'),
            "ldquo" => Some('“'),
            "rdquo" => Some('”'),
            "copy" => Some('©'),
            name => {
                let number = name.strip_prefix('#')?;
                let code = match number.strip_prefix(['x', 'X']) {
                    Some(number) => u32::from_str_radix(number, 16),
                    None => number.parse(),
                };
                char::from_u32(code.ok()?)
            }
        });
        plain.push(character.unwrap_or('&'));
        rest = &rest[character.map_or(1, |_| end.unwrap_or_default() + 1)..];
    }
    plain + rest
}

/// The words of a message in HTML, without its looks. Only for reading: what styles hide is there too.
pub fn plain(html: &str) -> String {
    // As long as the original, so that places in one are places in the other.
    let lower = html.to_ascii_lowercase();
    let mut text = String::new();
    let mut at = 0;
    while let Some(start) = html[at..].find('<').map(|start| at + start) {
        text += &html[at..start];
        let tag = &lower[start + 1..];
        let after = |end: &str, from: usize| {
            let found = lower[from..].find(end);
            found.map_or(html.len(), |found| from + found + end.len())
        };
        if tag.starts_with("!--") {
            at = after("-->", start);
            continue;
        }
        if !tag.starts_with(|c: char| c.is_ascii_alphabetic() || c == '/' || c == '!') {
            text.push('<');
            at = start + 1;
            continue;
        }
        at = after(">", start);
        let name = tag.trim_start_matches('/');
        let name = &name[..name.bytes().take_while(u8::is_ascii_alphanumeric).count()];
        match name {
            "style" | "script" | "title" if !tag.starts_with('/') => {
                at = after(">", after(&format!("</{name}"), at));
            }
            "td" | "th" => text.push(' '),
            "br" | "p" | "div" | "tr" | "li" | "ul" | "ol" | "table" | "blockquote" | "hr"
            | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => text.push('\n'),
            _ => {}
        }
    }
    text += &html[at..];
    let text = one_way(&unescape(&text));
    let words = |line: &str| line.split_whitespace().collect::<Vec<_>>().join(" ");
    let lines = text.lines().map(words).filter(|line| !line.is_empty());
    lines.collect::<Vec<_>>().join("\n")
}

fn find_pictures(part: &Value, found: &mut Vec<Picture>) -> Result<(), Error> {
    for part in part["parts"].as_array().into_iter().flatten() {
        find_pictures(part, found)?;
    }
    let kind = part["mimeType"].as_str().unwrap_or_default();
    if !kind.starts_with("image/") {
        return Ok(());
    }
    let body = &part["body"];
    let id = body["attachmentId"].as_str().map(String::from);
    let data = match (&id, body["data"].as_str()) {
        (None, Some(data)) => {
            let data = BASE64_STANDARD.encode(bytes(data)?);
            Some(format!("data:{kind};base64,{data}"))
        }
        (None, None) => return Ok(()),
        (Some(_), _) => None,
    };
    let cid = header(part, "Content-ID").trim();
    found.push(Picture {
        cid: cid.trim_start_matches('<').trim_end_matches('>').into(),
        name: part["filename"].as_str().unwrap_or_default().into(),
        part: id,
        data,
    });
    Ok(())
}

fn find_files(part: &Value, found: &mut Vec<File>) {
    for part in part["parts"].as_array().into_iter().flatten() {
        find_files(part, found);
    }
    let name = part["filename"].as_str().unwrap_or_default();
    let kind = part["mimeType"].as_str().unwrap_or_default();
    let disposition = header(part, "Content-Disposition").trim_start();
    let inline = disposition
        .get(..6)
        .is_some_and(|start| start.eq_ignore_ascii_case("inline"));
    let in_text = kind.starts_with("image/") && inline && !header(part, "Content-ID").is_empty();
    if !name.is_empty() {
        found.push(File {
            part: part["partId"].as_str().unwrap_or_default().into(),
            name: name.into(),
            kind: kind.into(),
            size: part["body"]["size"].as_u64().unwrap_or_default(),
            in_text,
        });
    }
}

/// The part with this place in a message.
pub fn part<'a>(root: &'a Value, id: &str) -> Option<&'a Value> {
    if root["partId"] == id {
        return Some(root);
    }
    let mut parts = root["parts"].as_array().into_iter().flatten();
    parts.find_map(|inner| part(inner, id))
}

struct Text {
    html: bool,
    text: String,
}

fn texts(part: &Value, fetch: &dyn Fn(&str) -> Result<Vec<u8>, Error>) -> Result<Vec<Text>, Error> {
    let kind = part["mimeType"].as_str().unwrap_or_default();
    if let Some(parts) = part["parts"].as_array() {
        let mut all = Vec::new();
        if kind == "multipart/alternative" {
            // The same content in several forms, the best last.
            for part in parts.iter().rev() {
                all = texts(part, fetch)?;
                if !all.is_empty() {
                    break;
                }
            }
        } else {
            for part in parts {
                all.extend(texts(part, fetch)?);
            }
        }
        return Ok(all);
    }
    let named = part["filename"]
        .as_str()
        .is_some_and(|name| !name.is_empty());
    if named || !matches!(kind, "text/plain" | "text/html") {
        return Ok(Vec::new());
    }
    let body = &part["body"];
    let bytes = match (body["data"].as_str(), body["attachmentId"].as_str()) {
        (Some(data), _) => bytes(data)?,
        (None, Some(id)) => fetch(id)?,
        (None, None) => return Ok(Vec::new()),
    };
    let text = decode(bytes, header(part, "Content-Type"));
    let html = kind == "text/html";
    let text = Text { html, text };
    Ok(if text.text.trim().is_empty() {
        Vec::new()
    } else {
        vec![text]
    })
}

/// A header of a message or part, or nothing if it is not there.
pub fn header<'a>(part: &'a Value, name: &str) -> &'a str {
    let headers = part["headers"].as_array().into_iter().flatten();
    headers
        .filter(|h| {
            h["name"]
                .as_str()
                .is_some_and(|n| n.eq_ignore_ascii_case(name))
        })
        .find_map(|h| h["value"].as_str())
        .unwrap_or_default()
}

/// The data of a part, as Gmail writes it.
pub fn bytes(data: &str) -> Result<Vec<u8>, Error> {
    let damaged = |_| Error::Failed("This message is damaged.".into());
    BASE64.decode(data).map_err(damaged)
}

fn decode(bytes: Vec<u8>, content_type: &str) -> String {
    // Gmail may have converted the text already, without changing the header. Text with escape
    // characters looks like UTF-8 but may be ISO-2022-JP.
    match String::from_utf8(bytes) {
        Ok(text) if !text.contains('\x1b') => text,
        other => {
            let bytes = other.map_or_else(|e| e.into_bytes(), String::into_bytes);
            let charset = content_type.split(';').find_map(|parameter| {
                let (name, value) = parameter.split_once('=')?;
                let charset = name.trim().eq_ignore_ascii_case("charset");
                charset.then(|| value.trim().trim_matches('"'))
            });
            let encoding = charset.and_then(|c| Encoding::for_label(c.as_bytes()));
            encoding.unwrap_or(WINDOWS_1252).decode(&bytes).0.into()
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn part(kind: &str, charset: &str, bytes: &[u8]) -> Value {
        json!({
            "mimeType": kind,
            "filename": "",
            "headers": [{"name": "content-type", "value": format!("{kind}; Charset=\"{charset}\"")}],
            "body": {"data": BASE64.encode(bytes)},
        })
    }

    fn read(part: &Value) -> Body {
        super::read(part, &|_| panic!("nothing to fetch")).unwrap()
    }

    #[test]
    fn the_best_form_is_shown_and_attached_files_are_left_out() {
        let html = part("text/html", "utf-8", b"<b>Hi</b>");
        let plain = part("text/plain", "utf-8", "สวัสดี".as_bytes());
        let both = json!({"mimeType": "multipart/alternative", "parts": [plain, html]});
        let mut file = part("text/plain", "utf-8", b"attached");
        file["filename"] = "notes.txt".into();
        let footer = part("text/plain", "utf-8", b"a <b> & c");
        let mail = json!({"mimeType": "multipart/mixed", "parts": [both, file, footer]});
        let mail = read(&mail);
        assert!(mail.html);
        let footer = r#"<div style="white-space: pre-wrap">a &lt;b> &amp; c</div>"#;
        assert_eq!(mail.text, format!("<b>Hi</b>\n\n{footer}"));

        let empty = part("text/html", "utf-8", b" \r\n");
        let invitation = part("text/calendar", "utf-8", b"BEGIN");
        let mail = json!({
            "mimeType": "multipart/alternative", "parts": [plain, empty, invitation],
        });
        let mail = read(&mail);
        assert_eq!((mail.html, mail.text.as_str()), (false, "สวัสดี"));
    }

    #[test]
    fn pictures_are_listed_with_what_the_text_calls_them() {
        let mail = json!({"mimeType": "multipart/related", "parts": [
            {
                "mimeType": "image/png", "filename": "logo.png", "body": {"attachmentId": "a1"},
                "headers": [{"name": "Content-Id", "value": " <logo@1> "}],
            },
            {"mimeType": "image/gif", "filename": "", "body": {"data": "_-8"}},
            {"mimeType": "application/pdf", "filename": "x.pdf", "body": {"attachmentId": "a2"}},
        ]});
        let [logo, small] = &read(&mail).pictures[..] else {
            panic!("two pictures")
        };
        assert_eq!(
            (logo.cid.as_str(), logo.name.as_str()),
            ("logo@1", "logo.png")
        );
        assert_eq!((logo.part.as_deref(), &logo.data), (Some("a1"), &None));
        assert_eq!(small.data.as_deref(), Some("data:image/gif;base64,/+8="));
    }

    #[test]
    fn files_are_listed_and_tell_which_are_pictures_of_the_text() {
        let picture = |id: &str, place: &str| {
            json!({
                "partId": id, "mimeType": "image/png", "filename": "p.png", "body": {"size": 5},
                "headers": [
                    {"name": "Content-ID", "value": "<p>"},
                    {"name": "Content-Disposition", "value": place},
                ],
            })
        };
        let pdf = json!({
            "partId": "1.2", "mimeType": "application/pdf", "filename": "x.pdf",
            "body": {"attachmentId": "a", "size": 7},
        });
        let inner = json!({"partId": "1", "parts": [picture("1.1", "INLINE; x"), pdf]});
        let mail = json!({"partId": "", "parts": [inner, picture("2", "attachment")]});
        let files = read(&mail).files;
        let files = files.iter();
        let files: Vec<_> = files
            .map(|f| (&*f.part, &*f.name, &*f.kind, f.size, f.in_text))
            .collect();
        let expected = [
            ("1.1", "p.png", "image/png", 5, true),
            ("1.2", "x.pdf", "application/pdf", 7, false),
            ("2", "p.png", "image/png", 5, false),
        ];
        assert_eq!(files, expected);
        assert_eq!(super::part(&mail, "1.2").unwrap()["filename"], "x.pdf");
        assert!(super::part(&mail, "3").is_none());
    }

    #[test]
    fn only_web_addresses_can_be_opened() {
        let open = |address| web_address(address);
        assert_eq!(
            open(" HTTPS://x.org/a b\"").unwrap(),
            "https://x.org/a%20b%22"
        );
        for address in [
            "javascript:alert(1)",
            "file:///c:/x.exe",
            "/x",
            "x.org",
            "mailto:a@b",
            "ms-settings:",
        ] {
            assert_eq!(open(address), None, "{address}");
        }
    }

    #[test]
    fn old_character_sets_are_read() {
        // Text in a declared set, UTF-8 whatever is declared, and an unknown set.
        let read = |charset, bytes| read(&part("text/plain", charset, bytes)).text;
        assert_eq!(read("tis-620", b"\xa1\xa2"), "กข");
        assert_eq!(read("iso-2022-jp", b"\x1b$B$\"\x1b(B"), "あ");
        assert_eq!(read("tis-620", "กข".as_bytes()), "กข");
        assert_eq!(read("none", b"caf\xe9"), "café");
    }

    #[test]
    fn large_text_is_fetched_and_damaged_text_is_reported() {
        let large = json!({"mimeType": "text/plain", "body": {"attachmentId": "big"}});
        let fetch = |id: &str| Ok(format!("fetched {id}").into_bytes());
        assert_eq!(super::read(&large, &fetch).unwrap().text, "fetched big");
        let damaged = json!({"mimeType": "text/plain", "body": {"data": "*"}});
        assert!(super::read(&damaged, &fetch).is_err());
    }

    #[test]
    fn the_words_of_html_are_found() {
        let html = "<!-- a > b --><STYLE>p{}</STYLE ><title>No</title><p>Hi&nbsp;<b>Mal\u{200b}i</b>,<br>\n  1 < 2 &amp;amp; 3</p>\
            <table><tr><td>Total</td><td>&#3647;812&#x2e;50</td></tr></table>สวัสดี &unknown; & <a href=\"x\">link</a><script>x()";
        let words = "Hi Mali,\n1 < 2 &amp; 3\nTotal ฿812.50\nสวัสดี &unknown; & link";
        assert_eq!(plain(html), words);
        assert_eq!(plain("a <b"), "a");
        assert_eq!(unescape("&#0;&#99999999;&กขค;&"), "\0&#99999999;&กขค;&");
    }
}
