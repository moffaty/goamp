// Runs two background tasks after the goamp-node sidecar is ready:
//   1. 5-minute timer, if the user shares their taste: build TasteProfile → POST /profiles/sync
//   2. WS listener on ws://127.0.0.1:7472/events:
//      on "profile:synced" → GET /profiles/peers → INSERT INTO peer_profiles → emit to frontend

use std::time::Duration;

use futures_util::StreamExt;
use tauri::{AppHandle, Emitter, Manager};
use tokio_tungstenite::tungstenite::Message;

const SYNC_INTERVAL_SECS: u64 = 300;

/// Call it at every start of the node: the tasks are made once and find a
/// restarted node by themselves.
pub fn start(app: AppHandle) {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| run(app));
}

fn run(app: AppHandle) {
    let app1 = app.clone();
    let app2 = app.clone();

    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(SYNC_INTERVAL_SECS));
        interval.tick().await;
        loop {
            interval.tick().await;
            let profile = {
                let db = app1.state::<crate::db::Db>();
                // Only with the user's consent (Settings → Interface).
                if !crate::aggregator::taste_sharing(&db) {
                    continue;
                }
                let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
                crate::taste_profile::build_taste_profile(&conn, 200)
            };
            if let Err(e) = crate::aggregator::sync_to_node(&profile).await {
                eprintln!("[node_client] sync error: {e}");
            }
        }
    });

    tauri::async_runtime::spawn(async move {
        loop {
            // Deliberately not routed through `node_addr::base()`: this WS
            // listener is not a Tauri command, sits outside the verification
            // gate, and a `ws_base()` accessor is deferred to the p2p cycle.
            // It is a second place that builds the address `node_addr`'s module
            // doc says was reduced to "one accessor" — that claim covers the
            // HTTP sites, not this one. Don't "fix" this by routing it through
            // `node_addr` without also giving it its own override; don't
            // assume `node_addr`'s doc comment already covers it either.
            match tokio_tungstenite::connect_async(events_request()).await {
                Ok((mut ws, _)) => {
                    eprintln!("[node_client] WS connected to node");
                    // The node starts closed; tell it what the user chose.
                    // Again each minute: one that could not open or close its
                    // network then gets there without the user's help.
                    crate::p2p_consent::list_changed();
                    let mut again = tokio::time::interval(Duration::from_secs(60));
                    loop {
                        tokio::select! {
                            _ = again.tick() => crate::p2p_consent::push(&app2).await,
                            msg = ws.next() => match msg {
                                Some(Ok(Message::Text(text))) => handle_ws_message(&app2, &text).await,
                                Some(Ok(_)) => {}
                                _ => break,
                            },
                        }
                    }
                    eprintln!("[node_client] WS disconnected");
                }
                Err(e) => {
                    eprintln!("[node_client] WS connect error: {e}");
                }
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
}

fn events_request() -> tokio_tungstenite::tungstenite::ClientRequestBuilder {
    let uri = format!("ws://127.0.0.1:{}/events", crate::node_addr::port());
    tokio_tungstenite::tungstenite::ClientRequestBuilder::new(uri.parse().expect("a plain address"))
        .with_header(crate::node_addr::TOKEN_HEADER, crate::node_addr::token())
}

async fn handle_ws_message(app: &AppHandle, text: &str) {
    let Ok(event) = serde_json::from_str::<serde_json::Value>(text) else {
        return;
    };
    if event["type"].as_str() != Some("profile:synced") {
        return;
    }

    let peer_count = event["payload"]["peer_count"].as_u64().unwrap_or(0) as u32;

    match crate::aggregator::fetch_peer_profiles().await {
        Ok(profiles) => {
            let db = app.state::<crate::db::Db>();
            let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
            for (hash, data) in &profiles {
                crate::aggregator::store_peer_profile(&conn, hash, data);
            }
        }
        Err(e) => eprintln!("[node_client] fetch_peer_profiles error: {e}"),
    }

    let _ = app.emit("goamp-node:profile-synced", peer_count);
}
