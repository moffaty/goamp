//! The computer's side: listens, pairs phones, passes their commands to the
//! page and tells them what plays.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer};
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWrite;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, oneshot, watch, Semaphore};
use tokio_rustls::TlsAcceptor;

use super::*;

const MAX_PHONES: usize = 8;
const MAX_CONNECTIONS: usize = 8;
const ASK_LIMIT: Duration = Duration::from_secs(120);
/// Nobody can keep the question on the screen by asking again and again.
const AFTER_REFUSAL: Duration = Duration::from_secs(30);

/// A phone that was allowed once. The token itself is only on the phone.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Phone {
    pub id: String,
    pub name: String,
    hash: String,
}

/// The certificate and the names the computer is known by.
#[derive(Serialize, Deserialize, Clone)]
pub struct Identity {
    pub id: String,
    cert: String,
    key: String,
}

impl Identity {
    pub fn new() -> Result<Self, String> {
        let made = rcgen::generate_simple_self_signed(vec!["goamp.local".to_string()])
            .map_err(|e| e.to_string())?;
        Ok(Self {
            id: hex(&rand::random::<[u8; 8]>()),
            cert: hex(made.cert.der()),
            key: hex(&made.key_pair.serialize_der()),
        })
    }

    fn tls(&self) -> Result<(TlsAcceptor, String), String> {
        let cert = unhex(&self.cert).ok_or("bad certificate")?;
        let key = unhex(&self.key).ok_or("bad key")?;
        let print = sha(&cert);
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(cert)],
            PrivatePkcs8KeyDer::from(key).into(),
        )
        .map_err(|e| e.to_string())?;
        Ok((TlsAcceptor::from(Arc::new(config)), print))
    }
}

/// What the server needs from the app around it.
pub trait Host: Send + Sync + 'static {
    fn phones(&self) -> Vec<Phone>;
    fn save_phones(&self, phones: Vec<Phone>);
    /// Shows the question; the answer comes to [`Hub::answer`].
    fn ask(&self, id: u32, name: &str, code: &str);
    /// The question is over without an answer.
    fn ask_over(&self, id: u32);
    fn command(&self, cmd: Cmd);
    /// The names of the phones connected now.
    fn connected(&self, names: Vec<String>);
}

pub struct Hub {
    state: watch::Sender<Playing>,
    queue: watch::Sender<Vec<Item>>,
    /// Ends the connections of one phone, or of all with `None`.
    kick: broadcast::Sender<Option<String>>,
    asks: Mutex<HashMap<u32, oneshot::Sender<bool>>>,
    pairing: Semaphore,
    refused: Mutex<Option<Instant>>,
    /// Connection number, phone id, phone name.
    live: Mutex<Vec<(u32, String, String)>>,
    running: Mutex<Option<(tokio::task::JoinHandle<()>, u16)>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Default for Hub {
    fn default() -> Self {
        Self {
            state: watch::channel(Playing::default()).0,
            queue: watch::channel(Vec::new()).0,
            kick: broadcast::channel(16).0,
            asks: Mutex::default(),
            pairing: Semaphore::new(1),
            refused: Mutex::default(),
            live: Mutex::default(),
            running: Mutex::default(),
        }
    }
}

impl Hub {
    /// Starts listening and returns the port. The same port when running.
    pub async fn start(
        self: &Arc<Self>,
        host: Arc<dyn Host>,
        me: &Identity,
        name: String,
        port: u16,
    ) -> Result<u16, String> {
        if let Some(port) = self.port() {
            return Ok(port);
        }
        let (tls, print) = me.tls()?;
        let listener = match TcpListener::bind(("0.0.0.0", port)).await {
            Ok(l) => l,
            Err(_) => TcpListener::bind(("0.0.0.0", 0))
                .await
                .map_err(|e| e.to_string())?,
        };
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let ctx = Arc::new(Ctx {
            hub: self.clone(),
            host,
            tls,
            print,
            id: me.id.clone(),
            name,
        });
        let task = tokio::spawn(async move {
            let room = Arc::new(Semaphore::new(MAX_CONNECTIONS));
            loop {
                let Ok((stream, from)) = listener.accept().await else {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    continue;
                };
                let Ok(seat) = room.clone().try_acquire_owned() else {
                    continue;
                };
                if !is_local(from.ip()) {
                    continue;
                }
                let ctx = ctx.clone();
                tokio::spawn(async move {
                    let _ = ctx.serve(stream, from).await;
                    drop(seat);
                });
            }
        });
        *lock(&self.running) = Some((task, port));
        Ok(port)
    }

    pub fn stop(&self) {
        if let Some((task, _)) = lock(&self.running).take() {
            task.abort();
        }
        lock(&self.asks).clear();
        self.disconnect(None);
    }

    pub fn port(&self) -> Option<u16> {
        lock(&self.running).as_ref().map(|r| r.1)
    }

    pub fn disconnect(&self, phone: Option<String>) {
        let _ = self.kick.send(phone);
    }

    pub fn answer(&self, id: u32, allow: bool) {
        if let Some(tx) = lock(&self.asks).remove(&id) {
            let _ = tx.send(allow);
        }
    }

    pub fn is_connected(&self, phone: &str) -> bool {
        lock(&self.live).iter().any(|l| l.1 == phone)
    }

    pub fn set_state(&self, now: Playing) {
        self.state.send_replace(now);
    }

    pub fn set_queue(&self, items: Vec<Item>) {
        self.queue.send_replace(items);
    }
}

struct Ctx {
    hub: Arc<Hub>,
    host: Arc<dyn Host>,
    tls: TlsAcceptor,
    print: String,
    id: String,
    name: String,
}

/// Keeps the list of connected phones right however a connection ends.
struct Live<'a>(&'a Ctx, u32);

impl Drop for Live<'_> {
    fn drop(&mut self) {
        lock(&self.0.hub.live).retain(|l| l.0 != self.1);
        self.0.tell_connected();
    }
}

impl Ctx {
    fn tell_connected(&self) {
        let names = lock(&self.hub.live).iter().map(|l| l.2.clone()).collect();
        self.host.connected(names);
    }

    async fn serve(&self, stream: TcpStream, _from: SocketAddr) -> std::io::Result<()> {
        // Before the token is checked, so that a phone removed meanwhile
        // cannot slip through.
        let mut kick = self.hub.kick.subscribe();
        let _ = stream.set_nodelay(true);
        let first = Duration::from_secs(10);
        let tls = tokio::time::timeout(first, self.tls.accept(stream)).await??;
        let (r, mut w) = tokio::io::split(tls);
        let mut lines = Lines::new(r, 4096);
        let phone = match tokio::time::timeout(first, lines.next::<FromPhone>()).await? {
            Some(FromPhone::Hello { token }) => {
                let hash = sha(token.as_bytes());
                self.host.phones().into_iter().find(|p| p.hash == hash)
            }
            Some(FromPhone::Pair { name, commit }) => {
                self.pair(&mut lines, &mut w, &mut kick, clean_name(&name), commit)
                    .await?
            }
            _ => return Ok(()),
        };
        let Some(phone) = phone else {
            return send(&mut w, &FromComputer::Refused).await;
        };

        let n = rand::random();
        lock(&self.hub.live).push((n, phone.id.clone(), phone.name.clone()));
        let _live = Live(self, n);
        self.tell_connected();

        send(
            &mut w,
            &FromComputer::Welcome {
                id: self.id.clone(),
                name: self.name.clone(),
            },
        )
        .await?;
        let mut state = self.hub.state.subscribe();
        let mut queue = self.hub.queue.subscribe();
        state.mark_changed();
        queue.mark_changed();
        let mut ping = tokio::time::interval(PING);
        let mut heard = tokio::time::Instant::now();
        loop {
            tokio::select! {
                k = kick.recv() => match k {
                    Ok(Some(id)) if id != phone.id => {}
                    _ => return send(&mut w, &FromComputer::Refused).await,
                },
                Ok(()) = state.changed() => {
                    let now = state.borrow_and_update().clone();
                    send(&mut w, &FromComputer::State(now)).await?;
                }
                Ok(()) = queue.changed() => {
                    let items = queue.borrow_and_update().clone();
                    send(&mut w, &FromComputer::Queue { items }).await?;
                }
                _ = ping.tick() => send(&mut w, &FromComputer::Ping).await?,
                _ = tokio::time::sleep_until(heard + LOST) => return Ok(()),
                line = lines.next::<FromPhone>() => match line {
                    Some(FromPhone::Ping) => heard = tokio::time::Instant::now(),
                    Some(FromPhone::Cmd { cmd }) if cmd.valid() => {
                        heard = tokio::time::Instant::now();
                        self.host.command(cmd);
                        // At most 50 a second.
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                    _ => return Ok(()),
                },
            }
        }
    }

    /// Asks the person at the computer. `Ok(None)`: not allowed.
    async fn pair(
        &self,
        lines: &mut Lines,
        w: &mut (impl AsyncWrite + Unpin),
        kick: &mut broadcast::Receiver<Option<String>>,
        name: String,
        commit: String,
    ) -> std::io::Result<Option<Phone>> {
        let wait = lock(&self.hub.refused).is_some_and(|at| at.elapsed() < AFTER_REFUSAL);
        let seat = self.hub.pairing.try_acquire();
        if wait || seat.is_err() {
            send(w, &FromComputer::Busy).await?;
            return Err(std::io::ErrorKind::WouldBlock.into());
        }
        let mine = secret();
        send(
            w,
            &FromComputer::Nonce {
                nonce: mine.clone(),
            },
        )
        .await?;
        let theirs = tokio::time::timeout(Duration::from_secs(10), lines.next()).await?;
        let Some(FromPhone::Reveal { nonce }) = theirs else {
            return Err(std::io::ErrorKind::InvalidData.into());
        };
        if sha(nonce.as_bytes()) != commit {
            return Err(std::io::ErrorKind::InvalidData.into());
        }

        let ask: u32 = rand::random();
        let (tx, mut rx) = oneshot::channel();
        lock(&self.hub.asks).insert(ask, tx);
        self.host.ask(ask, &name, &code(&self.print, &nonce, &mine));
        let until = tokio::time::Instant::now() + ASK_LIMIT;
        let answer = loop {
            tokio::select! {
                a = &mut rx => break a.ok(),
                _ = tokio::time::sleep_until(until) => break None,
                Ok(None) = kick.recv() => break None,
                // The phone only pings while it waits; anything else, or the
                // end of the connection, gives up.
                line = lines.next::<FromPhone>() => {
                    if !matches!(line, Some(FromPhone::Ping)) {
                        break None;
                    }
                }
            }
        };
        if lock(&self.hub.asks).remove(&ask).is_some() {
            self.host.ask_over(ask);
        }
        if answer != Some(true) {
            *lock(&self.hub.refused) = answer.map(|_| Instant::now());
            return Ok(None);
        }

        let token = secret();
        let phone = Phone {
            id: hex(&rand::random::<[u8; 8]>()),
            name,
            hash: sha(token.as_bytes()),
        };
        let mut phones = self.host.phones();
        // The oldest goes when there are too many.
        if phones.len() >= MAX_PHONES {
            let old = phones.remove(0);
            self.hub.disconnect(Some(old.id));
        }
        phones.push(phone.clone());
        self.host.save_phones(phones);
        send(w, &FromComputer::Paired { token }).await?;
        Ok(Some(phone))
    }
}
