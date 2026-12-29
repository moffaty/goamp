//! What the P2P node may do. The user's choices are kept here, in the database;
//! the node starts silent and is told them each time it starts or they change.

use crate::db::Db;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

/// Who gets the shared tracks.
#[derive(Debug, Clone, Copy, PartialEq, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Share {
    None,
    /// The local network.
    Lan,
    /// Everybody, over the internet too.
    All,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Choices {
    /// The node meets peers over the internet: they see its address.
    pub internet: bool,
    pub share: Share,
    /// How fast tracks go to the internet, in Mbit/s. 0 is no limit.
    pub upload: u32,
    /// The network is asked for every track that is played, not by a button only.
    pub on_play: bool,
}

const INTERNET: &str = "p2p_internet";
/// "1" was given for the local network, before there was the internet.
const SHARE: &str = "p2p_seed_enabled";
const SHARE_ALL: &str = "p2p_share_all";
const UPLOAD: &str = "p2p_upload_mbit";
const ON_PLAY: &str = "p2p_search_on_play";

const DEFAULT_UPLOAD: u32 = 5;
const MAX_UPLOAD: u32 = 10_000;

impl Choices {
    /// Everything is off until the user turns it on.
    pub fn read(db: &Db) -> Self {
        let on = |key| db.get_setting(key).as_deref() == Some("1");
        Self {
            internet: on(INTERNET),
            share: match (on(SHARE), on(SHARE_ALL)) {
                (false, _) => Share::None,
                (true, false) => Share::Lan,
                (true, true) => Share::All,
            },
            upload: db
                .get_setting(UPLOAD)
                .and_then(|v| v.parse().ok())
                .unwrap_or(DEFAULT_UPLOAD),
            on_play: on(ON_PLAY),
        }
        .settled()
    }

    /// Nothing stays on that needs something which is off: it would come back
    /// by itself later.
    fn settled(mut self) -> Self {
        if self.share == Share::All && !self.internet {
            self.share = Share::Lan;
        }
        self.on_play &= self.may_ask();
        self.upload = self.upload.min(MAX_UPLOAD);
        self
    }

    /// Whether others may be asked for a track.
    pub fn may_ask(&self) -> bool {
        self.internet || self.share != Share::None
    }

    fn save(&self, db: &Db) {
        let flag = |on| if on { "1" } else { "0" };
        db.set_setting(INTERNET, flag(self.internet));
        db.set_setting(SHARE, flag(self.share != Share::None));
        db.set_setting(SHARE_ALL, flag(self.share == Share::All));
        db.set_setting(UPLOAD, &self.upload.to_string());
        db.set_setting(ON_PLAY, flag(self.on_play));
    }
}

#[tauri::command]
pub fn p2p_choices<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Choices {
    Choices::read(&app.state::<Db>())
}

/// Saves the choices and tells the node. Answers what is chosen now.
#[tauri::command]
pub async fn p2p_choose<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    choices: Choices,
) -> Result<Choices, String> {
    let before = Choices::read(&app.state::<Db>());
    choices.settled().save(&app.state::<Db>());
    let now = Choices::read(&app.state::<Db>());
    if now != choices.settled() {
        return Err("the settings were not saved".into());
    }
    if now.share < before.share || !now.internet && before.internet {
        // At once: `push` may wait for a list that is being made.
        let stop = Choices {
            share: Share::None,
            ..now
        };
        let lan = lan(&app.state::<Db>());
        send(&crate::node_addr::base(), stop, lan).await;
    }
    list_changed();
    push(&app).await;
    Ok(now)
}

/// Whether the node may meet the local network: while something goes there.
/// Otherwise it opens no port and looks for nobody.
fn lan(db: &Db) -> bool {
    Choices::read(db).share != Share::None || crate::aggregator::taste_sharing(db)
}

/// The list of shared tracks is not yet what the node has.
static LIST_CHANGED: AtomicBool = AtomicBool::new(true);

/// Call it before `push` when the list may have changed, also for a new node.
pub fn list_changed() {
    LIST_CHANGED.store(true, Ordering::Relaxed);
}

/// Tells the node what the user chose. One at a time, and each reads the
/// choices when its turn comes: after quick clicks the last one stays.
pub async fn push<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    // A phone has no node.
    if !cfg!(desktop) {
        return;
    }
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = TURN.lock().await;
    let shares = || Choices::read(&app.state::<Db>()).share != Share::None;
    let mut told = true;
    if shares() && LIST_CHANGED.swap(false, Ordering::Relaxed) {
        // What the user took back is gone before anything is served.
        if let Err(e) = crate::p2p_shared::tell_node(app).await {
            eprintln!("[goamp] the node did not take the list: {e}");
            list_changed();
            told = false;
        }
    }
    // Read only now: it may have changed while the list was made.
    let (mut choices, lan) = {
        let db = app.state::<Db>();
        (Choices::read(&db), lan(&db))
    };
    if !told {
        choices.share = Share::None;
    }
    send(&crate::node_addr::base(), choices, lan).await;
}

async fn send(base: &str, c: Choices, lan: bool) {
    let speed = u64::from(c.upload) * 1_000_000 / 8;
    let sharing = serde_json::json!({
        "enabled": c.share != Share::None,
        "internet": c.share == Share::All,
        "upload": speed,
    });
    // What is served first, so that the network never opens with an old answer.
    tell(base, "content/sharing", sharing).await;
    let network = serde_json::json!({ "lan": lan, "internet": c.internet });
    tell(base, "network", network).await;
}

/// A node that did not take it is told again within a minute (node_client.rs),
/// one that is not running at its next start.
async fn tell(base: &str, path: &str, body: serde_json::Value) {
    let sent = crate::http::CLIENT
        .post(format!("{base}/{path}"))
        .header(crate::node_addr::TOKEN_HEADER, crate::node_addr::token())
        // The next choice waits for this one.
        .timeout(std::time::Duration::from_secs(15))
        .json(&body)
        .send()
        .await
        .and_then(|r| r.error_for_status());
    if let Err(e) = sent {
        eprintln!("[goamp] the node did not take {path}: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;

    /// The node reads these names (goamp-node/api): another one would leave
    /// the network as it was.
    #[tokio::test]
    async fn the_node_hears_what_is_served_before_the_network() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let node = tokio::spawn(async move {
            let mut heard = Vec::new();
            while heard.len() < 2 {
                let (mut s, _) = l.accept().await.unwrap();
                let mut text = String::new();
                let mut buf = [0u8; 4096];
                while !text.ends_with('}') {
                    let n = s.read(&mut buf).await.unwrap();
                    assert!(n > 0, "cut off: {text}");
                    text.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
                // A refusal of the first must not keep the second back.
                let answer = if heard.is_empty() {
                    "500 Oops"
                } else {
                    "204 No Content"
                };
                s.write_all(
                    format!("HTTP/1.1 {answer}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
                        .as_bytes(),
                )
                .await
                .unwrap();
                let token = format!("x-goamp-token: {}", crate::node_addr::token());
                assert!(text.to_lowercase().contains(&token), "{text}");
                let line = text.lines().next().unwrap().to_string();
                heard.push((line, text.lines().last().unwrap().to_string()));
            }
            heard
        });
        let c = Choices {
            internet: true,
            share: Share::Lan,
            upload: 8,
            on_play: false,
        };
        send(&base, c, true).await;
        let heard = node.await.unwrap();
        assert_eq!(heard[0].0, "POST /content/sharing HTTP/1.1");
        assert_eq!(
            heard[0].1,
            r#"{"enabled":true,"internet":false,"upload":1000000}"#
        );
        assert_eq!(heard[1].0, "POST /network HTTP/1.1");
        assert_eq!(heard[1].1, r#"{"internet":true,"lan":true}"#);
    }

    #[test]
    fn everything_is_off_at_first() {
        let c = Choices::read(&test_db());
        assert_eq!(
            (c.internet, c.share, c.on_play, c.upload),
            (false, Share::None, false, 5)
        );
        assert!(!c.may_ask());
        assert!(!lan(&test_db()));
    }

    #[test]
    fn an_old_consent_is_for_the_local_network() {
        let db = test_db();
        db.set_setting("p2p_seed_enabled", "1");
        let c = Choices::read(&db);
        assert_eq!((c.share, c.internet, c.on_play), (Share::Lan, false, false));
        assert!(lan(&db));
    }

    #[test]
    fn the_taste_opens_the_local_network_only() {
        let db = test_db();
        db.set_setting("p2p_share_taste", "1");
        assert!(lan(&db));
        assert!(!Choices::read(&db).may_ask());
    }

    #[test]
    fn what_was_turned_off_does_not_come_back_by_itself() {
        let db = test_db();
        let all = Choices {
            internet: true,
            share: Share::All,
            upload: 0,
            on_play: true,
        };
        all.save(&db);
        assert_eq!(Choices::read(&db), all);
        let off = Choices {
            internet: false,
            ..all
        }
        .settled();
        assert_eq!((off.share, off.on_play), (Share::Lan, true));
        off.save(&db);
        db.set_setting(INTERNET, "1");
        assert_eq!(Choices::read(&db).share, Share::Lan);
        let none = Choices {
            internet: false,
            share: Share::None,
            ..all
        };
        assert!(!none.settled().on_play);
    }
}
