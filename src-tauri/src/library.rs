//! The music on this computer: folders the user picked, and the tags of the
//! files in them, kept in the database so search does not touch the disk.

use crate::commands::files::{is_audio_file, read_track_meta, TrackMeta};
use crate::db::Db;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{Emitter, Manager};
use walkdir::WalkDir;

/// Files written per transaction: the database stays free for the player.
const BATCH: usize = 100;

/// One scan at a time: a rescan started while a folder is being added would
/// read the same files twice.
static SCAN: Mutex<()> = Mutex::new(());

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct LibraryFolder {
    pub path: String,
    pub tracks: i64,
}

#[derive(Serialize, Debug, Clone)]
pub struct LibraryPage {
    /// Everything that matched; `tracks` may hold only the first of them.
    pub total: i64,
    pub tracks: Vec<TrackMeta>,
}

#[derive(Serialize, Debug, PartialEq, Clone, Default)]
pub struct ScanResult {
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    /// Folders that could not be read (an unplugged drive): kept as they were.
    pub unavailable: Vec<String>,
}

#[derive(Serialize, Clone)]
struct ScanProgress {
    done: usize,
    total: usize,
}

pub fn migrate(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS library_folders (
            path TEXT PRIMARY KEY,
            added_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
        CREATE TABLE IF NOT EXISTS library_tracks (
            path TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            artist TEXT,
            album TEXT,
            genre TEXT,
            duration REAL NOT NULL DEFAULT 0,
            mtime INTEGER NOT NULL DEFAULT 0,
            size INTEGER NOT NULL DEFAULT 0,
            -- What search looks in: folded here, SQLite folds only ASCII case.
            search TEXT NOT NULL
        );
        ",
    )
}

/// Letters that people type interchangeably become one.
fn fold(text: &str) -> String {
    text.to_lowercase().replace('ё', "е")
}

fn search_text(t: &TrackMeta) -> String {
    let parts = [&t.artist, &t.album, &t.title];
    let text: Vec<&str> = parts.iter().filter_map(|p| p.as_deref()).collect();
    fold(&text.join("\n"))
}

fn folder_paths(conn: &Connection) -> Result<Vec<String>, rusqlite::Error> {
    conn.prepare("SELECT path FROM library_folders ORDER BY path")?
        .query_map([], |r| r.get(0))?
        .collect()
}

pub(crate) fn list_folders(conn: &Connection) -> Result<Vec<LibraryFolder>, rusqlite::Error> {
    let paths: Vec<String> = conn
        .prepare("SELECT path FROM library_tracks")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(folder_paths(conn)?
        .into_iter()
        .map(|folder| {
            let tracks = paths
                .iter()
                .filter(|p| Path::new(p).starts_with(&folder))
                .count() as i64;
            LibraryFolder {
                path: folder,
                tracks,
            }
        })
        .collect())
}

/// Forgets a folder and its tracks, except those another folder still covers.
fn remove_folder(conn: &mut Connection, folder: &str) -> Result<(), rusqlite::Error> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM library_folders WHERE path = ?1", [folder])?;
    // Added again later, it is not shared by itself.
    tx.execute("DELETE FROM p2p_folders WHERE path = ?1", [folder])?;
    let left = folder_paths(&tx)?;
    let paths: Vec<String> = tx
        .prepare("SELECT path FROM library_tracks")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for p in paths {
        let path = Path::new(&p);
        if path.starts_with(folder) && !left.iter().any(|f| path.starts_with(f)) {
            tx.execute("DELETE FROM library_tracks WHERE path = ?1", [&p])?;
        }
    }
    tx.commit()
}

/// Tracks whose artist, album or title contain every word of `query`.
fn search(conn: &Connection, query: &str, limit: i64) -> Result<LibraryPage, rusqlite::Error> {
    let words: Vec<String> = fold(query).split_whitespace().map(String::from).collect();
    let filter = if words.is_empty() {
        "1".to_string()
    } else {
        vec!["instr(search, ?) > 0"; words.len()].join(" AND ")
    };
    let total = conn.query_row(
        &format!("SELECT COUNT(*) FROM library_tracks WHERE {filter}"),
        rusqlite::params_from_iter(&words),
        |r| r.get(0),
    )?;
    // `search` starts with the artist and the album, so it orders by them;
    // the path then keeps an album's files in their own order.
    let tracks = conn
        .prepare(&format!(
            "SELECT path, title, artist, album, genre, duration FROM library_tracks
             WHERE {filter}
             ORDER BY artist IS NULL, substr(search, 1, instr(search, char(10))), album, path
             LIMIT {}",
            limit.clamp(1, 1000)
        ))?
        .query_map(rusqlite::params_from_iter(&words), |r| {
            Ok(TrackMeta {
                path: r.get(0)?,
                title: r.get(1)?,
                artist: r.get(2)?,
                album: r.get(3)?,
                genre: r.get(4)?,
                duration: r.get(5)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(LibraryPage { total, tracks })
}

struct Found {
    path: PathBuf,
    mtime: i64,
    size: i64,
}

/// The audio files under `folder`, and whether all of it could be read.
fn walk(folder: &str) -> (Vec<Found>, bool) {
    let mut found = Vec::new();
    let mut complete = true;
    for entry in WalkDir::new(folder).follow_links(false).max_depth(20) {
        let Ok(entry) = entry else {
            complete = false;
            continue;
        };
        if !entry.file_type().is_file() || !is_audio_file(entry.path()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            complete = false;
            continue;
        };
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs() as i64);
        found.push(Found {
            path: entry.into_path(),
            mtime,
            size: meta.len() as i64,
        });
    }
    (found, complete)
}

/// Brings the library up to date with `folders`. Tags are read only from files
/// that are new or changed, and never while the database is locked.
fn scan(
    db: &Db,
    folders: &[String],
    mut progress: impl FnMut(usize, usize),
) -> Result<ScanResult, String> {
    let _one = SCAN.lock().unwrap_or_else(|e| e.into_inner());
    let lock = || db.0.lock().unwrap_or_else(|e| e.into_inner());
    let err = |e: rusqlite::Error| e.to_string();
    let mut result = ScanResult::default();

    let known: HashMap<String, (i64, i64)> = lock()
        .prepare("SELECT path, mtime, size FROM library_tracks")
        .map_err(err)?
        .query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;

    let mut seen = HashSet::new();
    let mut todo = Vec::new();
    let mut gone_from = Vec::new();
    for folder in folders {
        if !Path::new(folder).is_dir() {
            result.unavailable.push(folder.clone());
            continue;
        }
        let (found, complete) = walk(folder);
        // A part that could not be read is not a part that was deleted. An
        // unmounted drive leaves an empty folder: that is not a deletion either.
        if complete && !found.is_empty() {
            gone_from.push(folder);
        }
        for f in found {
            let key = f.path.to_string_lossy().to_string();
            if !seen.insert(key.clone()) {
                continue;
            }
            if known.get(&key) != Some(&(f.mtime, f.size)) {
                todo.push(f);
            }
        }
    }

    let total = todo.len();
    progress(0, total);
    for (i, batch) in todo.chunks(BATCH).enumerate() {
        let read: Vec<(TrackMeta, &Found)> = batch
            .iter()
            .map(|f| (read_track_meta(&f.path), f))
            .collect();
        let mut conn = lock();
        // The user may have removed the folder while its files were read.
        let current = folder_paths(&conn).map_err(err)?;
        let tx = conn.transaction().map_err(err)?;
        for (t, f) in &read {
            if !current.iter().any(|folder| f.path.starts_with(folder)) {
                continue;
            }
            tx.execute(
                "INSERT OR REPLACE INTO library_tracks
                 (path, title, artist, album, genre, duration, mtime, size, search)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    t.path,
                    t.title.as_deref().unwrap_or(""),
                    t.artist,
                    t.album,
                    t.genre,
                    t.duration,
                    f.mtime,
                    f.size,
                    search_text(t)
                ],
            )
            .map_err(err)?;
            if known.contains_key(&t.path) {
                result.updated += 1;
            } else {
                result.added += 1;
            }
        }
        tx.commit().map_err(err)?;
        drop(conn);
        progress((i * BATCH + read.len()).min(total), total);
    }

    let mut conn = lock();
    let tx = conn.transaction().map_err(err)?;
    for path in known.keys().filter(|p| !seen.contains(*p)) {
        if gone_from.iter().any(|f| Path::new(path).starts_with(f)) {
            result.removed += tx
                .execute("DELETE FROM library_tracks WHERE path = ?1", [path])
                .map_err(err)?;
        }
    }
    tx.commit().map_err(err)?;
    Ok(result)
}

async fn scan_in_background<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    folders: Vec<String>,
) -> Result<ScanResult, String> {
    let handle = app.clone();
    let done = tauri::async_runtime::spawn_blocking(move || {
        let db = handle.state::<Db>();
        scan(&db, &folders, |done, total| {
            let _ = handle.emit("library-progress", ScanProgress { done, total });
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    // Its folders may be shared.
    crate::p2p_shared::changed(&app);
    done
}

#[tauri::command]
pub fn library_folders<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<LibraryFolder>, String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    list_folders(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn library_add_folder<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<ScanResult, String> {
    if !Path::new(&path).is_dir() {
        return Err(format!("Not a directory: {path}"));
    }
    {
        let db = app.state::<Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        conn.execute(
            "INSERT OR IGNORE INTO library_folders (path) VALUES (?1)",
            [&path],
        )
        .map_err(|e| e.to_string())?;
    }
    scan_in_background(app, vec![path]).await
}

#[tauri::command]
pub fn library_remove_folder<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    remove_folder(&mut conn, &path).map_err(|e| e.to_string())?;
    drop(conn);
    crate::p2p_shared::changed(&app);
    Ok(())
}

/// Picks up files added, changed or deleted since the last scan.
#[tauri::command]
pub async fn library_rescan<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<ScanResult, String> {
    let folders = {
        let db = app.state::<Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        folder_paths(&conn).map_err(|e| e.to_string())?
    };
    scan_in_background(app, folders).await
}

#[tauri::command]
pub fn library_search<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    query: String,
    limit: i64,
) -> Result<LibraryPage, String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    search(&conn, &query, limit).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("goamp-library-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn add_folder(db: &Db, path: &Path) -> String {
        let p = path.to_string_lossy().to_string();
        db.0.lock()
            .unwrap()
            .execute("INSERT INTO library_folders (path) VALUES (?1)", [&p])
            .unwrap();
        p
    }

    fn total(db: &Db, query: &str) -> i64 {
        search(&db.0.lock().unwrap(), query, 10).unwrap().total
    }

    fn insert(db: &Db, path: &str, artist: Option<&str>, album: &str, title: &str) {
        let t = TrackMeta {
            path: path.into(),
            title: Some(title.into()),
            artist: artist.map(Into::into),
            album: Some(album.into()),
            genre: None,
            duration: 1.0,
        };
        db.0.lock()
            .unwrap()
            .execute(
                "INSERT INTO library_tracks (path, title, artist, album, search) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![t.path, title, artist, album, search_text(&t)],
            )
            .unwrap();
    }

    #[test]
    fn scan_adds_updates_and_removes() {
        let dir = TempDir::new();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        std::fs::write(dir.path().join("One.mp3"), b"x").unwrap();
        std::fs::write(dir.path().join("sub/Two.FLAC"), b"x").unwrap();
        std::fs::write(dir.path().join("cover.jpg"), b"x").unwrap();
        let db = test_db();
        let folder = [add_folder(&db, dir.path())];

        let mut steps = Vec::new();
        let first = scan(&db, &folder, |d, t| steps.push((d, t))).unwrap();
        assert_eq!((first.added, first.updated, first.removed), (2, 0, 0));
        assert_eq!(steps, [(0, 2), (2, 2)]);
        assert_eq!(total(&db, "two"), 1, "the file name stands in for a title");

        assert_eq!(
            scan(&db, &folder, |_, _| {}).unwrap(),
            ScanResult::default()
        );

        std::fs::write(dir.path().join("One.mp3"), b"longer").unwrap();
        std::fs::remove_file(dir.path().join("sub/Two.FLAC")).unwrap();
        let next = scan(&db, &folder, |_, _| {}).unwrap();
        assert_eq!((next.added, next.updated, next.removed), (0, 1, 1));
    }

    #[test]
    fn a_missing_or_empty_folder_keeps_its_tracks() {
        let dir = TempDir::new();
        let file = dir.path().join("One.mp3");
        std::fs::write(&file, b"x").unwrap();
        let db = test_db();
        let folder = [add_folder(&db, dir.path())];
        scan(&db, &folder, |_, _| {}).unwrap();

        std::fs::remove_file(&file).unwrap();
        assert_eq!(scan(&db, &folder, |_, _| {}).unwrap().removed, 0);
        std::fs::remove_dir_all(dir.path()).unwrap();
        assert_eq!(scan(&db, &folder, |_, _| {}).unwrap().unavailable, folder);
        assert_eq!(total(&db, ""), 1);
    }

    #[test]
    fn a_folder_removed_during_a_scan_stays_out() {
        let dir = TempDir::new();
        std::fs::write(dir.path().join("One.mp3"), b"x").unwrap();
        let db = test_db();
        let folder = [add_folder(&db, dir.path())];
        let removed = scan(&db, &folder, |done, _| {
            if done == 0 {
                remove_folder(&mut db.0.lock().unwrap(), &folder[0]).unwrap();
            }
        });
        assert_eq!(removed.unwrap().added, 0);
        assert_eq!(total(&db, ""), 0);
    }

    #[test]
    fn removing_a_folder_keeps_what_another_covers() {
        let db = test_db();
        add_folder(&db, Path::new("/music"));
        add_folder(&db, Path::new("/music/rock"));
        add_folder(&db, Path::new("/mus"));
        insert(&db, "/music/rock/a.mp3", None, "", "a");
        insert(&db, "/mus/b.mp3", None, "", "b");
        let conn = &mut db.0.lock().unwrap();
        remove_folder(conn, "/music/rock").unwrap();
        assert_eq!(search(conn, "", 10).unwrap().total, 2);
        remove_folder(conn, "/mus").unwrap();
        let left = list_folders(conn).unwrap();
        assert_eq!((left.len(), left[0].tracks), (1, 1));
        remove_folder(conn, "/music").unwrap();
        assert_eq!(search(conn, "", 10).unwrap().total, 0);
    }

    #[test]
    fn search_matches_every_word_in_any_case_and_orders_by_artist() {
        let db = test_db();
        insert(&db, "/3", None, "", "Без тегов");
        insert(
            &db,
            "/2",
            Some("Кино"),
            "Группа крови",
            "Звезда по имени Солнце",
        );
        insert(&db, "/1", Some("Кино"), "Группа крови", "Ёлка 100%");
        insert(&db, "/0", Some("Portishead"), "Dummy", "Roads");
        assert_eq!(total(&db, "кИНО солнце"), 1);
        assert_eq!(total(&db, "елка"), 1);
        assert_eq!(total(&db, "100%"), 1);
        assert_eq!(total(&db, "%"), 1, "no wildcards");
        assert_eq!(total(&db, "кино roads"), 0);
        let page = search(&db.0.lock().unwrap(), " ", 3).unwrap();
        let paths: Vec<&str> = page.tracks.iter().map(|t| t.path.as_str()).collect();
        assert_eq!(page.total, 4);
        assert_eq!(paths, ["/0", "/1", "/2"], "untagged files come last");
    }
}
