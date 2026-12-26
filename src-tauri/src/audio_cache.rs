//! The folder of downloaded sound: kept small, cleared on request.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use tauri::Manager;

use crate::commands::youtube::{cache_dir, fnv_hash};
use crate::db::Db;

/// Above this the files played longest ago go.
const LIMIT: u64 = 5 * 1024 * 1024 * 1024;
/// A file played this recently may still be playing.
const IN_USE: Duration = Duration::from_secs(3600);

/// Marks a file as played now, so that it is the last to go.
pub fn used_now(path: &str) {
    if let Ok(f) = fs::OpenOptions::new().append(true).open(path) {
        let _ = f.set_modified(SystemTime::now());
    }
}

struct Entry {
    path: PathBuf,
    size: u64,
    used: SystemTime,
}

fn entries(dir: &Path) -> Vec<Entry> {
    let Ok(list) = fs::read_dir(dir) else {
        return Vec::new();
    };
    list.flatten()
        .filter_map(|e| {
            let meta = e.metadata().ok()?;
            meta.is_file().then(|| Entry {
                path: e.path(),
                size: meta.len(),
                used: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH),
            })
        })
        .collect()
}

fn stem(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Cache names of what playlists and the last queue hold. `files_only` leaves
/// out what is downloaded again by its address when it plays.
fn kept<R: tauri::Runtime>(app: &tauri::AppHandle<R>, files_only: bool) -> Option<HashSet<String>> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut stmt = conn.prepare("SELECT source_id FROM playlist_tracks").ok()?;
    let ids = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .ok()?
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let mut names = HashSet::new();
    for id in ids {
        if id.contains("audio_cache") {
            let plain = urlencoding::decode(&id)
                .map(|p| p.into_owned())
                .unwrap_or(id);
            let plain = plain.split('#').next().unwrap_or_default();
            let last = plain.rsplit(['/', '\\']).next().unwrap_or_default();
            names.insert(stem(Path::new(last)));
        } else if !files_only {
            names.insert(format!("{:x}", fnv_hash(&id)));
            names.insert(id);
        }
    }
    Some(names)
}

/// Deletes files until `limit` bytes are left, those played longest ago first.
fn shrink(dir: &Path, limit: u64, kept: &HashSet<String>) {
    let mut all = entries(dir);
    let mut total: u64 = all.iter().map(|e| e.size).sum();
    all.sort_by_key(|e| e.used);
    for e in all {
        if total <= limit {
            break;
        }
        let playing = e.used.elapsed().map(|t| t < IN_USE).unwrap_or(true);
        if playing || kept.contains(&stem(&e.path)) {
            continue;
        }
        if fs::remove_file(&e.path).is_ok() {
            total -= e.size;
        }
    }
}

/// At start: removes downloads that were cut off and trims the folder.
pub fn tidy_at_start<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let app = app.clone();
    let started = SystemTime::now();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = cache_dir(&app);
        if let Ok(list) = fs::read_dir(dir.join("unfinished")) {
            for e in list.flatten() {
                // A download of this run may already be there.
                let old = e
                    .metadata()
                    .and_then(|m| m.modified())
                    .is_ok_and(|t| t < started);
                if old {
                    let _ = fs::remove_dir_all(e.path());
                }
            }
        }
        if let Some(kept) = kept(&app, false) {
            shrink(&dir, LIMIT, &kept);
        }
    });
}

/// Bytes the downloaded sound takes.
#[tauri::command]
pub async fn audio_cache_size<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<u64, String> {
    Ok(entries(&cache_dir(&app)).iter().map(|e| e.size).sum())
}

/// Clears the folder and returns what is left: the track that may be playing
/// and files a playlist can play only from here.
#[tauri::command]
pub async fn audio_cache_clear<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<u64, String> {
    let kept = kept(&app, true).ok_or("could not read the playlists")?;
    let dir = cache_dir(&app);
    shrink(&dir, 0, &kept);
    Ok(entries(&dir).iter().map(|e| e.size).sum())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_oldest_files_go_first_and_playlists_keep_theirs() {
        let dir = std::env::temp_dir().join(format!("goamp-trim-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let hours = |h: u64| SystemTime::now() - Duration::from_secs(h * 3600);
        for (name, h) in [
            ("listed", 9),
            ("oldest", 8),
            ("older", 5),
            ("newer", 3),
            ("playing", 0),
        ] {
            let path = dir.join(format!("{name}.webm"));
            fs::write(&path, [0u8; 10]).unwrap();
            let f = fs::OpenOptions::new().append(true).open(&path).unwrap();
            f.set_modified(hours(h)).unwrap();
        }
        let kept = HashSet::from(["listed".to_string()]);
        let left = |dir: &Path| {
            let mut l: Vec<_> = entries(dir).iter().map(|e| stem(&e.path)).collect();
            l.sort();
            l
        };
        shrink(&dir, 30, &kept);
        assert_eq!(left(&dir), ["listed", "newer", "playing"]);
        shrink(&dir, 0, &kept);
        assert_eq!(left(&dir), ["listed", "playing"]);
        used_now(&dir.join("listed.webm").to_string_lossy());
        assert!(entries(&dir).iter().all(|e| e.used > hours(1)));
        let _ = fs::remove_dir_all(dir);
    }
}
