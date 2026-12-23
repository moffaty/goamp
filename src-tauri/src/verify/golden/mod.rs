use crate::verify::harness::{invoke, mock_app};
use std::path::PathBuf;
use tauri::Manager;

mod cases;

use cases::{cases, write_command_cases};

fn golden_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri has a parent")
        .join("e2e/golden")
}

/// Where per-command *argument shapes* live — separate from the response
/// goldens (`<cmd>.json`) so this can be added without touching the shape of
/// any existing golden file or its consumers (`e2e/golden/index.json` is
/// still built only from the top-level `<cmd>.json` response files).
fn args_dir() -> PathBuf {
    golden_dir().join("args")
}

/// Puts two completed listens in history so charts and recommendations have
/// something to return. Offsets are relative to now — never absolute dates —
/// so the week/month windows stay valid forever.
fn seed(
    app: &tauri::App<tauri::test::MockRuntime>,
    webview: &tauri::WebviewWindow<tauri::test::MockRuntime>,
) {
    let now = chrono::Utc::now().timestamp();
    for (id, artist, title, plays) in [
        ("aaa", "Portishead", "Roads", 3),
        ("bbb", "Massive Attack", "Angel", 1),
    ] {
        // Artist/title live in track_identity — record_track_listen does not
        // carry them — so seed identity directly, then record listens over IPC.
        crate::verify::harness::seed_identity(app, id, "local", id, artist, title);
        for i in 0..plays {
            invoke(
                webview,
                "record_track_listen",
                serde_json::json!({
                    "canonicalId": id,
                    "source": "local",
                    "startedAt": now - 3600 - i,
                    "durationSecs": 240,
                    "listenedSecs": 240,
                    "completed": true,
                    "skippedEarly": false,
                }),
            )
            .unwrap_or_else(|e| panic!("seeding {id} failed: {e}"));
        }
    }

    seed_library_rows(app);
    seed_playlist_rows(app);
    seed_scrobble_settings(app);
}

/// Inserts a playlist with a known id and two tracks directly via SQL.
///
/// Called from both `seed` (which the response-golden test uses) and
/// `argument_shapes_match_the_real_backend` (which runs its own fresh
/// `mock_app()`). Both tests need the playlist to exist before they
/// exercise `get_playlist_tracks` and `add_track_to_playlist`.
///
/// `create_playlist` generates a random uuid, so the seed cannot use the
/// command — it inserts directly. Timestamps are fixed rather than `now()`
/// for the same reason the goldens pin them.
fn seed_playlist_rows(app: &tauri::App<tauri::test::MockRuntime>) {
    let db = app.state::<crate::db::Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "INSERT OR REPLACE INTO playlists (id, name, created_at, updated_at, position)
         VALUES ('seed-playlist', 'Seeded Playlist', 1700000000, 1700000000, 1)",
        [],
    )
    .expect("seeding a playlist must succeed");

    for (id, position, title, artist, genre) in [
        ("seed-track-1", 0, "Roads", "Portishead", "Trip-Hop"),
        ("seed-track-2", 1, "Angel", "Massive Attack", "Electronic"),
    ] {
        conn.execute(
            "INSERT OR REPLACE INTO playlist_tracks
             (id, playlist_id, position, title, artist, duration, source, source_id, genre)
             VALUES (?1, 'seed-playlist', ?2, ?3, ?4, 240.0, 'local', ?1, ?5)",
            rusqlite::params![id, position, title, artist, genre],
        )
        .expect("seeding a playlist track must succeed");
    }
}

/// The library's rows, written directly: a scan would record this machine's
/// paths and file times.
fn seed_library_rows(app: &tauri::App<tauri::test::MockRuntime>) {
    let db = app.state::<crate::db::Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute_batch(
        "INSERT INTO library_folders (path, added_at) VALUES ('/goamp-seed/music', 1700000000);
         INSERT INTO library_tracks (path, title, artist, album, genre, duration, search) VALUES
         ('/goamp-seed/music/roads.mp3', 'Roads', 'Portishead', 'Dummy', 'Trip-Hop', 304.0,
          'portishead' || char(10) || 'dummy' || char(10) || 'roads'),
         ('/goamp-seed/music/angel.flac', 'Angel', 'Massive Attack', 'Mezzanine', NULL, 379.0,
          'massive attack' || char(10) || 'mezzanine' || char(10) || 'angel');",
    )
    .expect("seeding the library must succeed");
}

/// Seeds the settings scrobble reads and Last.fm writes depend on. Called
/// from both `seed` (for the response goldens) and
/// `argument_shapes_match_the_real_backend` (so the Last.fm write commands
/// reach the stand instead of erroring on a missing key). The values are
/// fixed so the goldens are byte-stable; they are the stand's fake
/// credentials, never real ones.
fn seed_scrobble_settings<R: tauri::Runtime>(app: &tauri::App<R>) {
    let db = app.state::<crate::db::Db>();
    db.set_setting("lastfm_api_key", "stand-api-key");
    db.set_setting("lastfm_secret", "stand-secret");
    db.set_setting("lastfm_session_key", "seed-session-key");
    db.set_setting("lastfm_user", "seed-lastfm-user");
    db.set_setting("listenbrainz_token", "seed-lb-token");
    db.set_setting("listenbrainz_username", "seed-lb-user");
}

/// Fields that cannot be byte-stable across two runs: uuids from
/// `Uuid::new_v4()`, timestamps from `SystemTime::now()`, and
/// `build_profile`'s `generated_at`.
const VOLATILE_KEYS: &[&str] = &["id", "created_at", "updated_at", "generated_at"];

/// Pins volatile fields to fixed sentinels, at every depth, so a golden
/// records a response's *shape* rather than the wall clock and a random
/// number generator.
///
/// The sentinel keeps the original JSON type — a string becomes
/// `"<pinned>"`, a number becomes `0` — so a field that changes from a
/// string id to a numeric one still reads as drift.
///
/// **What this deliberately gives up.** With every `id` pinned to one
/// sentinel, a golden can no longer see that two rows received *different*
/// ids. That is a behavioural property, and it belongs in a scenario:
/// `verify::scenarios::playlists` asserts it directly. A golden that tried
/// to carry it would be pinning a random number generator, which is how a
/// suite becomes flaky rather than how it becomes thorough.
fn normalize(mut value: serde_json::Value) -> serde_json::Value {
    match &mut value {
        serde_json::Value::Object(obj) => {
            for (key, slot) in obj.iter_mut() {
                if VOLATILE_KEYS.contains(&key.as_str()) {
                    *slot = match slot {
                        serde_json::Value::String(_) => serde_json::json!("<pinned>"),
                        _ => serde_json::json!(0),
                    };
                } else {
                    *slot = normalize(slot.take());
                }
            }
        }
        serde_json::Value::Array(items) => {
            for item in items.iter_mut() {
                *item = normalize(item.take());
            }
        }
        // Coerce whole-number floats (e.g. `330.0`) to integers (`330`).
        // serde_json serialises f64 values with a trailing `.0` when they are
        // whole numbers; Node's JSON.parse strips that suffix.  Without this
        // step the index-builder round-trip produces `330` while the
        // individual golden file still holds `330.0`, causing the
        // `golden_index_matches_the_individual_files` assertion to fail even
        // though the values are semantically identical.
        serde_json::Value::Number(n) => {
            if let Some(f) = n.as_f64() {
                if f.fract() == 0.0 && f >= i64::MIN as f64 && f <= i64::MAX as f64 {
                    value = serde_json::Value::Number((f as i64).into());
                }
            }
        }
        _ => {}
    }
    value
}

#[test]
fn golden_matches_the_real_backend() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();
    seed(&app, &webview);

    let regenerate = std::env::var("GOAMP_GOLDEN_REGENERATE").is_ok();
    std::fs::create_dir_all(golden_dir()).expect("golden dir is creatable");

    for (cmd, args) in cases() {
        let actual = invoke(&webview, cmd, args).unwrap_or_else(|e| panic!("`{cmd}` failed: {e}"));
        let actual = normalize(actual);
        let pretty = serde_json::to_string_pretty(&actual).expect("serializable");
        let path = golden_dir().join(format!("{cmd}.json"));

        if regenerate {
            std::fs::write(&path, format!("{pretty}\n")).expect("golden is writable");
            continue;
        }

        let expected = std::fs::read_to_string(&path)
            .unwrap_or_else(|_| panic!("missing golden for `{cmd}` — run `make verify-golden`"));
        assert_eq!(
            expected.trim(),
            pretty.trim(),
            "`{cmd}` drifted from its golden — run `make verify-golden` if the change is intended"
        );
    }
}

/// Records, per gate command, the argument shape the real backend accepted —
/// `e2e/golden/args/<cmd>.json`. `e2e/shim/tauri.ts` validates incoming L2
/// `invoke()` args against these shapes (exact key set, matching `typeof` per
/// value), so a frontend argument rename/drop/retype fails loudly in L2
/// instead of silently replaying golden data for the wrong request. Covers
/// every `cases()` command plus the write-commands that have no read
/// response to pin (`write_command_cases()`).
#[test]
fn argument_shapes_match_the_real_backend() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();
    crate::verify::harness::seed_identity(
        &app,
        "args-shape-track",
        "local",
        "args-shape-track",
        "Arg Shape",
        "Fixture Track",
    );
    seed_playlist_rows(&app);
    seed_scrobble_settings(&app);

    let regenerate = std::env::var("GOAMP_GOLDEN_REGENERATE").is_ok();
    std::fs::create_dir_all(args_dir()).expect("args dir is creatable");

    for (cmd, args) in cases().into_iter().chain(write_command_cases()) {
        // Prove the backend actually accepts this shape — the whole point is
        // that the recorded shape is one the real command signature agrees
        // with, not an arbitrary guess.
        invoke(&webview, cmd, args.clone())
            .unwrap_or_else(|e| panic!("`{cmd}` rejected its own recorded argument shape: {e}"));

        let pretty = serde_json::to_string_pretty(&args).expect("serializable");
        let path = args_dir().join(format!("{cmd}.json"));

        if regenerate {
            std::fs::write(&path, format!("{pretty}\n")).expect("args golden is writable");
            continue;
        }

        let expected = std::fs::read_to_string(&path).unwrap_or_else(|_| {
            panic!("missing argument-shape golden for `{cmd}` — run `make verify-golden`")
        });
        assert_eq!(
            expected.trim(),
            pretty.trim(),
            "`{cmd}`'s argument shape drifted — run `make verify-golden` if the change is intended"
        );
    }
}

/// `e2e/golden/index.json` (built by the `node -e` one-liner in
/// `make verify-golden`) is what the shim actually reads at L2. Nothing else
/// checks it still agrees with the individual `<cmd>.json` files it was
/// built from — a stale index would silently feed L2 old backend data while
/// L1 (which only reads the individual files) stayed green. This test reads
/// both the same way the index-builder does and requires them to match
/// exactly: same command set, same values.
#[test]
fn golden_index_matches_the_individual_files() {
    let index_path = golden_dir().join("index.json");
    let index_raw = std::fs::read_to_string(&index_path)
        .unwrap_or_else(|_| panic!("missing {index_path:?} — run `make verify-golden`"));
    let index: serde_json::Value =
        serde_json::from_str(&index_raw).expect("index.json must be valid JSON");
    let index = index.as_object().expect("index.json must be a JSON object");

    let mut expected_commands: Vec<&str> = cases().iter().map(|(cmd, _)| *cmd).collect();
    expected_commands.sort_unstable();
    let mut index_commands: Vec<&str> = index.keys().map(String::as_str).collect();
    index_commands.sort_unstable();
    assert_eq!(
        expected_commands, index_commands,
        "index.json's command set must match the individual golden files exactly"
    );

    for cmd in expected_commands {
        let path = golden_dir().join(format!("{cmd}.json"));
        let file_raw =
            std::fs::read_to_string(&path).unwrap_or_else(|_| panic!("missing golden for `{cmd}`"));
        let file_value: serde_json::Value = serde_json::from_str(&file_raw)
            .unwrap_or_else(|e| panic!("`{cmd}.json` is not valid JSON: {e}"));
        let index_value = index
            .get(cmd)
            .unwrap_or_else(|| panic!("`{cmd}` missing from index.json"));
        assert_eq!(
            &file_value, index_value,
            "index.json[\"{cmd}\"] no longer matches e2e/golden/{cmd}.json — run `make verify-golden`"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::normalize;

    /// The recorder must pin volatile fields wherever they appear — inside
    /// arrays and nested objects, not just at the top level of one object.
    /// Everything else must survive untouched, or a golden stops recording
    /// the shape it exists to record.
    #[test]
    fn normalize_pins_volatile_fields_at_every_depth() {
        let input = serde_json::json!([
            {
                "id": "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
                "name": "One",
                "created_at": 1_700_000_000,
                "updated_at": 1_700_000_005,
                "track_count": 0
            },
            {
                "id": "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
                "name": "Two",
                "created_at": 1_700_000_001,
                "updated_at": 1_700_000_009,
                "track_count": 1,
                "tracks": [
                    { "id": "9c5b94b1-35ad-49bb-b118-8e8fc24abf80", "position": 0, "title": "Roads" }
                ]
            }
        ]);

        let expected = serde_json::json!([
            {
                "id": "<pinned>",
                "name": "One",
                "created_at": 0,
                "updated_at": 0,
                "track_count": 0
            },
            {
                "id": "<pinned>",
                "name": "Two",
                "created_at": 0,
                "updated_at": 0,
                "track_count": 1,
                "tracks": [
                    { "id": "<pinned>", "position": 0, "title": "Roads" }
                ]
            }
        ]);

        assert_eq!(normalize(input), expected);
    }

    /// A pinned value keeps its JSON type, so a field that changes from a
    /// string id to a numeric one still shows up as drift.
    #[test]
    fn normalize_preserves_the_type_of_what_it_pins() {
        let pinned = normalize(serde_json::json!({ "id": 42, "generated_at": "yesterday" }));
        assert_eq!(
            pinned,
            serde_json::json!({ "id": 0, "generated_at": "<pinned>" })
        );
    }
}
