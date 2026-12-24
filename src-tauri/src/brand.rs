//! The badge of a sender: whether the owner of its domain had its logo verified. This is BIMI with a
//! Verified Mark Certificate, for which Gmail shows its blue badge. Gmail does not tell programs, so
//! Mochi looks at the certificate itself.

use std::io::Read;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use flate2::read::GzDecoder;
use rustls_pki_types::pem::PemObject;
use rustls_pki_types::{CertificateDer, UnixTime};
use serde::Serialize;
use serde_json::Value;
use url::Url;
use webpki::{EndEntityCert, KeyUsage, anchor_from_trusted_cert};

use crate::web::Web;

/// Those on https://bimigroup.org/vmc-issuers/, from the websites of the issuers.
const ROOTS: [&[u8]; 5] = [
    include_bytes!("brand/digicert.pem"),
    include_bytes!("brand/globalsign.pem"),
    include_bytes!("brand/godaddy.pem"),
    include_bytes!("brand/ssl-ecc.pem"),
    include_bytes!("brand/ssl-rsa.pem"),
];
/// 1.3.6.1.5.5.7.3.31, the use of certificates for logos.
const LOGOS: &[u8] = &[0x2b, 6, 1, 5, 5, 7, 3, 31];
/// 1.3.6.1.4.1.53087.1.13, how the logo was verified, as it is in the certificate.
const MARK: &[u8] = &[6, 10, 0x2b, 6, 1, 4, 1, 0x83, 0x9e, 0x5f, 1, 13];
const SVG: &str = "data:image/svg+xml;base64,";
const MAX_LOGO: u64 = 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
pub struct Brand {
    pub domain: String,
    /// As a `data:` address. It comes from anyone, so show it only as a picture.
    pub logo: String,
}

/// The domain that owns the address in `from`, if Gmail found that the message is from there, and the
/// domain wants others refused. `results` is the first `Authentication-Results` of the message, the
/// one by Gmail.
pub fn domain(results: &str, from: &str) -> Option<String> {
    let results = results.to_lowercase();
    let results = results.strip_prefix("mx.google.com;")?;
    let (before, dmarc) = results.split_once("dmarc=")?;
    // Senders choose some of the words before it, so theirs must not pass for Gmail's.
    let quoted = before.matches('"').count() % 2 == 1;
    if quoted || !before.trim_end().ends_with(';') || dmarc.contains("dmarc=") {
        return None;
    }
    let dmarc = dmarc.split(';').next()?;
    let strict = dmarc.starts_with("pass (p=reject") || dmarc.starts_with("pass (p=quarantine");
    let domain = dmarc.split_once("header.from=")?.1.trim();
    let (_, shown) = from.trim().trim_end_matches('>').rsplit_once('@')?;
    if !strict || dmarc.contains("sp=none") || !shown.eq_ignore_ascii_case(domain) {
        return None;
    }
    psl::domain_str(domain).map(String::from)
}

/// Whether Gmail could not confirm that a message is from the address it shows. `results` is as in
/// [`domain`].
///
/// shortcut: without DMARC, a sender can hide this by writing “spf=pass” in its own address.
pub fn is_doubtful(results: &str) -> bool {
    let results = results.to_lowercase();
    let passed = ["spf=pass", "dkim=pass", "dmarc=pass"];
    results.starts_with("mx.google.com;")
        && (results.contains("dmarc=fail") || !passed.iter().any(|one| results.contains(one)))
}

/// None if the owner of `domain` has no verified logo.
///
/// Only the domain itself is asked, as one below it could be made for a single reader.
/// shortcut: a logo only for a domain below or with a selector is not found, add it if one is missed.
pub fn find(domain: &str, web: &Web) -> Result<Option<Brand>, String> {
    let name = format!("default._bimi.{domain}");
    let query = [("name", name.as_str()), ("type", "TXT")];
    let query = Url::parse_with_params("https://dns.google/resolve", query);
    let answer = web.get(query.map_err(|e| e.to_string())?.as_str())?;
    let answer: Value = serde_json::from_slice(&answer).map_err(|e| e.to_string())?;
    // Found, or known not to be there.
    if !matches!(answer["Status"].as_u64(), Some(0 | 3)) {
        return Err(format!("{name} could not be looked up"));
    }
    let Some(address) = certificate(&answer) else {
        return Ok(None);
    };
    let certificate = web.get(&address)?;
    let logo = logo(&certificate, domain, UnixTime::now());
    Ok(logo.map(|logo| Brand {
        domain: domain.into(),
        logo,
    }))
}

/// Where the certificate is, by the record of the domain.
fn certificate(answer: &Value) -> Option<String> {
    let answers = answer["Answer"].as_array()?.iter();
    let texts = answers.filter(|answer| answer["type"] == 16);
    let mut records = texts
        .filter_map(|answer| answer["data"].as_str())
        .filter(|text| text.starts_with("v=BIMI1"));
    let record = records.next()?;
    if records.next().is_some() {
        return None;
    }
    let address = record
        .split(';')
        .find_map(|tag| tag.trim().strip_prefix("a="))?;
    address.starts_with("https://").then(|| address.into())
}

/// The logo in a certificate, if one of the issuers verified that it belongs to the owner of `domain`.
///
/// shortcut: a certificate that was taken back counts until it expires, ask its issuer if that happens.
fn logo(pem: &[u8], domain: &str, now: UnixTime) -> Option<String> {
    let chain: Vec<_> = CertificateDer::pem_slice_iter(pem)
        .collect::<Result<_, _>>()
        .ok()?;
    let (first, others) = chain.split_first()?;
    let roots = ROOTS.map(|root| CertificateDer::from_pem_slice(root).unwrap());
    let anchors = roots
        .each_ref()
        .map(|root| anchor_from_trusted_cert(root).unwrap());
    let certificate = EndEntityCert::try_from(first).ok()?;
    let algorithms = webpki::ALL_VERIFICATION_ALGS;
    let usage = KeyUsage::required(LOGOS);
    certificate
        .verify_for_usage(algorithms, &anchors, others, now, usage, None, None)
        .ok()?;

    let selected = format!("default._bimi.{domain}");
    let mut names = certificate.valid_dns_names();
    if !names.any(|name| name.eq_ignore_ascii_case(domain) || name == selected) {
        return None;
    }
    // The others are those that nobody registered, for which Gmail shows no badge either.
    let subject = certificate.subject();
    let mark = &subject[find_in(subject, MARK)? + MARK.len()..];
    let mark = mark.get(2..2 + usize::from(*mark.get(1)?))?;
    if mark != b"Registered Mark" && mark != b"Government Mark" {
        return None;
    }

    // Before it are its type, that two bytes of length follow, and these.
    let at = find_in(first, SVG.as_bytes())?;
    let [0x16, 0x82, high, low] = *first.get(at.checked_sub(4)?..at)? else {
        return None;
    };
    let length = usize::from(u16::from_be_bytes([high, low]));
    let packed = BASE64_STANDARD
        .decode(first.get(at + SVG.len()..at + length)?)
        .ok()?;
    let mut svg = Vec::new();
    GzDecoder::new(&packed[..])
        .take(MAX_LOGO)
        .read_to_end(&mut svg)
        .ok()?;
    Some(format!("{SVG}{}", BASE64_STANDARD.encode(svg)))
}

fn find_in(all: &[u8], part: &[u8]) -> Option<usize> {
    all.windows(part.len()).position(|window| window == part)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use serde_json::json;

    use super::*;

    #[test]
    fn a_domain_counts_only_if_gmail_says_so() {
        let google = |end: &str| {
            format!(
                "mx.google.com;       dkim=pass header.i=@news.shop.co.uk header.s=s1 header.b=\"a/b=\";\
                 \r\n       spf=pass (google.com: domain of a@b.example designates 1.2.3.4 as permitted \
                 sender) smtp.mailfrom=a@b.example;       {end}"
            )
        };
        let from = "Shop <hi@News.shop.co.uk>";
        let pass = "dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=news.shop.co.uk";
        let shop = Some("shop.co.uk".to_string());
        assert_eq!(domain(&google(pass), from), shop);
        assert_eq!(domain(&google(&format!("{pass}; dara=pass")), from), shop);
        assert_eq!(
            domain(&google(&pass.replace("p=REJECT ", "p=QUARANTINE ")), from),
            shop
        );

        let refused = [
            google(""),
            google(&pass.replace("=pass", "=fail")),
            google(&pass.replace("(p=REJECT", "(p=NONE")),
            google(&pass.replace("sp=REJECT", "sp=NONE")),
            google(&pass.replace("news.shop.co.uk", "other.example")),
            // Not by Gmail.
            google(pass).replace("mx.google.com", "mx.evil.example"),
            // The address of the sender says so.
            format!("mx.google.com; spf=pass smtp.mailfrom=\"a; {pass}; b\"@evil.example"),
            format!("mx.google.com; spf=pass smtp.mailfrom={pass}"),
            google(&format!("{pass}; {}", pass.replace("=pass", "=fail"))),
        ];
        for results in refused {
            assert_eq!(domain(&results, from), None, "{results}");
        }
        // Everyone can get an address below these.
        let results = google(pass).replace("news.shop.co.uk", "github.io");
        assert_eq!(domain(&results, "a@github.io"), None);
    }

    #[test]
    fn a_sender_is_doubtful_if_gmail_could_not_confirm_it() {
        for (results, doubtful) in [
            (
                "mx.google.com; dkim=pass header.i=@a.example; spf=fail",
                false,
            ),
            (
                "mx.google.com; spf=pass smtp.mailfrom=b.example; dmarc=fail (p=NONE)",
                true,
            ),
            ("mx.google.com; spf=softfail smtp.mailfrom=b.example", true),
            // Not by Gmail, or sent by the user.
            ("mx.other.example; dmarc=fail", false),
            ("", false),
        ] {
            assert_eq!(is_doubtful(results), doubtful, "{results}");
        }
    }

    #[test]
    fn a_record_leads_to_one_certificate() {
        let answer = |texts: &[&str]| {
            let texts = texts.iter().map(|text| json!({"type": 16, "data": text}));
            json!({"Status": 0, "Answer": texts.collect::<Vec<_>>()})
        };
        let good = "v=BIMI1; l=https://a.example/l.svg; a=https://a.example/c.pem;";
        let found = certificate(&answer(&["v=spf1 -all", good]));
        assert_eq!(found.unwrap(), "https://a.example/c.pem");
        for bad in [
            &["v=BIMI1; l=https://a.example/l.svg"][..],
            &["v=BIMI1; l=; a=;"],
            &["v=BIMI1; a=http://a.example/c.pem"],
            &[good, good],
            &[],
        ] {
            assert_eq!(certificate(&answer(bad)), None, "{bad:?}");
        }
        assert_eq!(certificate(&json!({"Status": 3})), None);
    }

    /// With the public certificate of cnn.com, which ends on 1 September 2027.
    #[test]
    fn a_logo_counts_only_with_a_whole_certificate_for_the_domain() {
        let day = |days: u64| UnixTime::since_unix_epoch(Duration::from_secs(days * 86400));
        let (now, later) = (day(20_811), day(21_100));
        let pem = include_str!("brand/cnn.pem");
        let found = logo(pem.as_bytes(), "cnn.com", now).unwrap();
        let svg = BASE64_STANDARD.decode(found.strip_prefix(SVG).unwrap());
        let svg = String::from_utf8(svg.unwrap()).unwrap();
        assert!(svg.contains("<svg") && svg.trim_end().ends_with("</svg>"));

        assert_eq!(logo(pem.as_bytes(), "cnn.co", now), None);
        assert_eq!(logo(pem.as_bytes(), "evil-cnn.com", now), None);
        assert_eq!(logo(pem.as_bytes(), "cnn.com", later), None);
        assert_eq!(logo(b"", "cnn.com", now), None);
        // Without the issuer in between, and with one that the issuers do not know.
        let end = "-----END CERTIFICATE-----";
        let first = pem.split_inclusive(end).next().unwrap();
        assert_eq!(logo(first.as_bytes(), "cnn.com", now), None);
        // With another name in it.
        let mut der = CertificateDer::from_pem_slice(first.as_bytes())
            .unwrap()
            .to_vec();
        while let Some(at) = find_in(&der, b"cnn.com") {
            der[at..at + 7].copy_from_slice(b"bad.com");
        }
        let begin = "-----BEGIN CERTIFICATE-----";
        let forged = format!("{begin}\n{}\n{end}\n", BASE64_STANDARD.encode(der));
        let forged = pem.replacen(first, &forged, 1);
        assert_eq!(logo(forged.as_bytes(), "bad.com", now), None);
    }

    /// Asks the internet: `cargo test brands -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn brands_with_a_badge_are_found() {
        let web = Web::new(crate::gmail::tls(), Default::default());
        for (domain, badge) in [
            ("paypal.com", true),
            ("linkedin.com", true),
            ("apple.com", true),
            ("ebay.com", true),
            ("spotify.com", false),
            ("github.com", false),
        ] {
            let found = find(domain, &web).unwrap();
            println!(
                "{domain}: {:?}",
                found.as_ref().map(|brand| brand.logo.len())
            );
            assert_eq!(found.is_some(), badge, "{domain}");
        }
    }
}
