use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;

pub struct Db(pub Mutex<Connection>);

impl Db {
    pub fn get_setting(&self, key: &str) -> Option<String> {
        let conn = self.0.lock().unwrap_or_else(|e| e.into_inner());
        conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
            row.get(0)
        })
        .ok()
    }

    pub fn set_setting(&self, key: &str, value: &str) {
        let conn = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let _ = conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
            [key, value],
        );
    }
}

pub fn init(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let db_path = db_path(app);
    let conn = match open(&db_path) {
        Ok(conn) => conn,
        Err(e) => open_after_asking(&db_path, e)?,
    };
    app.manage(Db(Mutex::new(conn)));
    eprintln!("[GOAMP] SQLite initialized at {}", db_path.display());
    Ok(())
}

fn open(path: &Path) -> Result<Connection, rusqlite::Error> {
    let conn = Connection::open(path)?;
    // In one go: a slow disk needs seconds to save each table by itself.
    let tx = conn.unchecked_transaction()?;
    migrate(&tx)?;
    tx.commit()?;
    Ok(conn)
}

/// The file itself is broken, as apart from a full disk or a lock.
fn is_damaged(e: &rusqlite::Error) -> bool {
    matches!(
        e.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)
    )
}

/// Puts the broken file aside, never away, and starts an empty one.
fn start_anew(path: &Path) -> Result<Connection, Box<dyn std::error::Error>> {
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    for tail in ["", "-wal", "-shm"] {
        let from = PathBuf::from(format!("{}{tail}", path.display()));
        if from.exists() {
            std::fs::rename(&from, format!("{}.damaged-{stamp}{tail}", path.display()))?;
        }
    }
    Ok(open(path)?)
}

/// Says why the player cannot start instead of just not appearing. The page
/// with the user's language is not up yet, so both languages are shown.
#[cfg(desktop)]
fn open_after_asking(
    path: &Path,
    e: rusqlite::Error,
) -> Result<Connection, Box<dyn std::error::Error>> {
    use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
    let damaged = is_damaged(&e);
    let (ru, en) = if damaged {
        (
            "Файл с плейлистами и историей повреждён. Начать с пустого? Старый файл останется рядом.",
            "The file with your playlists and history is damaged. Start with an empty one? The old file stays next to it.",
        )
    } else {
        (
            "GOAMP не может открыть файл с плейлистами и историей. Проверьте место на диске и доступ к папке, затем запустите GOAMP снова.",
            "GOAMP cannot open the file with your playlists and history. Check the disk space and access to the folder, then start GOAMP again.",
        )
    };
    let answer = MessageDialog::new()
        .set_level(MessageLevel::Error)
        .set_title("GOAMP")
        .set_description(format!("{ru}\n\n{en}\n\n{}\n{e}", path.display()))
        .set_buttons(if damaged {
            MessageButtons::YesNo
        } else {
            MessageButtons::Ok
        })
        .show();
    if damaged && answer == MessageDialogResult::Yes {
        return start_anew(path);
    }
    std::process::exit(1);
}

#[cfg(not(desktop))]
fn open_after_asking(
    path: &Path,
    e: rusqlite::Error,
) -> Result<Connection, Box<dyn std::error::Error>> {
    if is_damaged(&e) {
        return start_anew(path);
    }
    Err(e.into())
}

fn db_path(app: &tauri::App) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .expect("failed to get app data dir");
    std::fs::create_dir_all(&dir).ok();
    dir.join("goamp.db")
}

/// Create an in-memory database for tests.
#[cfg(test)]
pub fn test_db() -> Db {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    Db(Mutex::new(conn))
}

/// Adds a column unless it is there; says whether it did.
fn add_column(
    conn: &Connection,
    table: &str,
    column: &str,
    kind: &str,
) -> Result<bool, rusqlite::Error> {
    let there: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
        [table, column],
        |r| r.get(0),
    )?;
    if !there {
        conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {kind};"))?;
    }
    Ok(!there)
}

fn migrate(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS playlists (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
            position INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS playlist_tracks (
            id TEXT PRIMARY KEY,
            playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            position INTEGER NOT NULL DEFAULT 0,
            title TEXT NOT NULL,
            artist TEXT NOT NULL DEFAULT '',
            duration REAL NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'local',
            source_id TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_playlist_tracks_playlist
            ON playlist_tracks(playlist_id, position);

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS scrobble_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            artist TEXT NOT NULL,
            track TEXT NOT NULL,
            album TEXT NOT NULL DEFAULT '',
            timestamp INTEGER NOT NULL,
            duration INTEGER NOT NULL DEFAULT 0,
            service TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_scrobble_queue_status
            ON scrobble_queue(status, service);

        CREATE TABLE IF NOT EXISTS feature_flags (
            key TEXT PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 1,
            description TEXT NOT NULL DEFAULT ''
        );

        -- Default feature flags
        INSERT OR IGNORE INTO feature_flags (key, enabled, description) VALUES
            ('youtube_search', 1, 'YouTube search and playback'),
            ('soundcloud_search', 1, 'SoundCloud search'),
            ('lastfm_scrobble', 1, 'Last.fm scrobbling'),
            ('listenbrainz_scrobble', 1, 'ListenBrainz scrobbling'),
            ('visualizer', 1, 'Butterchurn visualizer'),
            ('media_keys', 1, 'System media keys / MPRIS'),
            ('system_tray', 1, 'System tray icon'),
            ('auto_scrobble', 1, 'Auto-scrobble after 50% or 4 min'),
            ('recommendations', 1, 'GOAMP recommendations and mood radio');

        -- Special system playlist for last session
        INSERT OR IGNORE INTO playlists (id, name, position)
            VALUES ('__last_session__', 'Last Session', -1);
        ",
    )?;

    // Migration: metadata columns, each on its own: an update that was cut off
    // may have added only some of them.
    for column in [
        "album",
        "original_title",
        "original_artist",
        "cover",
        "genre",
    ] {
        add_column(conn, "playlist_tracks", column, "TEXT NOT NULL DEFAULT ''")?;
    }

    // Migration: radio tables
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS radio_favorites (
            stationuuid TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            added_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE TABLE IF NOT EXISTS radio_custom (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            url TEXT NOT NULL,
            tags TEXT NOT NULL DEFAULT '',
            added_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
        ",
    )?;

    // Migration: track identity & recommendation tables
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS track_identity (
            canonical_id TEXT NOT NULL,
            source TEXT NOT NULL,
            source_id TEXT NOT NULL,
            artist TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            duration REAL NOT NULL DEFAULT 0,
            musicbrainz_id TEXT,
            acoustid TEXT,
            peer_count INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
            PRIMARY KEY (source, source_id)
        );

        CREATE INDEX IF NOT EXISTS idx_track_identity_canonical
            ON track_identity(canonical_id);
        CREATE INDEX IF NOT EXISTS idx_track_identity_musicbrainz
            ON track_identity(musicbrainz_id) WHERE musicbrainz_id IS NOT NULL;

        CREATE TABLE IF NOT EXISTS listen_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            canonical_id TEXT NOT NULL,
            source TEXT NOT NULL,
            started_at INTEGER NOT NULL,
            duration_secs INTEGER NOT NULL DEFAULT 0,
            listened_secs INTEGER NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            skipped_early INTEGER NOT NULL DEFAULT 0,
            context_hour INTEGER NOT NULL DEFAULT 0,
            context_weekday INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_listen_history_canonical
            ON listen_history(canonical_id);
        CREATE INDEX IF NOT EXISTS idx_listen_history_time
            ON listen_history(started_at);

        CREATE TABLE IF NOT EXISTS track_likes (
            canonical_id TEXT PRIMARY KEY,
            liked INTEGER NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS surveys (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            survey_type TEXT NOT NULL,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            shown INTEGER NOT NULL DEFAULT 0,
            answered INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS survey_responses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
            response TEXT NOT NULL,
            responded_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
        ",
    )?;

    // Migration: mood channels
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS mood_channels (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            seed_tracks TEXT NOT NULL DEFAULT '[]',
            filters TEXT NOT NULL DEFAULT '{}',
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            is_default INTEGER NOT NULL DEFAULT 0
        );

        INSERT OR IGNORE INTO mood_channels (id, name, description, is_default) VALUES
            ('calm', 'Calm', 'Relaxing and ambient music', 1),
            ('energetic', 'Energetic', 'Upbeat and driving tracks', 1),
            ('focus', 'Focus', 'Music for concentration', 1),
            ('discovery', 'Discovery', 'New tracks from recommendations', 1);
        ",
    )?;

    // Migration: mood scoring tables (mood_track_scores, track_features, mood_centroids, track_signals, tag_weights)
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS mood_track_scores (
            mood_id TEXT NOT NULL,
            canonical_id TEXT NOT NULL,
            play_count INTEGER DEFAULT 0,
            completion_rate REAL DEFAULT 0.0,
            skip_rate REAL DEFAULT 0.0,
            last_played_at INTEGER,
            PRIMARY KEY (mood_id, canonical_id)
        );

        CREATE TABLE IF NOT EXISTS track_features (
            canonical_id TEXT PRIMARY KEY,
            tags_json TEXT NOT NULL DEFAULT '{}',
            feature_vec TEXT NOT NULL DEFAULT '[]',
            fetched_at INTEGER DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS mood_centroids (
            mood_id TEXT PRIMARY KEY,
            centroid_vec TEXT NOT NULL DEFAULT '[]',
            track_count INTEGER DEFAULT 0,
            updated_at INTEGER DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS track_signals (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            canonical_id TEXT NOT NULL,
            signal INTEGER NOT NULL,
            scope TEXT NOT NULL,
            tag_penalty_applied INTEGER DEFAULT 0,
            created_at INTEGER DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS tag_weights (
            tag TEXT NOT NULL,
            scope TEXT NOT NULL,
            weight REAL NOT NULL DEFAULT 1.0,
            PRIMARY KEY (tag, scope)
        );
        ",
    )?;

    // Migration: add seed_tags to mood_channels (safe — only if column missing)
    if add_column(
        conn,
        "mood_channels",
        "seed_tags",
        "TEXT NOT NULL DEFAULT '[]'",
    )? {
        conn.execute_batch(
            "UPDATE mood_channels SET seed_tags = '[\"chill\",\"ambient\",\"acoustic\",\"sleep\",\"relaxing\",\"meditation\"]' WHERE id = 'calm';
             UPDATE mood_channels SET seed_tags = '[\"energetic\",\"workout\",\"upbeat\",\"dance\",\"hype\",\"party\"]' WHERE id = 'energetic';
             UPDATE mood_channels SET seed_tags = '[\"focus\",\"concentration\",\"study\",\"instrumental\"]' WHERE id = 'focus';
             UPDATE mood_channels SET seed_tags = '[\"obscure\",\"underground\",\"experimental\",\"rare\"]' WHERE id = 'discovery';",
        )?;
    }

    // Migration: add source_mood to listen_history (safe — only if column missing)
    add_column(conn, "listen_history", "source_mood", "TEXT NULL")?;

    // Migration: aggregation tables
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS peer_profiles (
            profile_hash TEXT PRIMARY KEY,
            profile_data TEXT NOT NULL,
            received_at INTEGER NOT NULL DEFAULT (unixepoch())
        );

        CREATE TABLE IF NOT EXISTS recommendation_cache (
            canonical_id TEXT PRIMARY KEY,
            score REAL NOT NULL,
            source TEXT NOT NULL,
            metadata TEXT NOT NULL DEFAULT '{}',
            cached_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
        ",
    )?;

    crate::lyrics::ensure_table(conn)?;
    crate::library::migrate(conn)?;
    crate::p2p_shared::migrate(conn)?;
    crate::sponsorblock::ensure_table(conn)?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_migration_creates_tables() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        // Verify all tables exist
        let tables: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .filter_map(|r| r.ok())
            .collect();

        assert!(tables.contains(&"playlists".to_string()));
        assert!(tables.contains(&"playlist_tracks".to_string()));
        assert!(tables.contains(&"settings".to_string()));
        assert!(tables.contains(&"scrobble_queue".to_string()));
        assert!(tables.contains(&"feature_flags".to_string()));
        assert!(tables.contains(&"track_identity".to_string()));
        assert!(tables.contains(&"listen_history".to_string()));
        assert!(tables.contains(&"track_likes".to_string()));
        assert!(tables.contains(&"surveys".to_string()));
        assert!(tables.contains(&"survey_responses".to_string()));
        assert!(tables.contains(&"peer_profiles".to_string()));
        assert!(tables.contains(&"recommendation_cache".to_string()));
        assert!(tables.contains(&"mood_channels".to_string()));
        assert!(tables.contains(&"mood_track_scores".to_string()));
        assert!(tables.contains(&"track_features".to_string()));
        assert!(tables.contains(&"mood_centroids".to_string()));
        assert!(tables.contains(&"track_signals".to_string()));
        assert!(tables.contains(&"tag_weights".to_string()));
    }

    #[test]
    fn test_mood_track_scores_table() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO mood_track_scores (mood_id, canonical_id, play_count, completion_rate, skip_rate)
             VALUES ('calm', 'hash_abc', 3, 0.85, 0.1)",
            [],
        ).unwrap();
        let rate: f64 = conn.query_row(
            "SELECT completion_rate FROM mood_track_scores WHERE mood_id='calm' AND canonical_id='hash_abc'",
            [], |r| r.get(0),
        ).unwrap();
        assert!((rate - 0.85).abs() < 0.001);
    }

    #[test]
    fn test_track_features_table() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO track_features (canonical_id, tags_json, feature_vec) VALUES ('h1', '{\"chill\":0.8}', '[0.1,0.2]')",
            [],
        ).unwrap();
        let vec_str: String = conn
            .query_row(
                "SELECT feature_vec FROM track_features WHERE canonical_id='h1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(vec_str, "[0.1,0.2]");
    }

    #[test]
    fn test_track_signals_table() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO track_signals (canonical_id, signal, scope) VALUES ('hash_abc', -1, 'global')",
            [],
        ).unwrap();
        let sig: i32 = conn
            .query_row(
                "SELECT signal FROM track_signals WHERE canonical_id='hash_abc'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(sig, -1);
    }

    #[test]
    fn test_tag_weights_table() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO tag_weights (tag, scope, weight) VALUES ('ambient', 'global', 0.2)",
            [],
        )
        .unwrap();
        let w: f64 = conn
            .query_row(
                "SELECT weight FROM tag_weights WHERE tag='ambient' AND scope='global'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!((w - 0.2).abs() < 0.001);
    }

    #[test]
    fn test_mood_channels_have_seed_tags() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        let seed_tags: String = conn
            .query_row(
                "SELECT seed_tags FROM mood_channels WHERE id='calm'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(seed_tags.contains("chill"));
    }

    #[test]
    fn test_default_feature_flags() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        let count: i32 = conn
            .query_row("SELECT COUNT(*) FROM feature_flags", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 9);

        // All default flags should be enabled
        let disabled: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM feature_flags WHERE enabled = 0",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(disabled, 0);
    }

    #[test]
    fn test_last_session_playlist_created() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        let name: String = conn
            .query_row(
                "SELECT name FROM playlists WHERE id = '__last_session__'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(name, "Last Session");
    }

    #[test]
    fn test_migration_is_idempotent() {
        let conn = Connection::open_in_memory().unwrap();
        migrate(&conn).unwrap();
        migrate(&conn).unwrap(); // should not fail

        let count: i32 = conn
            .query_row("SELECT COUNT(*) FROM feature_flags", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 9); // INSERT OR IGNORE — no duplicates
    }

    #[test]
    fn test_settings_crud() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        // Insert
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('test_key', 'test_value')",
            [],
        )
        .unwrap();

        let val: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'test_key'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(val, "test_value");

        // Update
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('test_key', 'updated')",
            [],
        )
        .unwrap();

        let val: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'test_key'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(val, "updated");
    }

    #[test]
    fn test_scrobble_queue_operations() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        // Insert items
        conn.execute(
            "INSERT INTO scrobble_queue (artist, track, timestamp, duration, service) VALUES ('Artist1', 'Track1', 1000, 300, 'lastfm')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO scrobble_queue (artist, track, timestamp, duration, service) VALUES ('Artist2', 'Track2', 2000, 200, 'listenbrainz')",
            [],
        )
        .unwrap();

        // Count pending
        let count: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM scrobble_queue WHERE status = 'pending'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);

        // Increment attempts
        conn.execute(
            "UPDATE scrobble_queue SET attempts = attempts + 1 WHERE artist = 'Artist1'",
            [],
        )
        .unwrap();

        let attempts: i32 = conn
            .query_row(
                "SELECT attempts FROM scrobble_queue WHERE artist = 'Artist1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(attempts, 1);

        // Items with attempts >= 10 should be excluded by flush query
        conn.execute(
            "UPDATE scrobble_queue SET attempts = 10 WHERE artist = 'Artist1'",
            [],
        )
        .unwrap();

        let pending: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM scrobble_queue WHERE status = 'pending' AND attempts < 10",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(pending, 1); // only Artist2
    }

    #[test]
    fn test_feature_flag_toggle() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        // Disable a flag
        conn.execute(
            "UPDATE feature_flags SET enabled = 0 WHERE key = 'youtube_search'",
            [],
        )
        .unwrap();

        let enabled: i32 = conn
            .query_row(
                "SELECT enabled FROM feature_flags WHERE key = 'youtube_search'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(enabled, 0);

        // Re-enable
        conn.execute(
            "UPDATE feature_flags SET enabled = 1 WHERE key = 'youtube_search'",
            [],
        )
        .unwrap();

        let enabled: i32 = conn
            .query_row(
                "SELECT enabled FROM feature_flags WHERE key = 'youtube_search'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(enabled, 1);
    }

    #[test]
    fn test_radio_tables_exist() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        // Insert a favorite
        conn.execute(
            "INSERT INTO radio_favorites (stationuuid, data) VALUES ('test-uuid', '{}')",
            [],
        )
        .unwrap();
        let count: i32 = conn
            .query_row("SELECT COUNT(*) FROM radio_favorites", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);

        // Insert a custom station
        conn.execute(
            "INSERT INTO radio_custom (id, name, url, tags) VALUES ('c1', 'My Station', 'http://example.com/stream', 'rock')",
            [],
        )
        .unwrap();
        let count: i32 = conn
            .query_row("SELECT COUNT(*) FROM radio_custom", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn test_track_identity_table_exists() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        conn.execute(
            "INSERT INTO track_identity (canonical_id, source, source_id, artist, title, duration, musicbrainz_id, acoustid)
             VALUES ('hash_abc', 'youtube', 'dQw4w9WgXcQ', 'Rick Astley', 'Never Gonna Give You Up', 213.0, 'mb-123', NULL)",
            [],
        ).unwrap();

        let canonical: String = conn.query_row(
            "SELECT canonical_id FROM track_identity WHERE source = 'youtube' AND source_id = 'dQw4w9WgXcQ'",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(canonical, "hash_abc");
    }

    #[test]
    fn test_listen_history_table_exists() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        conn.execute(
            "INSERT INTO listen_history (canonical_id, source, started_at, duration_secs, listened_secs, completed, skipped_early, context_hour, context_weekday)
             VALUES ('hash_abc', 'youtube', 1712200000, 213, 200, 1, 0, 14, 5)",
            [],
        ).unwrap();

        let count: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM listen_history WHERE canonical_id = 'hash_abc'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn test_track_likes_table_exists() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        conn.execute(
            "INSERT INTO track_likes (canonical_id, liked, created_at) VALUES ('hash_abc', 1, 1712200000)",
            [],
        ).unwrap();

        let liked: i32 = conn
            .query_row(
                "SELECT liked FROM track_likes WHERE canonical_id = 'hash_abc'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(liked, 1);
    }

    #[test]
    fn test_track_identity_unique_source_pair() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        conn.execute(
            "INSERT INTO track_identity (canonical_id, source, source_id, artist, title, duration)
             VALUES ('hash_1', 'youtube', 'vid1', 'A', 'B', 180.0)",
            [],
        )
        .unwrap();

        let result = conn.execute(
            "INSERT INTO track_identity (canonical_id, source, source_id, artist, title, duration)
             VALUES ('hash_2', 'youtube', 'vid1', 'A', 'B', 180.0)",
            [],
        );
        assert!(result.is_err());
    }

    #[test]
    fn test_peer_profiles_table_exists() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO peer_profiles (profile_hash, profile_data, received_at) VALUES ('abc', '{}', 1712200000)",
            [],
        ).unwrap();
        let count: i32 = conn
            .query_row("SELECT COUNT(*) FROM peer_profiles", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn test_mood_channels_table_exists() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO mood_channels (id, name, description, seed_tracks, filters)
             VALUES ('ch1', 'Focus', 'Music for deep work', '[]', '{}')",
            [],
        )
        .unwrap();
        let name: String = conn
            .query_row(
                "SELECT name FROM mood_channels WHERE id = 'ch1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(name, "Focus");
    }

    #[test]
    fn test_recommendation_cache_table_exists() {
        let db = test_db();
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO recommendation_cache (canonical_id, score, source, cached_at) VALUES ('hash_abc', 0.95, 'collaborative', 1712200000)",
            [],
        ).unwrap();
        let score: f64 = conn
            .query_row(
                "SELECT score FROM recommendation_cache WHERE canonical_id = 'hash_abc'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!((score - 0.95).abs() < f64::EPSILON);
    }

    #[test]
    fn test_playlist_cascade_delete() {
        let db = test_db();
        let conn = db.0.lock().unwrap();

        // Enable foreign keys
        conn.execute("PRAGMA foreign_keys = ON", []).unwrap();

        conn.execute(
            "INSERT INTO playlists (id, name) VALUES ('pl1', 'Test Playlist')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO playlist_tracks (id, playlist_id, title, source, source_id) VALUES ('t1', 'pl1', 'Track 1', 'local', '/path')",
            [],
        )
        .unwrap();

        // Delete playlist
        conn.execute("DELETE FROM playlists WHERE id = 'pl1'", [])
            .unwrap();

        // Tracks should be cascade deleted
        let count: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id = 'pl1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
    }
}

#[cfg(test)]
mod start_tests {
    use super::*;

    fn folder() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("goamp-db-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn an_update_that_was_cut_off_is_finished() {
        let dir = folder();
        let path = dir.join("goamp.db");
        let conn = open(&path).unwrap();
        conn.execute_batch(
            "ALTER TABLE playlist_tracks DROP COLUMN cover;
             ALTER TABLE playlist_tracks DROP COLUMN genre;",
        )
        .unwrap();
        drop(conn);
        let conn = open(&path).unwrap();
        assert!(conn
            .prepare("SELECT album, cover, genre FROM playlist_tracks")
            .is_ok());
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_damaged_file_is_put_aside_and_kept() {
        let dir = folder();
        let path = dir.join("goamp.db");
        std::fs::write(&path, vec![7u8; 4096]).unwrap();
        let e = open(&path).unwrap_err();
        assert!(is_damaged(&e), "{e}");
        assert!(start_anew(&path).is_ok());
        let kept = std::fs::read_dir(&dir).unwrap().flatten().any(|f| {
            f.file_name().to_string_lossy().contains(".damaged-")
                && std::fs::read(f.path()).unwrap() == vec![7u8; 4096]
        });
        assert!(kept);
        let _ = std::fs::remove_dir_all(dir);
    }
}
