//! The recorded command/argument pairs the golden tests replay.
//!
//! Each subsystem cycle appends its entries here. Keep them grouped by
//! subsystem with a comment per group: this list is read far more often
//! than it is written, and an alphabetical soup of 100 entries tells a
//! reader nothing about which feature a case belongs to.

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
        ("get_community_charts_cmd", json!({ "limit": 50 })),
        ("get_hybrid_recommendations", json!({ "limit": 20 })),
        ("get_liked_tracks", json!({})),
        ("build_profile", json!({})),
        ("load_session", json!({})),
        ("get_seed_enabled", json!({})),
        ("list_mood_channels", json!({})),
        ("list_tag_weights", json!({ "scope": "global" })),
    ]
}

/// Write-commands (no meaningful read response, so no `<cmd>.json`) whose
/// *argument shape* the shim still needs, so an L2 test can catch a renamed,
/// dropped, or retyped frontend argument the same way L1 already catches a
/// backend rename. Each args value here is a real payload the backend in
/// `mock_app()` is proven (by this file's tests) to accept.
pub(crate) fn write_command_cases() -> Vec<(&'static str, serde_json::Value)> {
    vec![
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
    ]
}
