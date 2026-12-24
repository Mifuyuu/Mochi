//! Fetching the pictures that messages show from the web. Their addresses come from anyone, so
//! the window does not load them itself.

use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;
use ureq::config::Config;
use ureq::http::Uri;
use ureq::tls::TlsConfig;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};
use ureq::{Agent, Error};

const MAX_FILE: u64 = 20 * 1024 * 1024;

/// Fetches pictures from the web, without cookies or anything about the user. Senders see the
/// user's address on the internet, unless there is a [`Proxy`].
pub struct Web {
    agent: Agent,
    proxy: PathBuf,
}

/// The user's own Worker at Cloudflare, which fetches the pictures instead. Its code is in
/// `worker/`, and `npm run worker` writes the file.
#[derive(Deserialize)]
struct Proxy {
    address: String,
    key: String,
}

impl Proxy {
    /// A file that cannot be used is a problem: going on without it would show senders the
    /// user's address unnoticed.
    fn load(path: &Path) -> Result<Option<Proxy>, String> {
        let problem = |e: String| format!("{} cannot be used: {e}", path.display());
        let text = match std::fs::read_to_string(path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            text => text.map_err(|e| problem(e.to_string()))?,
        };
        let proxy: Proxy = serde_json::from_str(&text).map_err(|e| problem(e.to_string()))?;
        if !proxy.address.starts_with("https://") {
            return Err(problem("the address must start with https://".into()));
        }
        Ok(Some(proxy))
    }
}

impl Web {
    /// `proxy` is the file of the [`Proxy`], if there is one.
    pub fn new(tls: TlsConfig, proxy: PathBuf) -> Web {
        Web::with(tls, proxy, Public)
    }

    fn with(tls: TlsConfig, proxy: PathBuf, resolver: impl Resolver) -> Web {
        let config = Agent::config_builder()
            .tls_config(tls)
            .timeout_global(Some(Duration::from_secs(20)))
            .max_redirects(5)
            // Some servers refuse programs they do not know.
            .user_agent("Mozilla/5.0")
            .build();
        let agent = Agent::with_parts(config, DefaultConnector::default(), resolver);
        Web { agent, proxy }
    }

    pub fn get(&self, address: &str) -> Result<Vec<u8>, String> {
        let proxy = Proxy::load(&self.proxy)?;
        self.fetch(address, proxy.as_ref())
            .map_err(|e| e.to_string())
    }

    fn fetch(&self, address: &str, proxy: Option<&Proxy>) -> Result<Vec<u8>, Error> {
        let request = match proxy {
            None => self.agent.get(address),
            Some(Proxy { address: at, key }) => (self.agent.get(at))
                .header("Authorization", format!("Bearer {key}"))
                .header("X-Picture", address),
        };
        let mut answer = request.call()?;
        answer
            .body_mut()
            .with_config()
            .limit(MAX_FILE)
            .read_to_vec()
    }
}

/// Finds only addresses on the internet. Otherwise a message could reach the router or other
/// devices around the user.
#[derive(Debug)]
struct Public;

impl Resolver for Public {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, Error> {
        let found = DefaultResolver::default().resolve(uri, config, timeout)?;
        let mut public = self.empty();
        for address in found.iter().filter(|a| is_public(a.ip())) {
            public.push(*address);
        }
        if public.is_empty() {
            return Err(Error::HostNotFound);
        }
        Ok(public)
    }
}

fn is_public(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_multicast()
                || ip.is_broadcast()
                || a == 0
                || (a == 100 && (64..128).contains(&b)))
        }
        IpAddr::V6(ip) => match ip.to_ipv4_mapped() {
            Some(ip) => is_public(ip.into()),
            None => {
                !(ip.is_loopback()
                    || ip.is_unspecified()
                    || ip.is_multicast()
                    || ip.is_unique_local()
                    || ip.is_unicast_link_local())
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    use super::*;

    #[test]
    fn devices_near_the_user_cannot_be_reached() {
        for address in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.1.1",
            "172.16.0.1",
            "169.254.169.254",
            "0.0.0.0",
            "100.64.0.1",
            "::1",
            "::",
            "fe80::1",
            "fd00::1",
            "::ffff:192.168.1.1",
            "ff02::1",
        ] {
            assert!(!is_public(address.parse().unwrap()), "{address}");
        }
        for address in ["8.8.8.8", "172.32.0.1", "2606:4700::1111"] {
            assert!(is_public(address.parse().unwrap()), "{address}");
        }

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut request = [0; 2048];
                let length = stream.read(&mut request).unwrap();
                let request = String::from_utf8_lossy(&request[..length]).to_lowercase();
                for private in ["cookie", "referer", "authorization", "mochi"] {
                    assert!(!request.contains(private), "{request}");
                }
                let answer = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
                stream.write_all(answer.as_bytes()).unwrap();
            }
        });
        for host in ["127.0.0.1", "localhost"] {
            let address = format!("http://{host}:{port}/x.png");
            let refused = Web::new(TlsConfig::default(), PathBuf::new()).fetch(&address, None);
            assert!(matches!(refused, Err(Error::HostNotFound)), "{refused:?}");
        }
        // The server does answer.
        let open = Web::with(
            TlsConfig::default(),
            PathBuf::new(),
            DefaultResolver::default(),
        );
        let address = format!("http://127.0.0.1:{port}/x.png");
        assert_eq!(open.fetch(&address, None).unwrap(), b"ok");
    }

    #[test]
    fn with_a_proxy_nothing_else_is_asked() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy = Proxy {
            address: format!("http://{}/", listener.local_addr().unwrap()),
            key: "k".into(),
        };
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 2048];
            let length = stream.read(&mut request).unwrap();
            let answer = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
            stream.write_all(answer.as_bytes()).unwrap();
            String::from_utf8_lossy(&request[..length]).to_lowercase()
        });
        let tls = TlsConfig::default();
        let web = Web::with(tls, PathBuf::new(), DefaultResolver::default());
        let picture = web.fetch("https://picture.invalid/a.png", Some(&proxy));
        assert_eq!(picture.unwrap(), b"ok");
        let request = server.join().unwrap();
        assert!(request.contains("authorization: bearer k\r\n"));
        assert!(request.contains("x-picture: https://picture.invalid/a.png\r\n"));
    }

    #[test]
    fn a_damaged_proxy_file_stops_pictures() {
        let file = std::env::temp_dir().join(format!("mochi-proxy-{}.json", std::process::id()));
        let load = |text| {
            std::fs::write(&file, text).unwrap();
            Proxy::load(&file)
        };
        let good = r#"{"address": "https://a.workers.dev", "key": "k"}"#;
        assert_eq!(load(good).ok().unwrap().unwrap().key, "k");
        for bad in [
            "",
            "{}",
            r#"{"address": "http://a.workers.dev", "key": "k"}"#,
        ] {
            assert!(load(bad).is_err(), "{bad}");
        }
        assert!(
            Web::new(TlsConfig::default(), file.clone())
                .get("https://x.invalid")
                .unwrap_err()
                .contains("cannot be used")
        );
        std::fs::remove_file(&file).unwrap();
        assert!(Proxy::load(&file).is_ok_and(|proxy| proxy.is_none()));
    }
}
