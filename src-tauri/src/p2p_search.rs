//! Tracks from other GOAMP users: by the "Search the network" button, for the
//! missing tracks of a playlist and, when that is chosen, for what is played.
//! Nobody is asked without the user's consent (p2p_consent.rs).

use crate::db::Db;
use crate::p2p_consent::Choices;
use crate::p2p_shared::sha256_of;
use crate::track_id::name_keys;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Offer {
    pub file: String,
    pub artist: String,
    pub title: String,
    pub duration: f64,
    pub format: String,
    pub size: u64,
    pub peers: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkFound {
    pub offers: Vec<Offer>,
    /// Peers that have it, but could not be reached.
    pub unreachable: u32,
    /// The network of the internet answered.
    pub internet: bool,
}

/// What was found last, by the number of the file: only that can be got.
static OFFERS: Mutex<Option<HashMap<String, Offer>>> = Mutex::new(None);
static STOPPED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

const OFF: &str = "the P2P network is turned off";

/// Asks peers who has files under `keys`, for at most `seconds`.
async fn lookup(db: &Db, keys: &[String], seconds: u64) -> Result<NetworkFound, String> {
    if !Choices::read(db).may_ask() {
        return Err(OFF.into());
    }
    let answer = crate::node_addr::post("/content/lookup")
        .timeout(Duration::from_secs(seconds + 5))
        .json(&serde_json::json!({ "keys": keys, "seconds": seconds }))
        .send()
        .await
        .map_err(|_| "the network is off".to_string())?;
    if !answer.status().is_success() {
        return Err(answer.text().await.unwrap_or_default().trim().to_string());
    }
    let mut found: NetworkFound = answer.json().await.map_err(|e| e.to_string())?;
    {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        found.offers.retain(|o| {
            let wrong = conn
                .prepare_cached("SELECT 1 FROM p2p_wrong WHERE file = ?1")
                .and_then(|mut q| q.exists([&o.file]));
            is_number(&o.file) && !wrong.unwrap_or(true)
        });
    }
    let mut known = OFFERS.lock().unwrap_or_else(|e| e.into_inner());
    let known = known.get_or_insert_default();
    known.extend(found.offers.iter().map(|o| (o.file.clone(), o.clone())));
    Ok(found)
}

/// It becomes a part of paths and addresses.
fn is_number(file: &str) -> bool {
    file.len() == 64 && file.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The nearest in length first, then what more people have.
fn sort(offers: &mut [Offer], duration: f64) {
    offers.sort_by(|a, b| {
        let off = |o: &Offer| {
            if duration > 0.0 {
                ((o.duration - duration).abs() / 5.0).floor()
            } else {
                0.0
            }
        };
        off(a).total_cmp(&off(b)).then(b.peers.cmp(&a.peers))
    });
}

#[tauri::command]
pub async fn p2p_find<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    artist: String,
    title: String,
    duration: f64,
    seconds: u64,
) -> Result<NetworkFound, String> {
    let keys = name_keys(&artist, &title);
    if keys.is_empty() {
        return Err("an artist and a title are needed".into());
    }
    let mut found = lookup(&app.state::<Db>(), &keys, seconds.clamp(1, 75)).await?;
    sort(&mut found.offers, duration);
    Ok(found)
}

/// A download the node does. Stops with it.
struct Job(String);

impl Drop for Job {
    fn drop(&mut self) {
        // A finished one is forgotten by the node either way.
        let ask = crate::node_addr::delete(&format!("/content/download/{}", self.0));
        tauri::async_runtime::spawn(async move { ask.send().await });
    }
}

#[derive(Deserialize)]
struct State {
    state: String,
    done: u64,
    total: u64,
    #[serde(default)]
    error: String,
}

/// Puts the file at `to`. What came before a break stays beside it.
async fn fetch(
    file: &str,
    to: &Path,
    mut progress: impl FnMut(u64, u64),
    stopped: impl Fn() -> bool,
) -> Result<(), String> {
    let wait = Duration::from_secs(15);
    let answer = crate::node_addr::post("/content/download")
        .timeout(wait)
        .json(&serde_json::json!({ "file": file, "path": to }))
        .send()
        .await
        .map_err(|_| "the network is off".to_string())?;
    if !answer.status().is_success() {
        let why = answer.text().await.unwrap_or_default();
        eprintln!("[goamp] from the network: {}", why.trim());
        return Err(if why.contains("being written") {
            "this track is being downloaded already".into()
        } else {
            "the network is off".into()
        });
    }
    let body: serde_json::Value = answer.json().await.map_err(|e| e.to_string())?;
    let job = Job(body["job"].as_str().ok_or("no download began")?.to_string());
    loop {
        tokio::time::sleep(Duration::from_millis(300)).await;
        if stopped() {
            return Err("stopped".into());
        }
        let now: State = crate::node_addr::get(&format!("/content/download/{}", job.0))
            .timeout(wait)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|_| "the network is off".to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        progress(now.done, now.total);
        match now.state.as_str() {
            "done" => return Ok(()),
            "failed" => {
                eprintln!("[goamp] from the network: {}", now.error);
                return Err("nobody in the network gives this track now".into());
            }
            _ => {}
        }
    }
}

/// The format of a file somebody sent. What is not the promised music is
/// removed and not offered again.
async fn checked(db: &Db, offer: &Offer, at: &Path) -> Result<String, String> {
    use crate::audio_check::{check, CheckError};
    let expected = Some(offer.duration).filter(|d| *d > 0.0);
    match check(at, expected).await {
        Ok(c) => Ok(c.format),
        Err(e) => {
            eprintln!("[goamp] from the network: {e}");
            let _ = std::fs::remove_file(at);
            if matches!(e, CheckError::Wrong(_)) {
                mark_wrong(db, &offer.file);
                return Err("the file from the network is not music".into());
            }
            Err("the file from the network could not be checked".into())
        }
    }
}

fn mark_wrong(db: &Db, file: &str) {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let _ = conn.execute("INSERT OR IGNORE INTO p2p_wrong (file) VALUES (?1)", [file]);
}

/// Whether the file at `path` still is the one that came, not another in its
/// place.
fn is_still(path: &str, size: i64, sum: &str) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.len() as i64 == size)
        && sha256_of(path).as_deref() == Some(sum)
}

/// Where the file is already, if it was got before and still is there.
async fn have(db: &Db, file: &str) -> Option<String> {
    let rows: Vec<(String, i64, String)> = {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let mut q = conn
            .prepare("SELECT path, size, sha256 FROM p2p_got WHERE file = ?1")
            .ok()?;
        let rows = q
            .query_map([file], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .ok()?;
        rows.flatten().collect()
    };
    tauri::async_runtime::spawn_blocking(move || {
        rows.into_iter()
            .find(|(path, size, sum)| is_still(path, *size, sum))
            .map(|r| r.0)
    })
    .await
    .ok()?
}

/// A name in `dir` that is free.
fn free_name(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    (1..)
        .map(|n| match n {
            1 => dir.join(format!("{stem}.{ext}")),
            n => dir.join(format!("{stem} ({n}).{ext}")),
        })
        .find(|p| !p.exists())
        .expect("numbers do not end")
}

/// Also to another disk.
fn put(from: &Path, to: &Path) -> std::io::Result<()> {
    if std::fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if let Err(e) = std::fs::copy(from, to) {
        let _ = std::fs::remove_file(to);
        return Err(e);
    }
    std::fs::remove_file(from)
}

/// Parts of downloads nobody went on with for a week.
fn sweep(dir: &Path) {
    let week = Duration::from_secs(7 * 24 * 60 * 60);
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t.elapsed().is_ok_and(|d| d > week));
        if old {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Downloads a file `p2p_find` found into Downloads/GOAMP under the names the
/// user looked for. Tells `p2p-progress` on the way.
#[tauri::command]
pub async fn p2p_get<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    file: String,
    artist: String,
    title: String,
) -> Result<String, String> {
    let db = app.state::<Db>();
    if !Choices::read(&db).may_ask() {
        return Err(OFF.into());
    }
    let offer = OFFERS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .and_then(|o| o.get(&file).cloned())
        .ok_or("this file was not found yet")?;
    if let Some(path) = have(&db, &file).await {
        return Ok(path);
    }
    let parts = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("network");
    std::fs::create_dir_all(&parts).map_err(|e| e.to_string())?;
    sweep(&parts);
    let stops = || STOPPED.lock().unwrap_or_else(|e| e.into_inner());
    stops().get_or_insert_default().remove(&file);
    let part = parts.join(&file);
    fetch(
        &file,
        &part,
        |done, total| {
            let _ = app.emit(
                "p2p-progress",
                serde_json::json!({ "file": file, "done": done, "total": total }),
            );
        },
        || stops().get_or_insert_default().contains(&file),
    )
    .await?;
    let format = checked(&db, &offer, &part).await?;

    let dir = crate::commands::youtube::downloads_dir(&app).join("GOAMP");
    let stem = crate::commands::youtube::sanitize_filename(&artist, &title);
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let sum = sha256_of(&part.to_string_lossy()).ok_or("the file is gone")?;
        let dest = free_name(&dir, &stem, &format);
        let path = dest.to_string_lossy().to_string();
        let size = std::fs::metadata(&part).map_err(|e| e.to_string())?.len() as i64;
        // Before the file is there: without the note it could be shared further.
        let db = app2.state::<Db>();
        crate::p2p_shared::came(&db, &path, &file, size, &sum).map_err(|e| e.to_string())?;
        put(&part, &dest).map_err(|e| e.to_string())?;
        Ok(path)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stops a download. What came is used when it is asked for again.
#[tauri::command]
pub fn p2p_stop(file: String) {
    let mut s = STOPPED.lock().unwrap_or_else(|e| e.into_inner());
    s.get_or_insert_default().insert(file);
}

/// "Not this song": removes a file that came from the network and never offers
/// it again. Playlists look for the song anew. Other files are not touched.
#[tauri::command]
pub async fn p2p_not_it<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || not_it(&app.state::<Db>(), &path))
        .await
        .map_err(|e| e.to_string())?
}

fn not_it(db: &Db, path: &str) -> Result<(), String> {
    let lock = || db.0.lock().unwrap_or_else(|e| e.into_inner());
    let (file, size, sum): (String, i64, String) = lock()
        .query_row(
            "SELECT file, size, sha256 FROM p2p_got WHERE path = ?1",
            [path],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| "this file did not come from the network".to_string())?;
    // The user may have put a file of their own there.
    if is_still(path, size, &sum) {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    let mut conn = lock();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT OR IGNORE INTO p2p_wrong (file) VALUES (?1)",
        [&file],
    )
    .and_then(|_| tx.execute("DELETE FROM p2p_got WHERE path = ?1", [path]))
    .and_then(|_| {
        tx.execute(
            "UPDATE playlist_tracks SET source = 'missing', source_id = ''
                 WHERE source = 'network' AND source_id = ?1",
            [path],
        )
    })
    .and_then(|_| tx.commit())
    .map_err(|e| e.to_string())
}

/// How long a track that is played is looked for.
const PLAY_SECONDS: u64 = 20;

/// And how long it may take to come: the listener waits.
const PLAY_FETCH: Duration = Duration::from_secs(45);

/// A place for a download. It is removed only when the node has let go of the
/// file: Windows does not remove an open one.
struct Place(Option<crate::commands::youtube::WorkDir>);

impl Drop for Place {
    fn drop(&mut self) {
        let work = self.0.take();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(3)).await;
            drop(work);
        });
    }
}

/// The sound of a video that is being played, from byte `start` on. None unless
/// the user chose to search the network for everything played. Nobody looked at
/// what comes, so it is used until GOAMP closes and not kept with the rest.
pub(crate) async fn for_playing<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    video_id: &str,
    start: u64,
) -> Option<String> {
    let db = app.state::<Db>();
    if !Choices::read(&db).on_play {
        return None;
    }
    let cache = crate::commands::youtube::cache_dir(app);
    let dir = cache.join("network");
    static NEW: std::sync::Once = std::sync::Once::new();
    NEW.call_once(|| {
        let _ = std::fs::remove_dir_all(&dir);
    });
    let base = dir.join(video_id);
    if let Some(path) = crate::commands::youtube::find_cached_file(&base) {
        return Some(path);
    }
    // A track that began at its site cannot go on from another file.
    if start > 0 {
        return None;
    }
    let key = format!("youtube:{video_id}");
    // An offer is told from another song only by its length.
    let length = known_length(&db, &key)?;
    let mut offers = lookup(&db, &[key], PLAY_SECONDS).await.ok()?.offers;
    offers.retain(|o| crate::audio_check::close(o.duration, length));
    sort(&mut offers, length);
    let offer = offers.first()?;
    let work = Place(Some(crate::commands::youtube::WorkDir::new(&cache).ok()?));
    let at = work.0.as_ref()?.0.join("track");
    tokio::time::timeout(PLAY_FETCH, fetch(&offer.file, &at, |_, _| {}, || false))
        .await
        .ok()?
        .ok()?;
    let format = checked(&db, offer, &at).await.ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    let to = dir.join(format!("{video_id}.{format}"));
    std::fs::rename(&at, &to).ok()?;
    Some(to.to_string_lossy().into_owned())
}

fn known_length(db: &Db, key: &str) -> Option<f64> {
    if let Some(d) = crate::commands::youtube::listed_length(key) {
        return Some(d);
    }
    let (source, id) = key.split_once(':')?;
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.query_row(
        "SELECT duration FROM track_identity WHERE source = ?1 AND source_id = ?2 AND duration > 0
         UNION ALL
         SELECT duration FROM playlist_tracks WHERE source = ?1 AND source_id = ?2 AND duration > 0
         LIMIT 1",
        [source, id],
        |r| r.get(0),
    )
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;

    fn offer(file: &str, duration: f64, peers: u32) -> Offer {
        Offer {
            file: file.into(),
            artist: "A".into(),
            title: "T".into(),
            duration,
            format: "mp3".into(),
            size: 1,
            peers,
        }
    }

    #[tokio::test]
    async fn nobody_is_asked_without_consent() {
        let db = test_db();
        let keys = ["name:v1:x".to_string()];
        assert_eq!(lookup(&db, &keys, 1).await.unwrap_err(), OFF);
        // The taste is another consent.
        db.set_setting("p2p_share_taste", "1");
        assert_eq!(lookup(&db, &keys, 1).await.unwrap_err(), OFF);
    }

    #[test]
    fn the_nearest_length_comes_first() {
        let mut o = [
            offer("a", 300.0, 9),
            offer("b", 201.0, 1),
            offer("c", 199.0, 3),
        ];
        sort(&mut o, 200.0);
        let files: Vec<&str> = o.iter().map(|o| o.file.as_str()).collect();
        assert_eq!(files, ["c", "b", "a"]);
    }

    #[test]
    fn a_number_of_a_file_is_only_that() {
        assert!(is_number(&"a1".repeat(32)));
        for bad in ["", "../../x", &"g".repeat(64), &"a".repeat(63)] {
            assert!(!is_number(bad), "{bad}");
        }
    }

    #[test]
    fn only_the_file_that_came_is_thrown_out() {
        let dir = std::env::temp_dir().join(format!("goamp-net-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = test_db();
        let path = dir.join("a.mp3").to_string_lossy().to_string();
        std::fs::write(&path, b"theirs").unwrap();
        assert!(not_it(&db, &path).is_err());
        let sum = sha256_of(&path).unwrap();
        crate::p2p_shared::came(&db, &path, "f", 6, &sum).unwrap();
        // Another file of the same size took its place.
        std::fs::write(&path, b"my own").unwrap();
        not_it(&db, &path).unwrap();
        assert!(Path::new(&path).exists());
        std::fs::write(&path, b"theirs").unwrap();
        crate::p2p_shared::came(&db, &path, "f", 6, &sum).unwrap();
        not_it(&db, &path).unwrap();
        assert!(!Path::new(&path).exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_length_comes_from_the_playlists_too() {
        let db = test_db();
        assert_eq!(known_length(&db, "youtube:nowhere"), None);
        db.0.lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO playlists (id, name, created_at, updated_at) VALUES ('p', 'P', 0, 0);
                 INSERT INTO playlist_tracks (id, playlist_id, position, title, artist, duration, source, source_id)
                 VALUES ('t', 'p', 0, 'T', 'A', 200, 'youtube', 'abc')",
            )
            .unwrap();
        assert_eq!(known_length(&db, "youtube:abc"), Some(200.0));
    }

    #[test]
    fn names_do_not_replace_each_other() {
        let dir = std::env::temp_dir().join(format!("goamp-net-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = free_name(&dir, "A - T", "mp3");
        std::fs::write(&first, b"x").unwrap();
        let second = free_name(&dir, "A - T", "mp3");
        assert!(second.ends_with("A - T (2).mp3"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
