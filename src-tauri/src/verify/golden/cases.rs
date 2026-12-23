//! The recorded command/argument pairs the golden tests replay.
//!
//! Each subsystem cycle appends its entries here. Keep them grouped by
//! subsystem with a comment per group: this list is read far more often
//! than it is written, and an alphabetical soup of 100 entries tells a
//! reader nothing about which feature a case belongs to.
//!
//! A single flat `vec![]` (rather than the spec's sketch of `cases()`
//! assembled from per-subsystem lists) is a deliberate choice at the
//! current size — 11 entries reads fine as one list. The first cycle that
//! pushes this past roughly 30 entries should split it into per-subsystem
//! lists and assemble them here, or this comment's intent is lost and the
//! list just keeps growing flat.

use serde_json::json;

/// Commands whose responses the UI layer replays, with the arguments used to
/// produce them. Seeded state comes from `seed`.
pub(crate) fn cases() -> Vec<(&'static str, serde_json::Value)> {
    vec![
        ("feature_flags_list", json!({})),
        ("list_playlists", json!({})),
        (
            "get_top_tracks_cmd",
            json!({ "period": "all", "limit": 50 }),
        ),
        ("get_period_stats_cmd", json!({ "period": "all" })),
        ("get_community_charts_cmd", json!({ "limit": 50 })),
        ("get_hybrid_recommendations", json!({ "limit": 20 })),
        ("get_liked_tracks", json!({})),
        ("build_profile", json!({})),
        ("load_session", json!({})),
        ("get_seed_enabled", json!({})),
        ("list_mood_channels", json!({})),
        ("list_tag_weights", json!({ "scope": "global" })),
        // --- playlists ---
        // Order matters: the recorder runs these in sequence against one
        // database, so the two entries that MUTATE state come last and
        // everything above them sees exactly the seeded state.
        (
            "get_playlist_tracks",
            json!({ "playlistId": "seed-playlist" }),
        ),
        ("list_genres", json!({})),
        ("get_tracks_by_genre", json!({ "genre": "Electronic" })),
        (
            "add_track_to_playlist",
            json!({
                "playlistId": "seed-playlist",
                "track": {
                    "title": "Teardrop",
                    "artist": "Massive Attack",
                    "duration": 330.0,
                    "source": "local",
                    "source_id": "seed-track-3",
                },
            }),
        ),
        ("create_playlist", json!({ "name": "Recorder Playlist" })),
        // --- scrobble (reads first; finishing Last.fm auth and saving the
        // ListenBrainz token mutate settings and must come last) ---
        ("lastfm_setup", json!({})),
        ("lastfm_get_status", json!({})),
        ("listenbrainz_get_status", json!({})),
        ("scrobble_get_status", json!({})),
        ("scrobble_flush_queue", json!({})),
        // Reads the stand only, but its token feeds the next case.
        ("lastfm_begin_auth", json!({})),
        // Mutating contracts — write settings, so ordered after the reads.
        ("lastfm_finish_auth", json!({ "token": "stand-token" })),
        ("listenbrainz_save_token", json!({ "token": "stand-token" })),
        // --- lyrics (LRCLIB via the stand; caches its answer in `Db`) ---
        (
            "get_lyrics",
            json!({
                "artist": "Massive Attack - Topic",
                "title": "Teardrop (Official Video)",
                "duration": 330.0,
            }),
        ),
        // --- media library (seeded rows; adding scans a folder that exists
        // but holds no music, so the result does not depend on the machine) ---
        ("library_folders", json!({})),
        ("library_search", json!({ "query": "", "limit": 500 })),
        ("library_add_folder", json!({ "path": "icons" })),
        // --- M3U (a link and a file that does not exist: the same anywhere) ---
        (
            "m3u_import",
            json!({ "path": "src/verify/golden/sample.m3u8" }),
        ),
        // --- SponsorBlock (via the stand; caches its answer in `Db`) ---
        ("get_skip_segments", json!({ "videoId": "kJQP7kiw5Fk" })),
        // --- radio (Radio Browser via the stand; saved stations from `Db`) ---
        ("radio_tags", json!({})),
        ("radio_by_tag", json!({ "tag": "jazz", "limit": 100 })),
        (
            "radio_search",
            json!({ "query": "Jazz", "tag": null, "country": null, "limit": 50 }),
        ),
        ("radio_top_stations", json!({ "limit": 100 })),
        ("radio_list_favorites", json!({})),
        ("radio_list_custom", json!({})),
    ]
}

/// Write-commands (no meaningful read response, so no `<cmd>.json`) whose
/// *argument shape* the shim still needs, so an L2 test can catch a renamed,
/// dropped, or retyped frontend argument the same way L1 already catches a
/// backend rename. Each args value here is a real payload the backend in
/// `mock_app()` is proven (by this file's tests) to accept.
pub(crate) fn write_command_cases() -> Vec<(&'static str, serde_json::Value)> {
    vec![
        // --- playlists (writes: Result<(), String>, nothing to pin but the
        // argument shape) ---
        (
            "save_session",
            json!({
                "tracks": [{
                    "title": "Session Track",
                    "artist": "Session Artist",
                    "duration": 200.0,
                    "source": "local",
                    "source_id": "args-shape-session",
                }],
            }),
        ),
        (
            "rename_track",
            json!({
                "trackId": "seed-track-1",
                "title": "Renamed Title",
                "artist": "Renamed Artist",
            }),
        ),
        (
            "update_track_source",
            json!({
                "trackId": "seed-track-1",
                "source": "youtube",
                "sourceId": "dQw4w9WgXcQ",
            }),
        ),
        ("library_add_folder", json!({ "path": "icons" })), // holds no music
        (
            "library_remove_folder",
            json!({ "path": "/goamp-seed/music" }),
        ),
        (
            "remove_track_from_playlist",
            json!({ "trackId": "seed-track-2" }),
        ),
        ("delete_playlist", json!({ "playlistId": "seed-playlist" })),
        (
            "record_track_listen",
            json!({
                "canonicalId": "args-shape-track",
                "source": "local",
                "startedAt": 0,
                "durationSecs": 200,
                "listenedSecs": 200,
                "completed": true,
                "skippedEarly": false,
            }),
        ),
        (
            "record_track_signal",
            json!({
                "canonicalId": "args-shape-track",
                "signal": 1,
                "scope": "global",
            }),
        ),
        (
            "set_track_like",
            json!({
                "canonicalId": "args-shape-track",
                "liked": true,
            }),
        ),
        // --- scrobble writes (Result<(), String>, argument shape only) ---
        (
            "lastfm_now_playing",
            json!({ "artist": "Stand Artist", "title": "Stand Title", "duration": 200 }),
        ),
        (
            "lastfm_scrobble",
            json!({ "artist": "Stand Artist", "title": "Stand Title", "timestamp": 1700000000, "duration": 200 }),
        ),
        (
            "lastfm_save_settings",
            json!({ "apiKey": "stand-api-key", "secret": "stand-secret" }),
        ),
        (
            "listenbrainz_now_playing",
            json!({ "artist": "Stand Artist", "title": "Stand Title" }),
        ),
        (
            "listenbrainz_scrobble",
            json!({ "artist": "Stand Artist", "title": "Stand Title", "timestamp": 1700000000, "duration": 200 }),
        ),
        ("listenbrainz_logout", json!({})),
        ("lastfm_logout", json!({})),
    ]
}
