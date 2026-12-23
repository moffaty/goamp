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
    "get_period_stats_cmd",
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
    // A second `RadioStreamState` consumer (`radio_now_playing` above is the
    // first), and a smoke test of an otherwise ungated subsystem. It locks
    // the in-memory segment `Vec` behind `RadioStreamState` and touches no
    // filesystem — the temp-root redirect is proven separately, by
    // `tempdirs.rs`'s test against Tauri's own `app_cache_dir()`.
    "radio_list_cached",
    // Radio Browser through the stand, and the saved stations: the Radio
    // window's tabs, replayed by the browser demo and the e2e tests.
    "radio_tags",
    "radio_by_tag",
    "radio_search",
    "radio_top_stations",
    "radio_list_favorites",
    "radio_list_custom",
    // The playlists cycle. All 12 take `State<Db>`, so none needed
    // genericization — the foundation's pass did not touch this file.
    // `list_playlists` and `load_session` are already above.
    "create_playlist",
    "get_playlist_tracks",
    "add_track_to_playlist",
    "remove_track_from_playlist",
    "delete_playlist",
    "save_session",
    "rename_track",
    "list_genres",
    "get_tracks_by_genre",
    "update_track_source",
    "lastfm_setup",
    "lastfm_begin_auth",
    "lastfm_finish_auth",
    "lastfm_logout",
    "lastfm_now_playing",
    "lastfm_scrobble",
    "lastfm_save_settings",
    "lastfm_get_status",
    "listenbrainz_save_token",
    "listenbrainz_get_status",
    "listenbrainz_logout",
    "listenbrainz_now_playing",
    "listenbrainz_scrobble",
    "scrobble_get_status",
    "scrobble_flush_queue",
    // The media library: reads, and scans over the folders in `Db`.
    "library_folders",
    "library_add_folder",
    "library_remove_folder",
    "library_rescan",
    "library_search",
    // Reads a playlist file into the database.
    "m3u_import",
    // Lyrics: reads LRCLIB (the stand's `/get` route) and caches in `Db`.
    "get_lyrics",
    // SponsorBlock: reads the stand's `/skipSegments` route, caches in `Db`.
    "get_skip_segments",
];

/// A mock app carrying the gate's commands and a fresh in-memory database.
pub fn mock_app() -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    // Must run before any command resolves a path, so every gate test's
    // filesystem writes land in the temp root instead of silently reaching
    // the developer's real `$HOME` — the same fail-closed argument
    // `net_base::resolve` makes for network overrides, made to hold by
    // construction here rather than by every test remembering to call it.
    crate::verify::tempdirs::ensure();

    let app = crate::manage_shared_state(mock_builder().invoke_handler(tauri::generate_handler![
        crate::feature_flags::feature_flags_list,
        crate::commands::playlists::list_playlists,
        crate::charts::get_top_tracks_cmd,
        crate::charts::get_period_stats_cmd,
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
        crate::radio::radio_tags,
        crate::radio::radio_by_tag,
        crate::radio::radio_search,
        crate::radio::radio_top_stations,
        crate::radio::radio_list_favorites,
        crate::radio::radio_list_custom,
        crate::commands::playlists::create_playlist,
        crate::commands::playlists::get_playlist_tracks,
        crate::commands::playlists::add_track_to_playlist,
        crate::commands::playlists::remove_track_from_playlist,
        crate::commands::playlists::delete_playlist,
        crate::commands::playlists::save_session,
        crate::commands::playlists::rename_track,
        crate::commands::playlists::list_genres,
        crate::commands::playlists::get_tracks_by_genre,
        crate::commands::playlists::update_track_source,
        crate::scrobble::lastfm_setup,
        crate::scrobble::lastfm_begin_auth,
        crate::scrobble::lastfm_finish_auth,
        crate::scrobble::lastfm_logout,
        crate::scrobble::lastfm_now_playing,
        crate::scrobble::lastfm_scrobble,
        crate::scrobble::lastfm_save_settings,
        crate::scrobble::lastfm_get_status,
        crate::scrobble::listenbrainz_save_token,
        crate::scrobble::listenbrainz_get_status,
        crate::scrobble::listenbrainz_logout,
        crate::scrobble::listenbrainz_now_playing,
        crate::scrobble::listenbrainz_scrobble,
        crate::scrobble::scrobble_get_status,
        crate::scrobble::scrobble_flush_queue,
        crate::library::library_folders,
        crate::library::library_add_folder,
        crate::library::library_remove_folder,
        crate::library::library_rescan,
        crate::library::library_search,
        crate::m3u::m3u_import,
        crate::lyrics::get_lyrics,
        crate::sponsorblock::get_skip_segments,
        // Not a `GATE_COMMANDS` entry — registered so
        // `resolve_track_id_reaches_the_stand_and_records_the_mbid`
        // (`track_id.rs`) can drive it over real IPC to prove the stand
        // actually serves a command (F1/F2 of the foundation review).
        crate::track_id::resolve_track_id,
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

    /// `radio_list_cached` answers over real IPC and reports an empty list
    /// against fresh in-memory `RadioStreamState` — a second consumer of the
    /// managed state, alongside `radio_now_playing` above. This does *not*
    /// exercise the temp-root redirect (`radio_list_cached` never touches
    /// the filesystem — see the comment on it in `GATE_COMMANDS`); that
    /// redirect is proven by `tempdirs.rs`'s
    /// `the_cache_dir_resolves_inside_the_temp_root`, which asserts against
    /// Tauri's own `app_cache_dir()`.
    #[test]
    fn radio_list_cached_answers_empty_over_ipc() {
        let (_app, webview) = mock_app();

        let res = invoke(&webview, "radio_list_cached", serde_json::json!({}))
            .expect("radio_list_cached must succeed with an empty cache");

        let rows = res.as_array().expect("the cached-segment list is an array");
        assert!(
            rows.is_empty(),
            "fresh in-memory RadioStreamState has no cached segments, got {rows:?}"
        );
    }
}
