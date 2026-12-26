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
    // What is served first, so that the network never opens with an old answer.
    tell("content/sharing", serde_json::json!({ "enabled": seed })).await;
    tell("network", serde_json::json!({ "lan": lan })).await;
}

/// A node that is not running learns it at its next start.
async fn tell(path: &str, body: serde_json::Value) {
    let sent = crate::http::CLIENT
        .post(format!("{}/{path}", crate::node_addr::base()))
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
