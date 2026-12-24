//! Writes a message in the form mail travels in (RFC 5322).

use base64::prelude::{BASE64_STANDARD, Engine};
use serde_json::Value;

use crate::email::header;
use crate::mail::{Draft, Error};

/// Gmail adds the date and the id. `original` is the message this one answers, if any.
pub fn write(from: &str, draft: &Draft, original: Option<&Value>) -> Result<String, Error> {
    let mut mail = format!("From: {from}\r\n");
    let mut nobody = true;
    for (name, list) in [("To", &draft.to), ("Cc", &draft.cc), ("Bcc", &draft.bcc)] {
        let addresses = addresses(list)?;
        if !addresses.is_empty() {
            nobody = false;
            mail += &format!("{name}: {}\r\n", addresses.join(",\r\n "));
        }
    }
    if nobody {
        return Err(Error::Failed("Add someone to send this to.".into()));
    }
    mail += &format!("Subject: {}\r\n", words(&draft.subject));
    if let Some(original) = original {
        // From the sender, so only what looks like an id goes in.
        let ids = |name| {
            let ids = header(original, name).split_whitespace();
            ids.filter(|id| id.starts_with('<') && id.ends_with('>') && plain(id) && id.len() < 900)
        };
        if let Some(id) = ids("Message-ID").next() {
            let all: Vec<_> = ids("References").filter(|other| *other != id).collect();
            let all = [all, vec![id]].concat().join("\r\n ");
            mail += &format!("In-Reply-To: {id}\r\nReferences: {all}\r\n");
        }
    }
    mail += "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\
             Content-Transfer-Encoding: base64\r\n\r\n";
    let text = draft.text.replace("\r\n", "\n").replace('\n', "\r\n");
    for line in BASE64_STANDARD.encode(text).as_bytes().chunks(76) {
        mail.extend(line.iter().map(|byte| char::from(*byte)));
        mail += "\r\n";
    }
    Ok(mail)
}

/// Each address in a list such as `Mali <mali@example.com>, b@example.com`, ready for a header.
fn addresses(list: &str) -> Result<Vec<String>, Error> {
    let (mut all, mut name, mut address) = (Vec::new(), String::new(), None::<String>);
    let (mut quoted, mut chars) = (false, list.chars());
    loop {
        let c = chars.next();
        match c {
            Some('"') => quoted = !quoted,
            Some('\\') if quoted => name.extend(chars.next()),
            Some('<') if !quoted && address.is_none() => address = Some(String::new()),
            Some(',') | None if !quoted || c.is_none() => {
                let whole = std::mem::take(&mut name);
                let (name, address) = match address.take() {
                    Some(address) => (whole.trim(), address),
                    None => ("", whole.clone()),
                };
                let address = address.trim().trim_end_matches('>');
                if name.is_empty() && address.is_empty() {
                    // Such as after a comma at the end.
                } else if !is_address(address) {
                    let shown = if address.is_empty() { name } else { address };
                    return Err(Error::Failed(format!("“{shown}” is not an email address.")));
                } else if name.is_empty() {
                    all.push(address.into());
                } else {
                    all.push(format!("{} <{address}>", phrase(name)));
                }
                if c.is_none() {
                    return Ok(all);
                }
            }
            Some(c) => address.as_mut().unwrap_or(&mut name).push(c),
            None => unreachable!("the end is handled above"),
        }
    }
}

/// Gmail has the last word: this keeps out typing mistakes, and what would break the header.
fn is_address(address: &str) -> bool {
    let Some((user, host)) = address.rsplit_once('@') else {
        return false;
    };
    let odd = |c| r#"<>()[]:;,\"@"#.contains(c);
    let host_parts = host.split('.').count() > 1 && host.split('.').all(|part| !part.is_empty());
    !user.is_empty() && host_parts && plain(address) && !user.contains(odd) && !host.contains(odd)
}

/// Whether it is all visible ASCII, without spaces.
fn plain(text: &str) -> bool {
    text.chars().all(|c| c.is_ascii_graphic())
}

/// A name in front of an address.
fn phrase(name: &str) -> String {
    let words = words(name);
    if words != name {
        return words;
    }
    format!("\"{}\"", name.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Text for a header, which holds only short lines of ASCII: anything else is encoded (RFC 2047).
fn words(text: &str) -> String {
    let text = text.replace(|c: char| c.is_control(), " ");
    let simple = |c: char| c == ' ' || c.is_ascii_graphic();
    if text.len() <= 200 && text.chars().all(simple) && !text.contains("=?") {
        return text;
    }
    let mut pieces = vec![String::new()];
    for c in text.chars() {
        // A word may have 75 characters, and never holds a part of a character.
        if pieces.last().unwrap().len() + c.len_utf8() > 45 {
            pieces.push(String::new());
        }
        pieces.last_mut().unwrap().push(c);
    }
    let words = pieces
        .iter()
        .map(|piece| format!("=?utf-8?B?{}?=", BASE64_STANDARD.encode(piece)));
    words.collect::<Vec<_>>().join("\r\n ")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn draft(to: &str, subject: &str, text: &str) -> Draft {
        Draft {
            to: to.into(),
            subject: subject.into(),
            text: text.into(),
            ..Default::default()
        }
    }

    fn decoded(words: &str) -> String {
        let words = words.split("\r\n ").map(|word| {
            assert!(word.len() <= 75);
            let word = word.strip_prefix("=?utf-8?B?").unwrap();
            let bytes = BASE64_STANDARD.decode(word.strip_suffix("?=").unwrap());
            String::from_utf8(bytes.unwrap()).unwrap()
        });
        words.collect()
    }

    #[test]
    fn a_message_has_its_headers_and_text() {
        let mut draft = draft("Mali <mali@example.com>, b@x.org,", "Hi", "สวัสดี\nMe");
        draft.bcc = "c@x.org".into();
        let mail = write("me@x.org", &draft, None).unwrap();
        let (head, text) = mail.split_once("\r\n\r\n").unwrap();
        let expected = "From: me@x.org\r\nTo: \"Mali\" <mali@example.com>,\r\n b@x.org\r\n\
                        Bcc: c@x.org\r\nSubject: Hi\r\nMIME-Version: 1.0\r\n";
        assert!(head.starts_with(expected), "{head}");
        let text = BASE64_STANDARD.decode(text.replace("\r\n", "")).unwrap();
        assert_eq!(String::from_utf8(text).unwrap(), "สวัสดี\r\nMe");

        let long = write(
            "me@x.org",
            &self::draft("a@x.org", "", &"ก".repeat(999)),
            None,
        );
        assert!(long.unwrap().split("\r\n").all(|line| line.len() <= 76));
    }

    #[test]
    fn a_reply_names_what_it_answers() {
        let original = json!({"headers": [
            {"name": "Message-Id", "value": "<3@x>"},
            {"name": "references", "value": "<1@x>\r\n <2@x> Bcc:evil@x.org <é@x>"},
        ]});
        let mail = write("me@x.org", &draft("a@x.org", "Re: Hi", ""), Some(&original)).unwrap();
        assert!(
            mail.contains(
                "\r\nIn-Reply-To: <3@x>\r\nReferences: <1@x>\r\n <2@x>\r\n <3@x>\r\nMIME"
            )
        );
        assert!(!mail.contains("evil"));
    }

    #[test]
    fn other_scripts_are_encoded_and_nothing_adds_a_header() {
        let subject = "ไปเชียงใหม่กันไหม ".repeat(9);
        assert_eq!(decoded(&words(&subject)), subject);
        assert_eq!(decoded(&words("=?utf-8?B?eA==?=")), "=?utf-8?B?eA==?=");
        assert_eq!(words("Hi\r\nBcc: evil@x.org"), "Hi  Bcc: evil@x.org");
        let mali = addresses("\"มะลิ, S\" <m@x.org>").unwrap();
        assert_eq!(
            decoded(mali[0].strip_suffix(" <m@x.org>").unwrap()),
            "มะลิ, S"
        );
        let quoted = addresses(r#""S, \"M\"" <m@x.org>"#).unwrap();
        assert_eq!(quoted, [r#""S, \"M\"" <m@x.org>"#]);
    }

    #[test]
    fn wrong_addresses_are_named() {
        for wrong in [
            "mali",
            "a b@x.org",
            "a@x",
            "a@x.org\r\nBcc: b@x.org",
            "@x.org",
            "a@b@x.org",
        ] {
            let error = write(
                "me@x.org",
                &draft(&format!("ok@x.org, {wrong}"), "", ""),
                None,
            );
            assert!(error.unwrap_err().to_string().contains(wrong), "{wrong}");
        }
        assert!(
            addresses("Mali <>")
                .unwrap_err()
                .to_string()
                .contains("Mali")
        );
        assert!(write("me@x.org", &draft(" , ", "", ""), None).is_err());
    }
}
