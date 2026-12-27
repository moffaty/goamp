use super::client::{run, Computer, Event};
use super::server::{Host, Hub, Identity, Phone};
use super::*;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Desk {
    phones: Mutex<Vec<Phone>>,
    asked: Mutex<Vec<(u32, String, String)>>,
    commands: Mutex<Vec<Cmd>>,
    connected: Mutex<Vec<String>>,
}

impl Host for Desk {
    fn phones(&self) -> Vec<Phone> {
        self.phones.lock().unwrap().clone()
    }
    fn save_phones(&self, phones: Vec<Phone>) {
        *self.phones.lock().unwrap() = phones;
    }
    fn ask(&self, id: u32, name: &str, code: &str) {
        self.asked
            .lock()
            .unwrap()
            .push((id, name.into(), code.into()));
    }
    fn ask_over(&self, _: u32) {}
    fn command(&self, cmd: Cmd) {
        self.commands.lock().unwrap().push(cmd);
    }
    fn connected(&self, names: Vec<String>) {
        *self.connected.lock().unwrap() = names;
    }
}

struct Remote {
    tx: Option<mpsc::Sender<Cmd>>,
    events: Arc<Mutex<Vec<Event>>>,
    saved: Arc<Mutex<Option<Computer>>>,
}

impl Remote {
    fn connect(port: u16, known: Option<Computer>) -> Self {
        let (tx, rx) = mpsc::channel(8);
        let events = Arc::new(Mutex::new(Vec::new()));
        let saved = Arc::new(Mutex::new(None));
        let (e, s) = (events.clone(), saved.clone());
        tokio::spawn(run(
            "127.0.0.1".parse().unwrap(),
            port,
            "Pixel\n 8".into(),
            known,
            rx,
            move |c| *s.lock().unwrap() = Some(c),
            move |ev| e.lock().unwrap().push(ev),
        ));
        Self {
            tx: Some(tx),
            events,
            saved,
        }
    }
    fn has(&self, f: impl Fn(&Event) -> bool) -> bool {
        self.events.lock().unwrap().iter().any(f)
    }
    fn closed(&self) -> Option<&'static str> {
        self.events.lock().unwrap().iter().find_map(|e| match e {
            Event::Closed { why } => Some(*why),
            _ => None,
        })
    }
}

async fn until(what: &str, f: impl Fn() -> bool) {
    for _ in 0..500 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out: {what}");
}

async fn desk() -> (Arc<Hub>, Arc<Desk>, Identity, u16) {
    let (hub, host, me) = (
        Arc::new(Hub::default()),
        Arc::new(Desk::default()),
        Identity::new().unwrap(),
    );
    let port = hub
        .start(host.clone(), &me, "MAIN-PC".into(), 0)
        .await
        .unwrap();
    (hub, host, me, port)
}

async fn paired(hub: &Hub, host: &Desk, port: u16) -> (Remote, Computer) {
    let phone = Remote::connect(port, None);
    until("the question", || !host.asked.lock().unwrap().is_empty()).await;
    let (id, name, code) = host.asked.lock().unwrap()[0].clone();
    assert_eq!(name, "Pixel 8");
    until("the digits", || {
        phone.has(|e| matches!(e, Event::Code { .. }))
    })
    .await;
    assert!(
        phone.has(|e| *e == Event::Code { code: code.clone() }),
        "the same digits on both"
    );
    assert!(host.phones().is_empty(), "nothing before the answer");
    hub.answer(id, true);
    until("the welcome", || {
        phone.has(|e| matches!(e, Event::Connected { .. }))
    })
    .await;
    let saved = phone.saved.lock().unwrap().clone().unwrap();
    (phone, saved)
}

#[tokio::test(flavor = "multi_thread")]
async fn pairs_controls_and_comes_back() {
    let (hub, host, _, port) = desk().await;
    let (mut phone, saved) = paired(&hub, &host, port).await;
    assert_eq!(*host.connected.lock().unwrap(), ["Pixel 8"]);
    assert!(
        !serde_json::to_string(&host.phones())
            .unwrap()
            .contains(&saved.token),
        "the computer keeps no token"
    );

    hub.set_state(Playing {
        title: "Roads".into(),
        ..Default::default()
    });
    until("the state", || {
        phone.has(|e| matches!(e, Event::State(s) if s.title == "Roads"))
    })
    .await;
    let tx = phone.tx.take().unwrap();
    for cmd in [Cmd::Pause, Cmd::Seek(12.5), Cmd::Item(3)] {
        tx.send(cmd).await.unwrap();
    }
    until("the commands", || host.commands.lock().unwrap().len() == 3).await;
    drop(tx);
    until("the goodbye", || host.connected.lock().unwrap().is_empty()).await;

    let again = Remote::connect(port, Some(saved));
    until("the second time", || {
        again.has(|e| matches!(e, Event::Connected { .. }))
    })
    .await;
    assert_eq!(host.asked.lock().unwrap().len(), 1, "no second question");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refused_phone_gets_nothing_and_cannot_ask_at_once() {
    let (hub, host, _, port) = desk().await;
    let phone = Remote::connect(port, None);
    until("the question", || !host.asked.lock().unwrap().is_empty()).await;
    let second = Remote::connect(port, None);
    until("one at a time", || second.closed() == Some("busy")).await;
    let id = host.asked.lock().unwrap()[0].0;
    hub.answer(id, false);
    until("the refusal", || phone.closed() == Some("refused")).await;
    assert!(host.phones().is_empty());
    let third = Remote::connect(port, None);
    until("the pause", || third.closed() == Some("busy")).await;
    assert_eq!(host.asked.lock().unwrap().len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_removed_phone_is_cut_off_and_stays_out() {
    let (hub, host, _, port) = desk().await;
    let (phone, saved) = paired(&hub, &host, port).await;
    let id = host.phones()[0].id.clone();
    host.save_phones(Vec::new());
    hub.disconnect(Some(id));
    until("the cut", || phone.closed() == Some("refused")).await;
    let again = Remote::connect(port, Some(saved));
    until("the refusal", || again.closed() == Some("refused")).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn turning_it_off_closes_the_port() {
    let (hub, host, _, port) = desk().await;
    let (phone, saved) = paired(&hub, &host, port).await;
    hub.stop();
    until("the cut", || phone.closed().is_some()).await;
    assert_eq!(hub.port(), None);
    let again = Remote::connect(port, Some(saved));
    until("no answer", || again.closed() == Some("unreachable")).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_token_does_not_go_to_another_certificate() {
    let (hub, host, _, port) = desk().await;
    let (_phone, saved) = paired(&hub, &host, port).await;
    let (_hub2, host2, _, port2) = desk().await;
    let fooled = Remote::connect(port2, Some(saved));
    until("the change", || fooled.closed() == Some("changed")).await;
    assert!(host2.connected.lock().unwrap().is_empty());
}

#[test]
fn only_the_listed_commands_pass() {
    let ok = |s: &str| matches!(serde_json::from_str::<FromPhone>(s), Ok(FromPhone::Cmd { cmd }) if cmd.valid());
    assert!(ok(r#"{"t":"cmd","cmd":{"c":"play"}}"#));
    assert!(ok(r#"{"t":"cmd","cmd":{"c":"volume","v":100}}"#));
    for bad in [
        r#"{"t":"cmd","cmd":{"c":"open","v":"/etc/passwd"}}"#,
        r#"{"t":"cmd","cmd":{"c":"volume","v":101}}"#,
        r#"{"t":"cmd","cmd":{"c":"volume","v":-1}}"#,
        r#"{"t":"cmd","cmd":{"c":"seek","v":-3}}"#,
        r#"{"t":"cmd","cmd":{"c":"item","v":"http://x"}}"#,
        r#"{"t":"cmd","cmd":{"c":"play","url":"x"}}"#,
        r#"{"t":"cmd","cmd":{"c":"play"},"url":"x"}"#,
    ] {
        assert!(!ok(bad), "{bad}");
    }
}

#[test]
fn only_local_addresses() {
    for ip in [
        "192.168.1.5",
        "10.0.0.1",
        "172.20.0.1",
        "127.0.0.1",
        "fe80::1",
        "fd00::1",
        "::ffff:192.168.0.2",
    ] {
        assert!(is_local(ip.parse().unwrap()), "{ip}");
    }
    for ip in ["8.8.8.8", "172.32.0.1", "2001:db8::1", "::ffff:8.8.8.8"] {
        assert!(!is_local(ip.parse().unwrap()), "{ip}");
    }
}

/// A computer to point a phone or an emulator at (10.0.2.2 there):
/// `cargo test stand -- --ignored --nocapture`. Allows every phone at once.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn stand() {
    let hub = Arc::new(Hub::default());
    let host = Arc::new(Desk::default());
    let me = Identity::new().unwrap();
    let port = hub
        .start(host.clone(), &me, "STAND-PC".into(), PORT)
        .await
        .unwrap();
    println!("listening on {port}");
    hub.set_queue(
        (1..=30)
            .map(|id| Item {
                id,
                title: format!("Artist - Song {id}"),
                name: format!("Song {id}"),
                artist: "Artist".into(),
                length: 200.0,
                source: "youtube".into(),
                source_id: "dQw4w9WgXcQ".into(),
            })
            .collect(),
    );
    let mut now = Playing {
        title: "Song 1".into(),
        artist: "Artist".into(),
        length: 200.0,
        playing: true,
        volume: 60,
        current: Some(1),
        ..Default::default()
    };
    for _ in 0..1800 {
        let asked = std::mem::take(&mut *host.asked.lock().unwrap());
        for (id, name, code) in asked {
            println!("{name} asks, {code}");
            tokio::time::sleep(Duration::from_secs(6)).await;
            hub.answer(id, true);
        }
        for cmd in std::mem::take(&mut *host.commands.lock().unwrap()) {
            println!("{cmd:?}");
            match cmd {
                Cmd::Play => now.playing = true,
                Cmd::Pause => now.playing = false,
                Cmd::Volume(v) => now.volume = v,
                Cmd::Seek(s) => now.position = s,
                Cmd::Item(id) => {
                    now.current = Some(id);
                    now.title = format!("Song {id}");
                }
                _ => {}
            }
        }
        if now.playing {
            now.position += 0.5;
        }
        hub.set_state(now.clone());
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}
