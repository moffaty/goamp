use crate::verify::harness::{invoke, mock_app};
use tauri::Manager;

/// A scrobble that failed live is queued, and a later flush sends it and
/// clears the queue. This is the whole reason scrobble is risky: the send
/// happens in the background, and a queue that never drains loses history
/// silently. Seeds one item per service so both stand routes ("/" for
/// Last.fm, "/submit-listens" for ListenBrainz) are exercised.
#[test]
fn a_queued_scrobble_flushes_and_clears() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();

    {
        let db = app.state::<crate::db::Db>();
        // The flush needs credentials per service: flush_lastfm_item reads the
        // api key + secret + session, flush_lb_item reads the token. Without
        // them the flush skips those items and the count is wrong. Set these
        // BEFORE locking the connection below — set_setting takes its own lock.
        db.set_setting("lastfm_api_key", "stand-api-key");
        db.set_setting("lastfm_secret", "stand-secret");
        db.set_setting("lastfm_session_key", "stand-session");
        db.set_setting("listenbrainz_token", "stand-lb-token");

        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        conn.execute(
            "INSERT INTO scrobble_queue (artist, track, timestamp, duration, service, status)
             VALUES ('A', 'One', 1700000000, 200, 'lastfm', 'pending')",
            [],
        )
        .expect("seeding a lastfm queue item must succeed");
        conn.execute(
            "INSERT INTO scrobble_queue (artist, track, timestamp, duration, service, status)
             VALUES ('B', 'Two', 1700000001, 200, 'listenbrainz', 'pending')",
            [],
        )
        .expect("seeding a listenbrainz queue item must succeed");
    }

    let flushed = invoke(&webview, "scrobble_flush_queue", serde_json::json!({}))
        .expect("flushing the queue must succeed");
    assert_eq!(
        flushed.as_u64(),
        Some(2),
        "both queued items must flush, got {flushed:?}"
    );

    let status = invoke(&webview, "scrobble_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert_eq!(
        status["queue_count"].as_u64(),
        Some(0),
        "the queue must be empty after a successful flush, got {status:?}"
    );
}

/// Authenticating with Last.fm stores the session key, and the status read
/// reflects it. The stand returns a fixed session; the round trip proves the
/// key is persisted, not just returned.
#[test]
fn lastfm_auth_stores_the_session_key() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();

    {
        let db = app.state::<crate::db::Db>();
        db.set_setting("lastfm_api_key", "stand-api-key");
        db.set_setting("lastfm_secret", "stand-secret");
    }

    let session = invoke(
        &webview,
        "lastfm_auth",
        serde_json::json!({ "token": "stand-token" }),
    )
    .expect("authenticating must succeed");
    assert_eq!(
        session["key"], "stand-key",
        "auth must return the stand session key, got {session:?}"
    );

    let status = invoke(&webview, "lastfm_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert_eq!(
        status.as_str(),
        Some("stand-key"),
        "the stored session key must come back from status, got {status:?}"
    );
}

/// Saving a ListenBrainz token validates it and stores the username; logging
/// out clears it. A logout that leaves the username behind would leave the UI
/// claiming a connection that no longer exists.
#[test]
fn listenbrainz_token_saves_then_logs_out() {
    crate::verify::stand::ensure();
    let (_app, webview) = mock_app();

    let username = invoke(
        &webview,
        "listenbrainz_save_token",
        serde_json::json!({ "token": "stand-token" }),
    )
    .expect("saving the token must succeed");
    assert_eq!(
        username.as_str(),
        Some("stand-user"),
        "save must return the validated username, got {username:?}"
    );

    let status = invoke(&webview, "listenbrainz_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert_eq!(
        status.as_str(),
        Some("stand-user"),
        "the stored username must come back from status, got {status:?}"
    );

    invoke(&webview, "listenbrainz_logout", serde_json::json!({}))
        .expect("logging out must succeed");

    let after = invoke(&webview, "listenbrainz_get_status", serde_json::json!({}))
        .expect("reading status after logout must succeed");
    assert!(
        after.is_null(),
        "logout must clear the username, got {after:?}"
    );
}
