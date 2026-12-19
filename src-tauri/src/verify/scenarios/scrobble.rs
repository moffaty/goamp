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

/// The one-button Last.fm flow end to end: begin gets a token and the page to
/// open, finish trades it for a session that is stored, setup and status then
/// report the user, and logout clears both. The stand returns a fixed token
/// and session; the round trip proves they are persisted, not just returned.
#[test]
fn lastfm_connects_in_two_steps_then_logs_out() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();

    {
        let db = app.state::<crate::db::Db>();
        db.set_setting("lastfm_api_key", "stand-api-key");
        db.set_setting("lastfm_secret", "stand-secret");
    }

    let setup = invoke(&webview, "lastfm_setup", serde_json::json!({}))
        .expect("reading the setup must succeed");
    assert_eq!(
        setup["custom_key"], true,
        "saved keys must count, got {setup:?}"
    );
    assert!(
        setup["user"].is_null(),
        "nobody is signed in yet, got {setup:?}"
    );

    let start = invoke(&webview, "lastfm_begin_auth", serde_json::json!({}))
        .expect("starting auth must succeed");
    assert_eq!(
        start["token"], "stand-token",
        "begin must return the stand token, got {start:?}"
    );
    assert_eq!(
        start["url"], "https://www.last.fm/api/auth/?api_key=stand-api-key&token=stand-token",
        "begin must point the user at the allow page for that token, got {start:?}"
    );

    let session = invoke(
        &webview,
        "lastfm_finish_auth",
        serde_json::json!({ "token": "stand-token" }),
    )
    .expect("finishing auth must succeed");
    assert_eq!(
        session["key"], "stand-key",
        "finish must return the stand session key, got {session:?}"
    );

    let status = invoke(&webview, "lastfm_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert_eq!(
        status.as_str(),
        Some("stand-key"),
        "the stored session key must come back from status, got {status:?}"
    );
    let setup = invoke(&webview, "lastfm_setup", serde_json::json!({}))
        .expect("reading the setup must succeed");
    assert_eq!(
        setup["user"], "stand-user",
        "setup must name the user, got {setup:?}"
    );

    invoke(&webview, "lastfm_logout", serde_json::json!({})).expect("logging out must succeed");
    let after = invoke(&webview, "lastfm_get_status", serde_json::json!({}))
        .expect("reading status after logout must succeed");
    assert!(
        after.is_null(),
        "logout must clear the session, got {after:?}"
    );
    let setup = invoke(&webview, "lastfm_setup", serde_json::json!({}))
        .expect("reading the setup must succeed");
    assert!(
        setup["user"].is_null(),
        "logout must clear the user, got {setup:?}"
    );
}

/// Saving new keys drops the session: it only works with the key that made it.
#[test]
fn saving_new_lastfm_keys_drops_the_old_session() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();
    app.state::<crate::db::Db>()
        .set_setting("lastfm_session_key", "old-session");

    invoke(
        &webview,
        "lastfm_save_settings",
        serde_json::json!({ "apiKey": "new-key", "secret": "new-secret" }),
    )
    .expect("saving keys must succeed");

    let status = invoke(&webview, "lastfm_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert!(
        status.is_null(),
        "the old session must be gone, got {status:?}"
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
