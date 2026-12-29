//! What exactly is shared: downloads, files and library folders the user
//! picked. Tracks that came from the network are not passed on unless picked
//! one by one. The node gets the list from here and shares nothing else.

use crate::db::Db;
use crate::track_id::name_keys;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use tauri::Manager;

pub fn migrate(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "
        -- Single files: 1 is shared, 0 is never shared, also not with its folder.
        CREATE TABLE IF NOT EXISTS p2p_shared (
            path TEXT PRIMARY KEY,
            choice INTEGER NOT NULL,
            artist TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            size INTEGER NOT NULL DEFAULT 0,
            key TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS p2p_folders (path TEXT PRIMARY KEY);
        -- What came from the network.
        CREATE TABLE IF NOT EXISTS p2p_got (
            path TEXT PRIMARY KEY,
            file TEXT NOT NULL,
            size INTEGER NOT NULL,
            sha256 TEXT NOT NULL
        );
        -- The same, but never forgotten: a file may be moved or copied.
        CREATE TABLE IF NOT EXISTS p2p_got_sums (
            sha256 TEXT PRIMARY KEY,
            size INTEGER NOT NULL
        );
        -- Files that were not the song they said to be.
        CREATE TABLE IF NOT EXISTS p2p_wrong (file TEXT PRIMARY KEY);
        ",
    )
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Shared {
    pub path: String,
    pub artist: String,
    pub title: String,
    pub size: i64,
    /// The source it was downloaded from, like `youtube:<id>`.
    #[serde(skip)]
    key: String,
}

impl Shared {
    /// Under what others find it.
    fn keys(&self) -> Vec<String> {
        let source = Some(self.key.clone()).filter(|k| !k.is_empty());
        source
            .into_iter()
            .chain(name_keys(&self.artist, &self.title))
            .collect()
    }
}

#[derive(Default)]
struct List {
    tracks: Vec<Shared>,
    /// Files without an artist or a title: nobody could find them.
    nameless: usize,
}

/// Notes a file as one that came from the network.
#[cfg(desktop)]
pub fn came(db: &Db, path: &str, file: &str, size: i64, sum: &str) -> Result<(), rusqlite::Error> {
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO p2p_got_sums (sha256, size) VALUES (?1, ?2)",
        params![sum, size],
    )?;
    tx.execute(
        "INSERT OR REPLACE INTO p2p_got (path, file, size, sha256) VALUES (?1, ?2, ?3, ?4)",
        params![path, file, size, sum],
    )?;
    // A choice for another file that was there.
    tx.execute("DELETE FROM p2p_shared WHERE path = ?1", [path])?;
    tx.commit()
}

/// The shared files. `hash` reads the hash of a file that may have come from the
/// network; the database is not locked then.
fn list(db: &Db, hash: impl Fn(&str) -> Option<String>) -> Result<List, rusqlite::Error> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let picked: Vec<(bool, Shared)> = conn
        .prepare("SELECT choice, path, artist, title, size, key FROM p2p_shared")?
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                Shared {
                    path: r.get(1)?,
                    artist: r.get(2)?,
                    title: r.get(3)?,
                    size: r.get(4)?,
                    key: r.get(5)?,
                },
            ))
        })?
        .collect::<Result<_, _>>()?;
    let decided: HashSet<String> = picked.iter().map(|(_, s)| s.path.clone()).collect();
    let folders = shared_folders(&conn)?;
    let mut tracks: Vec<Shared> = picked.into_iter().filter(|p| p.0).map(|p| p.1).collect();
    let mut from_folders: Vec<Shared> = conn
        .prepare("SELECT path, COALESCE(artist, ''), title, size FROM library_tracks")?
        .query_map([], |r| {
            Ok(Shared {
                path: r.get(0)?,
                artist: r.get(1)?,
                title: r.get(2)?,
                size: r.get(3)?,
                key: String::new(),
            })
        })?
        .collect::<Result<_, _>>()?;
    let got_paths: HashSet<String> = conn
        .prepare("SELECT path FROM p2p_got")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let came: Vec<(i64, String)> = conn
        .prepare("SELECT size, sha256 FROM p2p_got_sums")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let library: Vec<String> = crate::library::list_folders(&conn)?
        .into_iter()
        .map(|f| f.path)
        .collect();
    drop(conn);
    let mut got: HashMap<i64, HashSet<String>> = HashMap::new();
    for (size, sum) in came {
        got.entry(size).or_default().insert(sum);
    }

    from_folders.retain(|t| {
        let path = Path::new(&t.path);
        // Of folders within each other the inner one decides.
        library
            .iter()
            .filter(|f| path.starts_with(f))
            .max_by_key(|f| Path::new(f).components().count())
            .is_some_and(|f| folders.contains(f))
            && !decided.contains(&t.path)
            && !got_paths.contains(&t.path)
            // Moved or copied, it is still not the user's own file.
            && got.get(&t.size).is_none_or(|sums| {
                hash(&t.path).is_some_and(|h| !sums.contains(&h))
            })
    });
    tracks.append(&mut from_folders);
    let all = tracks.len();
    tracks.retain(|t| !t.keys().is_empty());
    let nameless = all - tracks.len();
    tracks.sort_by(|a, b| (&a.artist, &a.title, &a.path).cmp(&(&b.artist, &b.title, &b.path)));
    Ok(List { tracks, nameless })
}

fn shared_folders(conn: &Connection) -> Result<Vec<String>, rusqlite::Error> {
    conn.prepare("SELECT path FROM p2p_folders")?
        .query_map([], |r| r.get(0))?
        .collect()
}

pub(crate) fn sha256_of(path: &str) -> Option<String> {
    let mut sum = Sha256::new();
    let mut f = std::fs::File::open(path).ok()?;
    let mut part = vec![0; 64 << 10];
    loop {
        match std::io::Read::read(&mut f, &mut part).ok()? {
            0 => break,
            n => sum.update(&part[..n]),
        }
    }
    Some(sum.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

async fn list_now<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<List, String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        list(&app.state::<Db>(), sha256_of).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// --- the node ---

/// Which list is being given to the node; an older one stops.
#[cfg(desktop)]
static TURN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[cfg(not(desktop))]
pub async fn tell_node<R: tauri::Runtime>(_: &tauri::AppHandle<R>) -> Result<(), String> {
    Ok(())
}

/// Makes the node forget what is not shared any more, or fails. New files are
/// given to it in the background: it reads each one whole.
#[cfg(desktop)]
pub async fn tell_node<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    #[derive(serde::Deserialize)]
    struct Kept {
        held: HashSet<String>,
    }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    let tracks = list_now(app).await?.tracks;
    let paths: Vec<&str> = tracks.iter().map(|t| t.path.as_str()).collect();
    let there: Kept = crate::node_addr::post("/content/keep")
        // It looks at every file.
        .timeout(std::time::Duration::from_secs(120))
        .json(&serde_json::json!({ "paths": paths }))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn(async move {
        for t in tracks.into_iter().filter(|t| !there.held.contains(&t.path)) {
            if TURN.load(Ordering::SeqCst) != turn {
                return;
            }
            if let Err(e) = give(&t).await {
                eprintln!("[goamp] a track is not shared: {e}");
            }
        }
    });
    Ok(())
}

#[cfg(desktop)]
async fn give(t: &Shared) -> Result<(), String> {
    let path = t.path.clone();
    let sound =
        tauri::async_runtime::spawn_blocking(move || crate::audio_check::look(Path::new(&path)))
            .await
            .map_err(|e| e.to_string())??;
    crate::node_addr::post("/content/share")
        .timeout(std::time::Duration::from_secs(120))
        .json(&serde_json::json!({
            "path": t.path,
            "artist": t.artist,
            "title": t.title,
            "duration": sound.duration.unwrap_or(0.0),
            "format": sound.format,
            "keys": t.keys(),
        }))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// The list changed: the node hears of it, if anything is shared at all.
pub fn changed<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { apply(&app).await });
}

async fn apply<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    crate::p2p_consent::list_changed();
    crate::p2p_consent::push(app).await;
}

// --- choices ---

fn pick(conn: &Connection, on: bool, s: &Shared) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO p2p_shared (path, choice, artist, title, size, key)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (path) DO UPDATE SET choice = ?2,
             artist = CASE WHEN ?3 = '' THEN artist ELSE ?3 END,
             title = CASE WHEN ?4 = '' THEN title ELSE ?4 END,
             size = CASE WHEN ?5 = 0 THEN size ELSE ?5 END,
             key = CASE WHEN ?6 = '' THEN key ELSE ?6 END",
        params![s.path, on, s.artist, s.title, s.size, s.key],
    )
    .map(|_| ())
}

fn size_of(path: &str) -> i64 {
    std::fs::metadata(path).map_or(0, |m| m.len() as i64)
}

/// A finished download joins the list, unless the user took this file out.
pub fn downloaded<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: &str,
    artist: &str,
    title: &str,
    key: &str,
) {
    if !cfg!(desktop) {
        return;
    }
    let s = Shared {
        path: path.into(),
        artist: artist.into(),
        title: title.into(),
        size: size_of(path),
        key: key.into(),
    };
    {
        let db = app.state::<Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let choice: Option<bool> = conn
            .query_row(
                "SELECT choice FROM p2p_shared WHERE path = ?1",
                [path],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);
        if let Err(e) = pick(&conn, choice.unwrap_or(true), &s) {
            eprintln!("[goamp] the download is not in the list: {e}");
        }
    }
    changed(app);
}

#[derive(Serialize)]
pub struct SharedFolder {
    pub path: String,
    pub tracks: i64,
    pub shared: bool,
}

#[derive(Serialize)]
pub struct SharedPage {
    pub total: usize,
    pub bytes: i64,
    pub nameless: usize,
    /// The first of those that fit the query.
    pub tracks: Vec<Shared>,
    pub folders: Vec<SharedFolder>,
}

#[tauri::command]
pub async fn p2p_shared_list<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    query: String,
    limit: usize,
) -> Result<SharedPage, String> {
    let list = list_now(&app).await?;
    let folders = {
        let db = app.state::<Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let shared = shared_folders(&conn).map_err(|e| e.to_string())?;
        crate::library::list_folders(&conn)
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|f| SharedFolder {
                shared: shared.contains(&f.path),
                path: f.path,
                tracks: f.tracks,
            })
            .collect()
    };
    let words: Vec<String> = query
        .to_lowercase()
        .split_whitespace()
        .map(String::from)
        .collect();
    let fits = |t: &Shared| {
        let text = format!("{} {}", t.artist, t.title).to_lowercase();
        words.iter().all(|w| text.contains(w))
    };
    Ok(SharedPage {
        total: list.tracks.len(),
        bytes: list.tracks.iter().map(|t| t.size).sum(),
        nameless: list.nameless,
        tracks: list.tracks.into_iter().filter(fits).take(limit).collect(),
        folders,
    })
}

/// Takes one track out of the list, or puts files into it.
#[tauri::command]
pub async fn p2p_share_files<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    paths: Vec<String>,
    on: bool,
) -> Result<(), String> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        for path in paths {
            let mut s = Shared {
                size: size_of(&path),
                path,
                artist: String::new(),
                title: String::new(),
                key: String::new(),
            };
            if on {
                let meta = crate::commands::files::read_track_meta(Path::new(&s.path));
                s.artist = meta.artist.unwrap_or_default();
                s.title = meta.title.unwrap_or_default();
            }
            let db = handle.state::<Db>();
            let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
            pick(&conn, on, &s).map_err(|e| e.to_string())?;
        }
        Ok::<_, String>(())
    })
    .await
    .map_err(|e| e.to_string())??;
    apply(&app).await;
    Ok(())
}

#[tauri::command]
pub async fn p2p_share_folder<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
    on: bool,
) -> Result<(), String> {
    {
        let db = app.state::<Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let sql = if on {
            "INSERT OR IGNORE INTO p2p_folders (path) VALUES (?1)"
        } else {
            "DELETE FROM p2p_folders WHERE path = ?1"
        };
        conn.execute(sql, [&path]).map_err(|e| e.to_string())?;
    }
    apply(&app).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;

    fn library(db: &Db, path: &str, artist: &str, size: i64) {
        let conn = db.0.lock().unwrap();
        conn.execute(
            "INSERT INTO library_tracks (path, title, artist, size, search) VALUES (?1, 'T', ?2, ?3, '')",
            params![path, artist, size],
        )
        .unwrap();
    }

    fn folder(db: &Db, path: &str) {
        let conn = db.0.lock().unwrap();
        conn.execute("INSERT INTO library_folders (path) VALUES (?1)", [path])
            .unwrap();
    }

    #[test]
    fn an_inner_folder_decides_for_itself() {
        let db = test_db();
        folder(&db, "/music");
        folder(&db, "/music/private");
        library(&db, "/music/a.mp3", "A", 1);
        library(&db, "/music/private/b.mp3", "B", 1);
        sql(&db, "INSERT INTO p2p_folders VALUES ('/music')");
        assert_eq!(paths(&db), ["/music/a.mp3"]);
        sql(&db, "UPDATE p2p_folders SET path = '/music/private'");
        assert_eq!(paths(&db), ["/music/private/b.mp3"]);
    }

    fn sql(db: &Db, text: &str) {
        db.0.lock().unwrap().execute_batch(text).unwrap();
    }

    fn paths(db: &Db) -> Vec<String> {
        let hash = |p: &str| Some(if p.contains("copy") { "same" } else { "own" }.into());
        let tracks = list(db, hash).unwrap().tracks;
        tracks.into_iter().map(|t| t.path).collect()
    }

    #[test]
    fn a_folder_is_shared_only_when_picked() {
        let db = test_db();
        folder(&db, "/music");
        library(&db, "/music/a.mp3", "A", 1);
        library(&db, "/musical/b.mp3", "B", 1);
        assert!(paths(&db).is_empty());
        sql(&db, "INSERT INTO p2p_folders VALUES ('/music')");
        assert_eq!(paths(&db), ["/music/a.mp3"]);
    }

    #[test]
    fn do_not_share_is_stronger_than_the_folder() {
        let db = test_db();
        folder(&db, "/music");
        library(&db, "/music/a.mp3", "A", 1);
        library(&db, "/music/b.mp3", "B", 1);
        sql(
            &db,
            "INSERT INTO p2p_folders VALUES ('/music');
             INSERT INTO p2p_shared (path, choice) VALUES ('/music/a.mp3', 0)",
        );
        assert_eq!(paths(&db), ["/music/b.mp3"]);
    }

    #[test]
    fn what_came_from_the_network_goes_no_further() {
        let db = test_db();
        folder(&db, "/m");
        for (path, size) in [("/m/got.mp3", 5), ("/m/copy.mp3", 5), ("/m/own.mp3", 5)] {
            library(&db, path, "A", size);
        }
        sql(&db, "INSERT INTO p2p_folders VALUES ('/m')");
        came(&db, "/m/got.mp3", "f", 5, "same").unwrap();
        assert_eq!(paths(&db), ["/m/own.mp3"]);
        // Also after another file took its place and that one was thrown out.
        came(&db, "/m/got.mp3", "g", 9, "other").unwrap();
        sql(&db, "DELETE FROM p2p_got");
        assert!(!paths(&db).contains(&"/m/copy.mp3".into()));
        came(&db, "/m/got.mp3", "f", 5, "same").unwrap();
        // Unless the user picks this very file.
        sql(
            &db,
            "INSERT INTO p2p_shared (path, choice, artist, title) VALUES ('/m/got.mp3', 1, 'A', 'T')",
        );
        assert_eq!(paths(&db), ["/m/got.mp3", "/m/own.mp3"]);
    }

    #[test]
    fn files_nobody_could_find_are_counted() {
        let db = test_db();
        folder(&db, "/m");
        library(&db, "/m/a.mp3", "", 1);
        sql(
            &db,
            "INSERT INTO p2p_folders VALUES ('/m');
             INSERT INTO p2p_shared (path, choice, title, key) VALUES ('/d/x.mp3', 1, 'X', 'youtube:x')",
        );
        let l = list(&db, |_| None).unwrap();
        assert_eq!((l.tracks.len(), l.nameless), (1, 1));
        assert_eq!(l.tracks[0].keys(), ["youtube:x"]);
    }

    #[test]
    fn a_second_choice_keeps_the_names() {
        let db = test_db();
        let mut s = Shared {
            path: "/a".into(),
            artist: "A".into(),
            title: "T".into(),
            size: 3,
            key: "youtube:x".into(),
        };
        let conn = db.0.lock().unwrap();
        pick(&conn, true, &s).unwrap();
        (s.artist, s.title, s.size, s.key) = Default::default();
        pick(&conn, false, &s).unwrap();
        drop(conn);
        assert!(paths(&db).is_empty());
        sql(&db, "UPDATE p2p_shared SET choice = 1");
        assert_eq!(list(&db, |_| None).unwrap().tracks[0].keys().len(), 2);
    }
}
