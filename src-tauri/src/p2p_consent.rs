//! What the P2P node may do. The user's choices are kept here, in the database;
//! the node starts silent and is told them each time it starts or they change.

use crate::db::Db;
use tauri::Manager;

/// Whether the node may meet peers at all: only while something is shared.
/// Otherwise it opens no port and looks for nobody.
pub fn network(db: &Db) -> bool {
    crate::commands::youtube::seeding(db) || crate::aggregator::taste_sharing(db)
}

/// Tells the node what the user chose. One at a time, and each reads the
/// choices when its turn comes: after quick clicks the last one stays.
pub async fn push<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = TURN.lock().await;
    let (seed, lan) = {
        let db = app.state::<Db>();
        (crate::commands::youtube::seeding(&db), network(&db))
    };
    send(&crate::node_addr::base(), seed, lan).await;
}

async fn send(base: &str, seed: bool, lan: bool) {
    // What is served first, so that the network never opens with an old answer.
    tell(
        base,
        "content/sharing",
        serde_json::json!({ "enabled": seed }),
    )
    .await;
    tell(base, "network", serde_json::json!({ "lan": lan })).await;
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
        send(&base, false, true).await;
        let heard = node.await.unwrap();
        assert_eq!(heard[0].0, "POST /content/sharing HTTP/1.1");
        assert_eq!(heard[0].1, r#"{"enabled":false}"#);
        assert_eq!(heard[1].0, "POST /network HTTP/1.1");
        assert_eq!(heard[1].1, r#"{"lan":true}"#);
    }

    #[test]
    fn the_network_is_on_only_while_something_is_shared() {
        let db = test_db();
        assert!(!network(&db), "off from the start");
        for (seed, taste, on) in [
            ("1", "0", true),
            ("0", "1", true),
            ("1", "1", true),
            ("0", "0", false),
        ] {
            db.set_setting("p2p_seed_enabled", seed);
            db.set_setting("p2p_share_taste", taste);
            assert_eq!(network(&db), on, "seed {seed}, taste {taste}");
        }
    }
}
