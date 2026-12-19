use crate::verify::harness::{invoke, mock_app};

/// Creating a playlist and adding tracks puts them back in the order they
/// went in, with distinct ids. The ids matter here specifically because the
/// golden recorder pins them to one sentinel and cannot see the difference —
/// this is where that property is actually asserted.
#[test]
fn tracks_come_back_in_the_order_they_went_in() {
    let (_app, webview) = mock_app();

    let playlist = invoke(
        &webview,
        "create_playlist",
        serde_json::json!({ "name": "Mix" }),
    )
    .expect("creating a playlist must succeed");
    let playlist_id = playlist["id"]
        .as_str()
        .expect("a playlist carries a string id");

    for (title, artist) in [("First", "A"), ("Second", "B")] {
        invoke(
            &webview,
            "add_track_to_playlist",
            serde_json::json!({
                "playlistId": playlist_id,
                "track": {
                    "title": title,
                    "artist": artist,
                    "duration": 200.0,
                    "source": "local",
                    "source_id": title,
                },
            }),
        )
        .unwrap_or_else(|e| panic!("adding {title} must succeed: {e}"));
    }

    let tracks = invoke(
        &webview,
        "get_playlist_tracks",
        serde_json::json!({ "playlistId": playlist_id }),
    )
    .expect("reading the tracks must succeed");
    let rows = tracks.as_array().expect("tracks come back as an array");

    assert_eq!(rows.len(), 2, "both tracks must be present, got {rows:?}");
    assert_eq!(
        rows[0]["title"], "First",
        "insertion order must be preserved"
    );
    assert_eq!(
        rows[1]["title"], "Second",
        "insertion order must be preserved"
    );
    assert!(
        rows[0]["position"].as_i64() < rows[1]["position"].as_i64(),
        "positions must increase with insertion order, got {rows:?}"
    );
    assert_ne!(
        rows[0]["id"], rows[1]["id"],
        "each track must get its own id — the goldens pin ids to one sentinel \
         and cannot see this, which is why it is asserted here"
    );
}

/// Deleting a playlist takes its tracks with it. A contract calls a command
/// once and cannot see an orphaned row left behind.
#[test]
fn deleting_a_playlist_takes_its_tracks_with_it() {
    let (_app, webview) = mock_app();

    let playlist = invoke(
        &webview,
        "create_playlist",
        serde_json::json!({ "name": "Doomed" }),
    )
    .expect("creating a playlist must succeed");
    let playlist_id = playlist["id"]
        .as_str()
        .expect("a playlist carries a string id");

    invoke(
        &webview,
        "add_track_to_playlist",
        serde_json::json!({
            "playlistId": playlist_id,
            "track": {
                "title": "Ephemeral",
                "artist": "Nobody",
                "duration": 100.0,
                "source": "local",
                "source_id": "ephemeral",
            },
        }),
    )
    .expect("adding a track must succeed");

    invoke(
        &webview,
        "delete_playlist",
        serde_json::json!({ "playlistId": playlist_id }),
    )
    .expect("deleting the playlist must succeed");

    let remaining = invoke(&webview, "list_playlists", serde_json::json!({}))
        .expect("listing playlists must succeed");
    let names: Vec<&str> = remaining
        .as_array()
        .expect("playlists come back as an array")
        .iter()
        .filter_map(|p| p["name"].as_str())
        .collect();
    assert!(
        !names.contains(&"Doomed"),
        "the deleted playlist must be gone, got {names:?}"
    );

    let orphans = invoke(
        &webview,
        "get_playlist_tracks",
        serde_json::json!({ "playlistId": playlist_id }),
    )
    .expect("querying a deleted playlist must not error");
    assert_eq!(
        orphans.as_array().map(Vec::len),
        Some(0),
        "the playlist's tracks must be gone with it, got {orphans:?}"
    );
}

/// The Webamp playlist is persisted through save_session/load_session, which
/// is separate from named playlists. load_session has a contract already, but
/// nothing proved the round trip.
#[test]
fn a_saved_session_loads_back_unchanged() {
    let (_app, webview) = mock_app();

    invoke(
        &webview,
        "save_session",
        serde_json::json!({
            "tracks": [
                {
                    "title": "One",
                    "artist": "A",
                    "duration": 100.0,
                    "source": "local",
                    "source_id": "one",
                },
                {
                    "title": "Two",
                    "artist": "B",
                    "duration": 200.0,
                    "source": "local",
                    "source_id": "two",
                },
            ],
        }),
    )
    .expect("saving the session must succeed");

    let loaded = invoke(&webview, "load_session", serde_json::json!({}))
        .expect("loading the session must succeed");
    let rows = loaded
        .as_array()
        .expect("the session comes back as an array");

    assert_eq!(
        rows.len(),
        2,
        "both tracks must survive the round trip, got {rows:?}"
    );
    assert_eq!(rows[0]["title"], "One", "order must survive the round trip");
    assert_eq!(rows[1]["title"], "Two", "order must survive the round trip");
    assert_eq!(
        rows[0]["artist"], "A",
        "fields must survive, not just titles"
    );
    assert_eq!(
        rows[1]["duration"], 200.0,
        "fields must survive, not just titles"
    );
}

/// Genre filtering spans three commands, and a filter that quietly returns
/// everything looks identical to a filter that works.
#[test]
fn genre_filtering_returns_only_the_matching_tracks() {
    let (_app, webview) = mock_app();

    let playlist = invoke(
        &webview,
        "create_playlist",
        serde_json::json!({ "name": "Genres" }),
    )
    .expect("creating a playlist must succeed");
    let playlist_id = playlist["id"]
        .as_str()
        .expect("a playlist carries a string id");

    for (title, genre) in [
        ("Ambient One", "Ambient"),
        ("Techno One", "Techno"),
        ("Ambient Two", "Ambient"),
    ] {
        invoke(
            &webview,
            "add_track_to_playlist",
            serde_json::json!({
                "playlistId": playlist_id,
                "track": {
                    "title": title,
                    "artist": "Various",
                    "duration": 100.0,
                    "source": "local",
                    "source_id": title,
                    "genre": genre,
                },
            }),
        )
        .unwrap_or_else(|e| panic!("adding {title} must succeed: {e}"));
    }

    let genres = invoke(&webview, "list_genres", serde_json::json!({}))
        .expect("listing genres must succeed");
    let names: Vec<&str> = genres
        .as_array()
        .expect("genres come back as an array")
        .iter()
        .filter_map(serde_json::Value::as_str)
        .collect();
    assert!(
        names.contains(&"Ambient"),
        "Ambient must be listed, got {names:?}"
    );
    assert!(
        names.contains(&"Techno"),
        "Techno must be listed, got {names:?}"
    );

    let ambient = invoke(
        &webview,
        "get_tracks_by_genre",
        serde_json::json!({ "genre": "Ambient" }),
    )
    .expect("filtering by genre must succeed");
    let rows = ambient.as_array().expect("tracks come back as an array");

    assert_eq!(
        rows.len(),
        2,
        "only the two Ambient tracks must match, got {rows:?}"
    );
    assert!(
        rows.iter().all(|t| t["genre"] == "Ambient"),
        "the filter must not leak other genres, got {rows:?}"
    );
}
