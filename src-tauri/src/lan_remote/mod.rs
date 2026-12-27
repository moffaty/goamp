//! Controlling GOAMP on a computer from GOAMP on a phone in the same network.
//!
//! The computer ([`server`]) listens only while "Control from a phone" is on;
//! the phone is [`client`]. They exchange lines of JSON over TLS 1.3. The
//! computer's certificate is self-signed, and the phone remembers it.
//!
//! Pairing: both sides show the same six digits, made from the certificate the
//! phone sees and a random number from each side. The phone commits to its
//! number before it learns the computer's, so somebody in between cannot pick
//! numbers that make the digits match. The person at the computer compares
//! them and allows the phone, which gets a random token for later.
//!
//! A phone can send only what [`Cmd`] lists: no addresses, paths or text.

use std::net::IpAddr;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

#[cfg(any(mobile, test))]
pub mod client;
#[cfg(any(desktop, test))]
pub mod server;

/// Tried first, so that a typed address and a firewall rule stay valid.
pub const PORT: u16 = 47474;
const PING: Duration = Duration::from_secs(5);
/// Silence after which the other side counts as gone.
const LOST: Duration = Duration::from_secs(15);
const WRITE_LIMIT: Duration = Duration::from_secs(10);

/// Everything a phone can ask for.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "c",
    content = "v",
    rename_all = "lowercase",
    deny_unknown_fields
)]
pub enum Cmd {
    Play,
    Pause,
    Next,
    Prev,
    Shuffle,
    Repeat,
    /// Seconds from the start.
    Seek(f64),
    /// 0 to 100.
    Volume(u8),
    /// An entry of the queue, by the number the computer gave it.
    Item(u32),
}

impl Cmd {
    pub fn valid(&self) -> bool {
        match self {
            Cmd::Seek(s) => s.is_finite() && *s >= 0.0,
            Cmd::Volume(v) => *v <= 100,
            _ => true,
        }
    }
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "t", rename_all = "lowercase", deny_unknown_fields)]
enum FromPhone {
    Hello { token: String },
    Pair { name: String, commit: String },
    Reveal { nonce: String },
    Cmd { cmd: Cmd },
    Ping,
}

/// What plays on the computer.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Playing {
    pub title: String,
    pub artist: String,
    pub length: f64,
    pub position: f64,
    pub playing: bool,
    pub volume: u8,
    pub shuffle: bool,
    pub repeat: bool,
    pub current: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub id: u32,
    /// The line to show.
    pub title: String,
    /// What the phone needs to play it itself. `source` is empty for files on
    /// the computer: their paths stay there.
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub length: f64,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub source_id: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "t", rename_all = "lowercase")]
enum FromComputer {
    Nonce {
        nonce: String,
    },
    /// Allowed. The token is for the next times.
    Paired {
        token: String,
    },
    /// Not allowed, or no longer.
    Refused,
    /// Another phone is being paired, or one has just been refused.
    Busy,
    Welcome {
        id: String,
        name: String,
    },
    State(Playing),
    Queue {
        items: Vec<Item>,
    },
    Ping,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(any(desktop, test))]
fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.is_ascii() || !s.len().is_multiple_of(2) {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok())
        .collect()
}

fn sha(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

fn secret() -> String {
    hex(&rand::random::<[u8; 32]>())
}

/// The six digits both sides show.
fn code(cert: &str, phone: &str, computer: &str) -> String {
    let d = Sha256::digest(format!("goamp-remote-1|{cert}|{phone}|{computer}"));
    let n = u32::from_be_bytes([d[0], d[1], d[2], d[3]]) % 1_000_000;
    format!("{n:06}")
}

/// Home and office networks only.
fn is_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_link_local() || v4.is_loopback(),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_local(IpAddr::V4(v4)),
            None => {
                v6.is_loopback()
                    || (v6.segments()[0] & 0xfe00) == 0xfc00
                    || (v6.segments()[0] & 0xffc0) == 0xfe80
            }
        },
    }
}

/// A name from the other side, safe to show in one line.
fn clean_name(name: &str) -> String {
    let s: String = name.chars().filter(|c| !c.is_control()).take(40).collect();
    let s = s.trim().to_string();
    if s.is_empty() {
        "?".into()
    } else {
        s
    }
}

/// Lines from the other side, read by a task of their own. Ends when the
/// connection does, or at a line longer than `limit`.
struct Lines {
    rx: mpsc::Receiver<String>,
    task: tokio::task::JoinHandle<()>,
}

impl Lines {
    fn new(r: impl AsyncRead + Unpin + Send + 'static, limit: usize) -> Self {
        let (tx, rx) = mpsc::channel(16);
        let task = tokio::spawn(async move {
            let mut r = BufReader::new(r);
            loop {
                let mut line = Vec::new();
                let got = (&mut r)
                    .take(limit as u64)
                    .read_until(b'\n', &mut line)
                    .await;
                if got.is_err() || line.pop() != Some(b'\n') {
                    return;
                }
                let Ok(line) = String::from_utf8(line) else {
                    return;
                };
                if tx.send(line).await.is_err() {
                    return;
                }
            }
        });
        Self { rx, task }
    }

    async fn next<T: serde::de::DeserializeOwned>(&mut self) -> Option<T> {
        serde_json::from_str(&self.rx.recv().await?).ok()
    }
}

impl Drop for Lines {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn send(w: &mut (impl AsyncWrite + Unpin), msg: &impl Serialize) -> std::io::Result<()> {
    let mut line = serde_json::to_vec(msg)?;
    line.push(b'\n');
    tokio::time::timeout(WRITE_LIMIT, async {
        w.write_all(&line).await?;
        w.flush().await
    })
    .await?
}

#[cfg(test)]
mod tests;
