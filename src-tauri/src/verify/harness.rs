use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindow, WebviewWindowBuilder};

/// The commands the gate invokes for real. Every name here must also appear in
/// the production handler in `lib.rs` — `verify::registration` enforces that.
pub const GATE_COMMANDS: &[&str] = &[
    "feature_flags_list",
    "list_playlists",
    "get_top_tracks_cmd",
    "get_community_charts_cmd",
    "get_hybrid_recommendations",
    "record_track_listen",
    "get_liked_tracks",
    "build_profile",
    "record_track_signal",
    "set_track_like",
    // Added while closing I2/Fix 3: both fire during cold start and were
    // previously unverified (throwing in the L2 shim, silently swallowed by
    // a `.catch()` in src/). Both are cheap to add for real: `load_session`
    // already only needs `State<Db>`, and `get_seed_enabled` was made
    // runtime-generic (see commands/youtube.rs) the same way the other 8
    // gate commands already were.
    "load_session",
    "get_seed_enabled",
    // The mood tabs boot path: `src/recommendations/mood-service.ts` used to
    // invoke `list_moods`/`create_mood`/`delete_mood`, none of which existed.
    // Gated so a rename on either side fails here instead of silently in a
    // `.catch()`. `list_tag_weights` backs the tag chips in
    // `src/settings/FeatureFlagsPanel.ts`.
    "list_mood_channels",
    "list_tag_weights",
    // The first command gated that reaches for a managed state other than
    // `Db` (`app.state::<RadioStreamState>()`). It is here to keep
    // `manage_shared_state` honest: drop a state from that function and this
    // command panics rather than failing quietly.
    "radio_now_playing",
    // The first gated command that touches the filesystem. It reads the
    // segment cache, so it exercises both the managed `RadioStreamState` and
    // the temp-root redirect without needing a recorded audio fixture.
    "radio_list_cached",
];

/// A mock app carrying the gate's commands and a fresh in-memory database.
pub fn mock_app() -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let app = crate::manage_shared_state(mock_builder().invoke_handler(tauri::generate_handler![
        crate::feature_flags::feature_flags_list,
        crate::commands::playlists::list_playlists,
        crate::charts::get_top_tracks_cmd,
        crate::charts::get_community_charts_cmd,
        crate::recommend::get_hybrid_recommendations,
        crate::history::record_track_listen,
        crate::history::get_liked_tracks,
        crate::taste_profile::build_profile,
        crate::commands::mood::record_track_signal,
        crate::history::set_track_like,
        crate::commands::playlists::load_session,
        crate::commands::youtube::get_seed_enabled,
        crate::recommend::list_mood_channels,
        crate::commands::mood::list_tag_weights,
        crate::radio::radio_now_playing,
        crate::radio::radio_list_cached,
    ]))
    .manage(crate::db::test_db())
    .build(mock_context(noop_assets()))
    .expect("failed to build mock app");

    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("failed to build mock webview");

    (app, webview)
}

/// Seeds a track's identity (artist/title) straight through the managed
/// database. Fixture setup, not the thing under test: the real
/// `resolve_track_id` command is async and can reach out to MusicBrainz, which
/// the offline constraint forbids. Everything under test still goes over IPC.
pub fn seed_identity(
    app: &App<MockRuntime>,
    canonical_id: &str,
    source: &str,
    source_id: &str,
    artist: &str,
    title: &str,
) {
    let db = app.state::<crate::db::Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "INSERT OR REPLACE INTO track_identity (canonical_id, source, source_id, artist, title)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![canonical_id, source, source_id, artist, title],
    )
    .expect("seeding track_identity must succeed");
}

/// Invoke a command through the real IPC path. `args` is the command's argument
/// object; pass `serde_json::json!({})` for none.
pub fn invoke(
    webview: &WebviewWindow<MockRuntime>,
    cmd: &str,
    args: serde_json::Value,
) -> Result<serde_json::Value, serde_json::Value> {
    tauri::test::get_ipc_response(
        webview,
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|b| {
        b.deserialize::<serde_json::Value>()
            .unwrap_or(serde_json::Value::Null)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feature_flags_list_answers_over_real_ipc() {
        let (_app, webview) = mock_app();

        let res = invoke(&webview, "feature_flags_list", serde_json::json!({}))
            .expect("feature_flags_list must succeed");

        assert!(res.is_array(), "expected an array of flags, got {res}");
    }

    #[test]
    fn every_gate_command_is_reachable() {
        let (_app, webview) = mock_app();

        for cmd in GATE_COMMANDS {
            // Empty args: most commands reject them, and that is fine. What must
            // never happen is Tauri reporting the command does not exist.
            if let Err(e) = invoke(&webview, cmd, serde_json::json!({})) {
                let msg = e.to_string();
                assert!(
                    !msg.contains("not found"),
                    "gate command `{cmd}` is not reachable over IPC: {msg}"
                );
            }
        }
    }

    /// `radio_now_playing` reaches for `RadioStreamState` inside its body via
    /// `app.state::<RadioStreamState>()`, which panics when that state was
    /// never managed. Production manages it; the mock must too, or every
    /// radio command is one `.state()` call away from killing the test
    /// process. This test is the proof that both builders agree.
    #[test]
    fn a_command_reaching_for_managed_state_answers_in_the_mock() {
        let (_app, webview) = mock_app();

        let res = invoke(&webview, "radio_now_playing", serde_json::json!({}))
            .expect("radio_now_playing must succeed with nothing playing");

        assert!(
            res.is_null(),
            "nothing is playing, so the response must be null, got {res}"
        );
    }

    /// A filesystem-touching command answers over IPC, and it does so inside
    /// the temporary root rather than the developer's home directory.
    #[test]
    fn a_filesystem_command_answers_inside_the_temp_root() {
        crate::verify::tempdirs::ensure();
        let (_app, webview) = mock_app();

        let res = invoke(&webview, "radio_list_cached", serde_json::json!({}))
            .expect("radio_list_cached must succeed with an empty cache");

        let rows = res.as_array().expect("the cached-segment list is an array");
        assert!(
            rows.is_empty(),
            "a fresh temp root has no cached segments, got {rows:?}"
        );
    }
}
