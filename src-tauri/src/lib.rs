#[cfg(desktop)]
use tauri::{Listener, Manager};

pub mod account;
mod aggregator;
#[cfg(target_os = "android")]
mod android;
mod asset_protocol;
mod audio_cache;
#[cfg(desktop)]
pub mod audio_check;
mod audio_protocol;
mod audius;
mod charts;
mod commands;
mod db;
#[cfg(desktop)]
mod discord;
mod event_log;
mod feature_flags;
#[cfg(desktop)]
mod fullscreen;
mod history;
mod http;
mod lan_remote;
mod library;
mod lyrics;
mod m3u;
mod md5;
#[cfg(not(target_os = "android"))]
mod media_keys;
mod mood_engine;
mod net_base;
#[cfg(desktop)]
mod node;
mod node_addr;
#[cfg(desktop)]
mod node_client;
mod p2p_consent;
#[cfg(desktop)]
mod p2p_search;
mod p2p_shared;
mod playlist_import;
mod radio;
mod recommend;
mod scrobble;
mod sponsorblock;
mod survey;
mod sybil;
mod taste_profile;
mod track_features;
mod track_id;
#[cfg(desktop)]
mod tray;
#[cfg(test)]
mod verify;
#[cfg(desktop)]
mod vk_window;
mod ytdlp_update;

/// Commands answer the player's own window only. The VK window (vk_window.rs)
/// shows somebody else's page, and Tauri lets any page of the app call them.
fn from_the_player<R: tauri::Runtime>(
    handler: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        if invoke.message.webview_ref().label() != "main" {
            invoke.resolver.reject("Not allowed from this window");
            return true;
        }
        handler(invoke)
    }
}

/// Every state the production builder manages, minus `Db`.
///
/// Both `run()` and the verification harness's `mock_app()` call this, so
/// for the states registered *inside this function* the two builders agree
/// by construction rather than by anyone remembering — there is nothing to
/// drift among the calls listed here. That guarantee is scoped to this
/// function's body, not to `run()` as a whole: nothing stops a future change
/// from adding a `.manage(X)` directly to `run()`'s builder chain instead of
/// here, and if that happens the mock silently falls behind again, with the
/// same per-command runtime panic as before this function existed. A parser
/// guard asserting `lib.rs` has no `.manage(` outside this function would
/// close that gap; deferred to a later cycle.
///
/// `Db` is deliberately not here, and is the single documented difference
/// between the two builders: production opens a file under the app data
/// directory inside `db::init(app)`, the mock opens `db::test_db()` in
/// memory.
pub fn manage_shared_state<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    let builder = builder.manage(radio::RadioStreamState::new());

    // The node sidecar runs only on desktop (Android: stage 3 of android-build).
    #[cfg(desktop)]
    let builder = builder.manage(node::NodeProcess::new());

    // Production registers this only off Android, and the mock must carry the
    // same condition — otherwise `update_media_metadata` panics on the one
    // platform where the state is absent.
    #[cfg(not(target_os = "android"))]
    let builder = builder.manage(media_keys::MediaControlsState::new());

    #[cfg(desktop)]
    let builder = builder
        .manage(discord::DiscordState::default())
        .manage(commands::lan_remote::LanRemote::default());
    #[cfg(mobile)]
    let builder = builder.manage(commands::lan_remote::LanClient::default());

    builder
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dsn = option_env!("GOAMP_SENTRY_DSN")
        .filter(|s| !s.is_empty())
        .and_then(|s| s.parse().ok());
    let _sentry_guard = sentry::init(sentry::ClientOptions {
        dsn,
        release: Some(concat!("goamp@", env!("CARGO_PKG_VERSION")).into()),
        ..Default::default()
    });

    let builder = tauri::Builder::default();

    // Must be the first plugin. A second launch brings the running player
    // back instead of starting another copy.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        tray::show_main(app);
    }));

    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init());

    // The updater and process restart exist only on desktop. Android updates
    // come as a new APK (android-distribution).
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    // yt-dlp in embedded Python, the media session, Export to Music.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::init());

    let builder = builder
        // Streaming audio for the autoplay queue — see audio_protocol.rs.
        .register_asynchronous_uri_scheme_protocol("goampaudio", audio_protocol::handle)
        // Files on disk, in place of Tauri's own handler — see asset_protocol.rs.
        .register_asynchronous_uri_scheme_protocol("asset", asset_protocol::handle);

    manage_shared_state(builder)
        .invoke_handler(from_the_player(tauri::generate_handler![
            #[cfg(desktop)]
            fullscreen::cover_taskbar,
            commands::account::account_create,
            event_log::log_append,
            event_log::log_folder,
            commands::account::account_current,
            commands::account::account_forget,
            commands::account::account_recover,
            commands::account::account_list_devices,
            commands::account::account_revoke_device,
            commands::account::remote_put_session,
            commands::account::remote_get_session,
            commands::account::remote_send_command,
            commands::account::remote_pull_commands,
            #[cfg(desktop)]
            commands::lan_remote::lan_remote_status,
            #[cfg(desktop)]
            commands::lan_remote::lan_remote_set_enabled,
            #[cfg(desktop)]
            commands::lan_remote::lan_remote_forget,
            #[cfg(desktop)]
            commands::lan_remote::lan_remote_answer,
            #[cfg(desktop)]
            commands::lan_remote::lan_remote_state,
            #[cfg(desktop)]
            commands::lan_remote::lan_remote_queue,
            #[cfg(mobile)]
            commands::lan_remote::remote_known,
            #[cfg(mobile)]
            commands::lan_remote::remote_forget,
            #[cfg(mobile)]
            commands::lan_remote::remote_find,
            #[cfg(mobile)]
            commands::lan_remote::remote_connect,
            #[cfg(mobile)]
            commands::lan_remote::remote_send,
            #[cfg(mobile)]
            commands::lan_remote::remote_close,
            commands::files::scan_directory,
            commands::files::read_metadata,
            commands::youtube::search_youtube,
            commands::youtube::import_playlist,
            commands::youtube::download_track,
            p2p_consent::p2p_choices,
            p2p_consent::p2p_choose,
            p2p_shared::p2p_shared_list,
            p2p_shared::p2p_share_files,
            p2p_shared::p2p_share_folder,
            #[cfg(desktop)]
            p2p_search::p2p_find,
            #[cfg(desktop)]
            p2p_search::p2p_get,
            #[cfg(desktop)]
            p2p_search::p2p_stop,
            #[cfg(desktop)]
            p2p_search::p2p_not_it,
            commands::youtube::extract_audio,
            audio_cache::audio_cache_size,
            audio_cache::audio_cache_clear,
            commands::youtube::extract_audio_url,
            commands::youtube::extract_audio_stream_url,
            commands::youtube::get_chapters,
            playlist_import::external_playlist,
            commands::playlists::create_playlist,
            commands::playlists::list_playlists,
            commands::playlists::get_playlist_tracks,
            commands::playlists::add_track_to_playlist,
            commands::playlists::remove_track_from_playlist,
            commands::playlists::delete_playlist,
            commands::playlists::save_session,
            commands::playlists::load_session,
            commands::playlists::rename_track,
            #[cfg(desktop)]
            tray::update_tray_tooltip,
            #[cfg(desktop)]
            tray::set_tray_labels,
            #[cfg(desktop)]
            discord::discord_set_activity,
            #[cfg(desktop)]
            discord::discord_clear,
            #[cfg(desktop)]
            discord::discord_available,
            #[cfg(not(target_os = "android"))]
            media_keys::update_media_metadata,
            #[cfg(not(target_os = "android"))]
            media_keys::update_media_playback,
            #[cfg(target_os = "android")]
            android::update_media_metadata,
            #[cfg(target_os = "android")]
            android::update_media_playback,
            #[cfg(target_os = "android")]
            android::export_to_music,
            #[cfg(target_os = "android")]
            android::set_bar_colors,
            scrobble::lastfm_setup,
            scrobble::lastfm_begin_auth,
            scrobble::lastfm_finish_auth,
            scrobble::lastfm_logout,
            scrobble::lastfm_now_playing,
            scrobble::lastfm_scrobble,
            scrobble::lastfm_save_settings,
            scrobble::lastfm_get_status,
            scrobble::listenbrainz_save_token,
            scrobble::listenbrainz_get_status,
            scrobble::listenbrainz_logout,
            scrobble::listenbrainz_now_playing,
            scrobble::listenbrainz_scrobble,
            scrobble::scrobble_get_status,
            scrobble::scrobble_flush_queue,
            commands::playlists::update_track_source,
            commands::playlists::list_genres,
            commands::playlists::get_tracks_by_genre,
            commands::youtube::youtube_set_cookies,
            commands::youtube::youtube_get_cookies,
            commands::youtube::youtube_clear_cookies,
            commands::youtube::youtube_get_playlist,
            feature_flags::feature_flags_list,
            feature_flags::feature_flags_set,
            feature_flags::feature_flag_get,
            radio::radio_search,
            radio::radio_top_stations,
            radio::radio_by_tag,
            radio::radio_tags,
            radio::radio_add_favorite,
            radio::radio_remove_favorite,
            radio::radio_list_favorites,
            radio::radio_add_custom,
            radio::radio_remove_custom,
            radio::radio_list_custom,
            radio::radio_play,
            radio::radio_stop,
            radio::radio_now_playing,
            radio::radio_list_cached,
            radio::radio_save_segment,
            radio::radio_save_last_secs,
            track_id::resolve_track_id,
            history::record_track_listen,
            history::set_track_like,
            history::remove_track_like,
            history::get_track_stats,
            history::get_liked_tracks,
            charts::get_top_tracks_cmd,
            charts::get_period_stats_cmd,
            charts::get_community_charts_cmd,
            survey::survey_get_pending,
            survey::survey_respond,
            survey::survey_skip,
            survey::survey_mark_shown,
            taste_profile::build_profile,
            aggregator::sync_profile,
            aggregator::get_taste_sharing,
            aggregator::set_taste_sharing,
            aggregator::get_recommendations,
            recommend::get_hybrid_recommendations,
            recommend::get_coldstart_recommendations,
            recommend::list_mood_channels,
            recommend::create_mood_channel,
            recommend::add_seed_track,
            recommend::delete_mood_channel,
            commands::mood::record_mood_play,
            commands::mood::get_mood_track_scores,
            commands::mood::record_track_signal,
            commands::mood::delete_track_signal,
            commands::mood::set_tag_weight,
            commands::mood::get_tag_weight,
            commands::mood::list_tag_weights,
            commands::mood::delete_tag_weight,
            mood_engine::generate_mood_queue,
            mood_engine::update_mood_centroid,
            commands::window::window_send_to_back,
            commands::window::cursor_position,
            commands::p2p::p2p_health,
            commands::p2p::p2p_peers,
            commands::p2p::p2p_catalog_search,
            commands::p2p::p2p_catalog_announce,
            m3u::m3u_import,
            m3u::m3u_export,
            library::library_folders,
            library::library_add_folder,
            library::library_remove_folder,
            library::library_rescan,
            library::library_search,
            lyrics::get_lyrics,
            sponsorblock::get_skip_segments,
            #[cfg(desktop)]
            node::node_stop,
            #[cfg(desktop)]
            node::node_start,
        ]))
        .setup(|app| {
            db::init(app)?;
            audio_cache::tidy_at_start(app.handle());

            // Keep yt-dlp current: YouTube breaks old versions within weeks.
            // On Android this updates the zipapp the embedded Python imports.
            ytdlp_update::spawn_background(app.handle().clone());

            // Spawn the GOAMP P2P node sidecar (desktop only)
            #[cfg(desktop)]
            if let Err(e) = node::start_node(app.handle()) {
                eprintln!("[goamp] failed to start node sidecar: {e}");
            }

            #[cfg(desktop)]
            {
                let node_app = app.handle().clone();
                app.handle().listen("goamp-node:ready", move |_event| {
                    node_client::start(node_app.clone());
                });

                let handle = app.handle();
                tray::setup(handle).expect("failed to setup tray");

                let remote_app = handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = commands::lan_remote::start(&remote_app).await {
                        eprintln!("[lan_remote] {e}");
                    }
                });

                #[cfg(not(target_os = "android"))]
                media_keys::setup(handle);

                let window = app.get_webview_window("main").unwrap();

                // Close-to-tray: hide window instead of closing
                let app_handle = handle.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        if let Some(w) = app_handle.get_webview_window("main") {
                            let _ = w.hide();
                        }
                    }
                });

                let _ = window.maximize();
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // The node sidecar is a separate process: without this it outlives
            // the app, and its locked .exe breaks the next update's installer.
            if let tauri::RunEvent::Exit = event {
                #[cfg(desktop)]
                app.state::<node::NodeProcess>().kill();
                #[cfg(not(desktop))]
                let _ = app;
            }
            // Clicking the Dock icon brings a hidden player back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                tray::show_main(app);
            }
        });
}
