//! The phone's side: one connection to a computer at a time.

use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{ring, verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::{Deserialize, Serialize};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_rustls::TlsConnector;

use super::*;

/// A computer this phone was allowed to control.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Computer {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    /// Fingerprint of its certificate.
    pub cert: String,
    pub token: String,
}

/// What the page hears, in order.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Event {
    /// Compare these digits with the computer.
    Code {
        code: String,
    },
    Connected {
        id: String,
        name: String,
    },
    State(Playing),
    Queue {
        items: Vec<Item>,
    },
    /// The end; `why` is one of: unreachable, changed, refused, busy, lost.
    Closed {
        why: &'static str,
    },
}

/// Accepts any certificate and leaves its fingerprint: the caller compares it
/// with the remembered one, or the person compares the digits made from it.
#[derive(Debug)]
struct Seen {
    provider: Arc<CryptoProvider>,
    print: Mutex<String>,
}

impl ServerCertVerifier for Seen {
    fn verify_server_cert(
        &self,
        cert: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        *self.print.lock().unwrap_or_else(|e| e.into_inner()) = sha(cert);
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::Error::General("TLS 1.3 only".into()))
    }
    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        let known = &self.provider.signature_verification_algorithms;
        verify_tls13_signature(message, cert, dss, known)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// Connects, pairs when `known` is `None`, and runs until the end. `save` gets
/// the computer to remember, also when its address has changed.
pub async fn run(
    host: IpAddr,
    port: u16,
    my_name: String,
    known: Option<Computer>,
    mut commands: mpsc::Receiver<Cmd>,
    save: impl Fn(Computer) + Send,
    tell: impl Fn(Event) + Send,
) {
    let why = talk(host, port, my_name, known, &mut commands, &save, &tell).await;
    tell(Event::Closed { why });
}

async fn talk(
    host: IpAddr,
    port: u16,
    my_name: String,
    known: Option<Computer>,
    commands: &mut mpsc::Receiver<Cmd>,
    save: &(impl Fn(Computer) + Send),
    tell: &(impl Fn(Event) + Send),
) -> &'static str {
    if !is_local(host) {
        return "unreachable";
    }
    let provider = Arc::new(ring::default_provider());
    let seen = Arc::new(Seen {
        provider: provider.clone(),
        print: Mutex::default(),
    });
    let Ok(config) = rustls::ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
    else {
        return "unreachable";
    };
    let config = config
        .dangerous()
        .with_custom_certificate_verifier(seen.clone())
        .with_no_client_auth();
    let limit = Duration::from_secs(6);
    let Ok(Ok(tcp)) = tokio::time::timeout(limit, TcpStream::connect((host, port))).await else {
        return "unreachable";
    };
    let _ = tcp.set_nodelay(true);
    let tls = TlsConnector::from(Arc::new(config)).connect(ServerName::from(host), tcp);
    let Ok(Ok(tls)) = tokio::time::timeout(limit, tls).await else {
        return "unreachable";
    };
    let cert = seen.print.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let (r, mut w) = tokio::io::split(tls);
    let mut lines = Lines::new(r, 1 << 20);

    // The token goes only to the computer that gave it.
    if known.as_ref().is_some_and(|k| k.cert != cert) {
        return "changed";
    }
    let mut token = known.map(|k| k.token);
    let mine = secret();
    let hello = match &token {
        Some(token) => FromPhone::Hello {
            token: token.clone(),
        },
        None => FromPhone::Pair {
            name: my_name,
            commit: sha(mine.as_bytes()),
        },
    };
    if send(&mut w, &hello).await.is_err() {
        return "lost";
    }

    let mut ping = tokio::time::interval(PING);
    // The person at the computer has two minutes to answer.
    let mut until = tokio::time::Instant::now() + limit;
    loop {
        tokio::select! {
            _ = tokio::time::sleep_until(until) => return "lost",
            _ = ping.tick() => {
                // Not between the first message and the reveal: the computer
                // expects them one after another.
                if token.is_some() && send(&mut w, &FromPhone::Ping).await.is_err() {
                    return "lost";
                }
            }
            cmd = commands.recv() => match cmd {
                Some(cmd) => if send(&mut w, &FromPhone::Cmd { cmd }).await.is_err() {
                    return "lost";
                },
                None => return "closed",
            },
            msg = lines.next::<FromComputer>() => {
                let waiting = matches!(msg, Some(FromComputer::Nonce { .. }));
                until = tokio::time::Instant::now()
                    + if waiting { Duration::from_secs(130) } else { LOST };
                match msg {
                    None => return "lost",
                    Some(FromComputer::Nonce { nonce }) => {
                        let reveal = FromPhone::Reveal { nonce: mine.clone() };
                        if send(&mut w, &reveal).await.is_err() {
                            return "lost";
                        }
                        tell(Event::Code { code: code(&cert, &mine, &nonce) });
                    }
                    Some(FromComputer::Paired { token: new }) => token = Some(new),
                    Some(FromComputer::Refused) => return "refused",
                    Some(FromComputer::Busy) => return "busy",
                    Some(FromComputer::Welcome { id, name }) => {
                        let Some(token) = token.clone() else { return "lost" };
                        let name = clean_name(&name);
                        save(Computer {
                            id: id.clone(),
                            name: name.clone(),
                            host: host.to_string(),
                            port,
                            cert: cert.clone(),
                            token,
                        });
                        tell(Event::Connected { id, name });
                    }
                    Some(FromComputer::State(s)) => tell(Event::State(s)),
                    Some(FromComputer::Queue { items }) => tell(Event::Queue { items }),
                    Some(FromComputer::Ping) => {}
                }
            }
        }
    }
}
