//! Playlists as M3U files: the format Winamp, foobar2000 and VLC share.

use crate::commands::files::{is_audio_file, read_track_meta};
use crate::commands::playlists::{get_tracks, PlaylistTrack};
use crate::db::Db;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::Manager;

#[derive(Serialize, Debug, PartialEq)]
pub struct ImportResult {
    pub name: String,
    pub added: usize,
    /// Entries left out: files that are not there, or not music.
    pub missing: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ExportResult {
    pub written: usize,
    /// Tracks with no address another player could open.
    pub skipped: usize,
}

#[derive(Debug, PartialEq, Default)]
struct Entry {
    location: String,
    /// Text of the entry's EXTINF line.
    label: String,
    duration: f64,
}

#[derive(Debug, PartialEq, Default)]
struct Parsed {
    name: Option<String>,
    entries: Vec<Entry>,
}

struct NewTrack {
    title: String,
    artist: String,
    album: String,
    genre: String,
    duration: f64,
    source: &'static str,
    source_id: String,
}

// ---- reading

/// "123 key="a, b",Artist - Title" → the seconds and the text after the first
/// comma that is not inside quotes.
fn parse_extinf(rest: &str) -> (f64, String) {
    let mut quoted = false;
    let comma = rest.char_indices().find_map(|(i, c)| {
        if c == '"' {
            quoted = !quoted;
        }
        (c == ',' && !quoted).then_some(i)
    });
    let (head, label) = match comma {
        Some(i) => (&rest[..i], rest[i + 1..].trim()),
        None => (rest, ""),
    };
    let secs = head
        .split_whitespace()
        .next()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|s| s.is_finite() && *s > 0.0)
        .unwrap_or(0.0);
    (secs, label.to_string())
}

fn parse(text: &str) -> Result<Parsed, String> {
    let mut out = Parsed::default();
    let mut next = Entry::default();
    for line in text.trim_start_matches('\u{feff}').lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("#EXTINF:") {
            let (duration, label) = parse_extinf(rest);
            next = Entry {
                duration,
                label,
                ..Default::default()
            };
        } else if let Some(name) = line.strip_prefix("#PLAYLIST:") {
            out.name = Some(name.trim().to_string()).filter(|n| !n.is_empty());
        } else if line.starts_with("#EXT-X-") {
            return Err("This file describes one stream, not a playlist".into());
        } else if !line.is_empty() && !line.starts_with('#') {
            let mut entry = std::mem::take(&mut next);
            entry.location = line.to_string();
            out.entries.push(entry);
        }
    }
    Ok(out)
}

/// The text of a playlist file. Old players wrote `.m3u` in the system's code
/// page and did not say which: the one that names more existing files is right.
fn decode(bytes: &[u8], dir: &Path) -> String {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    let found = |text: &str| {
        parse(text).map_or(0, |p| {
            p.entries
                .iter()
                .filter(|e| find_file(&e.location, dir).is_some())
                .count()
        })
    };
    let cyrillic = encoding_rs::WINDOWS_1251.decode(bytes).0.into_owned();
    let western = encoding_rs::WINDOWS_1252.decode(bytes).0.into_owned();
    if found(&western) > found(&cyrillic) {
        western
    } else {
        cyrillic
    }
}

fn is_url(location: &str) -> bool {
    let l = location.to_ascii_lowercase();
    l.starts_with("http://") || l.starts_with("https://")
}

/// Path of a `file:` address, percent signs decoded.
fn path_of_file_url(url: &str) -> Option<String> {
    let rest = url
        .get(..7)
        .filter(|p| p.eq_ignore_ascii_case("file://"))
        .map(|_| &url[7..])?;
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    let path = urlencoding::decode(rest).ok()?.into_owned();
    Some(without_slash_before_drive(path))
}

/// "/C:/Music" → "C:/Music"
fn without_slash_before_drive(path: String) -> String {
    let b = path.as_bytes();
    if b.len() > 2 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' {
        path[1..].to_string()
    } else {
        path
    }
}

/// The file an entry names, if it exists. Relative names count from the
/// playlist's own folder.
fn find_file(location: &str, dir: &Path) -> Option<PathBuf> {
    if is_url(location) {
        return None;
    }
    let mut names = vec![path_of_file_url(location).unwrap_or_else(|| location.to_string())];
    // VLC writes paths percent-encoded.
    if let Ok(decoded) = urlencoding::decode(location) {
        names.push(decoded.into_owned());
    }
    // Playlists made on Windows, opened elsewhere.
    if !cfg!(windows) {
        let slashes: Vec<String> = names.iter().map(|n| n.replace('\\', "/")).collect();
        names.extend(slashes);
    }
    names.iter().map(|n| dir.join(n)).find(|p| p.is_file())
}

fn is_video_id(s: &str) -> bool {
    s.len() == 11
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn youtube_id(url: &str) -> Option<String> {
    let url = reqwest::Url::parse(url).ok()?;
    let host = url.host_str()?.trim_start_matches("www.").to_string();
    let id = match host.as_str() {
        "youtu.be" => url.path_segments()?.next()?.to_string(),
        "youtube.com" | "m.youtube.com" | "music.youtube.com" => {
            url.query_pairs().find(|(k, _)| k == "v")?.1.into_owned()
        }
        _ => return None,
    };
    is_video_id(&id).then_some(id)
}

/// "Artist - Title" → its two parts; without a dash all of it is the title.
fn split_label(label: &str) -> (String, String) {
    match label.split_once(" - ") {
        Some((a, t)) if !a.trim().is_empty() && !t.trim().is_empty() => {
            (a.trim().to_string(), t.trim().to_string())
        }
        _ => (String::new(), label.trim().to_string()),
    }
}

fn to_track(e: &Entry, dir: &Path) -> Option<NewTrack> {
    let (artist, title) = split_label(&e.label);
    if is_url(&e.location) {
        let (source, source_id) = match youtube_id(&e.location) {
            Some(id) => ("youtube", id),
            None => ("radio", e.location.clone()),
        };
        return Some(NewTrack {
            title: if title.is_empty() {
                e.location.clone()
            } else {
                title
            },
            artist,
            album: String::new(),
            genre: String::new(),
            duration: e.duration,
            source,
            source_id,
        });
    }
    let file = find_file(&e.location, dir).filter(|p| is_audio_file(p))?;
    let meta = read_track_meta(&file);
    // Tags win as a pair: half from the tags and half from the label would mix
    // two spellings.
    let (artist, title) = match meta.artist {
        Some(a) => (a, meta.title.unwrap_or(title)),
        None if !title.is_empty() => (artist, title),
        None => (String::new(), meta.title.unwrap_or_default()),
    };
    Some(NewTrack {
        title,
        artist,
        album: meta.album.unwrap_or_default(),
        genre: meta.genre.unwrap_or_default(),
        duration: if meta.duration > 0.0 {
            meta.duration
        } else {
            e.duration
        },
        source: "local",
        source_id: meta.path,
    })
}

fn save(conn: &mut Connection, name: &str, tracks: &[NewTrack]) -> Result<(), rusqlite::Error> {
    let tx = conn.transaction()?;
    let id = uuid::Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO playlists (id, name, position)
         VALUES (?1, ?2, (SELECT COALESCE(MAX(position), 0) + 1 FROM playlists))",
        params![id, name],
    )?;
    for (i, t) in tracks.iter().enumerate() {
        tx.execute(
            "INSERT INTO playlist_tracks
             (id, playlist_id, position, title, artist, duration, source, source_id, album, genre)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                uuid::Uuid::new_v4().to_string(),
                id,
                i as i64,
                t.title,
                t.artist,
                t.duration,
                t.source,
                t.source_id,
                t.album,
                t.genre
            ],
        )?;
    }
    tx.commit()
}

fn import(db: &Db, path: &Path) -> Result<ImportResult, String> {
    // Relative entries must stay valid after the playlist is saved.
    let path = std::path::absolute(path).map_err(|e| e.to_string())?;
    let dir = path.parent().unwrap_or(Path::new("/"));
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let parsed = parse(&decode(&bytes, dir))?;
    let name = parsed.name.unwrap_or_else(|| {
        path.file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "M3U".into())
    });
    let mut tracks = Vec::new();
    let mut missing = Vec::new();
    for e in &parsed.entries {
        match to_track(e, dir) {
            Some(t) => tracks.push(t),
            None => missing.push(e.location.clone()),
        }
    }
    if !tracks.is_empty() {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        save(&mut conn, &name, &tracks).map_err(|e| e.to_string())?;
    }
    Ok(ImportResult {
        name,
        added: tracks.len(),
        missing,
    })
}

// ---- writing

enum Address {
    Url(String),
    File(PathBuf),
}

/// Where a saved track plays from, in terms another player understands.
/// GOAMP stores a path, a bare YouTube id, or the address its own window
/// used: `asset:` for files, `goampaudio:` for YouTube (on Windows both are
/// `http://<scheme>.localhost/`).
fn address(t: &PlaylistTrack) -> Option<Address> {
    let id = t.source_id.trim();
    let watch = |v: &str| Address::Url(format!("https://www.youtube.com/watch?v={v}"));
    if id.is_empty() {
        return None;
    }
    if t.source == "youtube" && is_video_id(id) {
        return Some(watch(id));
    }
    for prefix in ["goampaudio://localhost/", "http://goampaudio.localhost/"] {
        if let Some(rest) = id.strip_prefix(prefix) {
            let v = rest.split(['?', '#']).next().unwrap_or("");
            return is_video_id(v).then(|| watch(v));
        }
    }
    let mut path = id.to_string();
    for prefix in [
        "asset://localhost/",
        "http://asset.localhost/",
        "https://asset.localhost/",
    ] {
        if let Some(rest) = id.strip_prefix(prefix) {
            path = urlencoding::decode(rest).ok()?.into_owned();
        }
    }
    if is_url(&path) {
        return Some(Address::Url(path));
    }
    if path.contains("://") || path.starts_with("blob:") || path.starts_with("data:") {
        return None;
    }
    let path = PathBuf::from(path);
    // GOAMP's own cache is emptied now and then: the video is there to stay.
    let cached = path
        .parent()
        .and_then(|p| p.file_name())
        .is_some_and(|n| n == "audio_cache");
    if cached {
        let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned());
        // SoundCloud files are named by number.
        if let Some(v) = stem.filter(|s| is_video_id(s) && !s.bytes().all(|b| b.is_ascii_digit())) {
            return Some(watch(&v));
        }
    }
    path.is_absolute().then_some(Address::File(path))
}

/// Playlists are lines: a line break inside a name would start a new entry.
fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn render(name: &str, tracks: &[PlaylistTrack], dir: &Path) -> (String, ExportResult) {
    let mut out = format!("#EXTM3U\n#PLAYLIST:{}\n", one_line(name));
    let mut result = ExportResult {
        written: 0,
        skipped: 0,
    };
    for t in tracks {
        let location = match address(t) {
            Some(Address::Url(u)) => u,
            // Next to its music the playlist can be moved along with it.
            Some(Address::File(p)) => match p.strip_prefix(dir) {
                // "#" would read as a comment.
                Ok(rel) if !rel.to_string_lossy().starts_with('#') => {
                    rel.to_string_lossy().into_owned()
                }
                _ => p.to_string_lossy().into_owned(),
            },
            None => {
                result.skipped += 1;
                continue;
            }
        };
        let label = if t.artist.trim().is_empty() {
            one_line(&t.title)
        } else {
            format!("{} - {}", one_line(&t.artist), one_line(&t.title))
        };
        let secs = if t.duration > 0.0 {
            t.duration.round() as i64
        } else {
            -1
        };
        out.push_str(&format!("#EXTINF:{secs},{label}\n{location}\n"));
        result.written += 1;
    }
    (out, result)
}

fn export(db: &Db, playlist_id: &str, path: &Path) -> Result<ExportResult, String> {
    let (name, tracks) = {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let name: String = conn
            .query_row(
                "SELECT name FROM playlists WHERE id = ?1",
                [playlist_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        (name, get_tracks(&conn, playlist_id)?)
    };
    let dir = path.parent().unwrap_or(Path::new(""));
    let (text, result) = render(&name, &tracks, dir);
    // Nothing to write must not replace a file that is already there.
    if result.written > 0 {
        std::fs::write(path, text).map_err(|e| e.to_string())?;
    }
    Ok(result)
}

/// Reads an M3U file into a new playlist.
#[tauri::command]
pub async fn m3u_import<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<ImportResult, String> {
    // Reads the tags of every file it lists.
    tauri::async_runtime::spawn_blocking(move || import(&app.state::<Db>(), Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

/// Writes a playlist to `path` as UTF-8 M3U.
#[tauri::command]
pub async fn m3u_export<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    playlist_id: String,
    path: String,
) -> Result<ExportResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        export(&app.state::<Db>(), &playlist_id, Path::new(&path))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_db;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("goamp-m3u-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(dir.join("Кино")).unwrap();
            Self(dir)
        }
        fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let p = self.0.join(name);
            std::fs::write(&p, bytes).unwrap();
            p
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn saved(db: &Db, name: &str) -> Vec<PlaylistTrack> {
        let conn = db.0.lock().unwrap();
        let id: String = conn
            .query_row("SELECT id FROM playlists WHERE name = ?1", [name], |r| {
                r.get(0)
            })
            .unwrap();
        get_tracks(&conn, &id).unwrap()
    }

    fn track(source: &str, source_id: &str) -> PlaylistTrack {
        PlaylistTrack {
            id: String::new(),
            position: 0,
            title: "T".into(),
            artist: "A".into(),
            duration: 61.4,
            source: source.into(),
            source_id: source_id.into(),
            album: String::new(),
            original_title: String::new(),
            original_artist: String::new(),
            cover: String::new(),
            genre: String::new(),
        }
    }

    #[test]
    fn extinf_with_attributes_and_commas() {
        assert_eq!(
            parse_extinf("215,A, B - C, D"),
            (215.0, "A, B - C, D".into())
        );
        assert_eq!(
            parse_extinf(r#"-1 group="a, b",Radio"#),
            (0.0, "Radio".into())
        );
        assert_eq!(parse_extinf("10"), (10.0, String::new()));
    }

    #[test]
    fn a_label_belongs_to_one_entry_and_streams_are_refused() {
        let p = parse("\u{feff}#EXTM3U\r\n#PLAYLIST: Mix \r\n#EXTINF:5,A - B\r\n#other\r\na.mp3\r\n\r\nb.mp3\r\n").unwrap();
        assert_eq!(p.name.as_deref(), Some("Mix"));
        assert_eq!(p.entries[0].label, "A - B");
        assert_eq!(
            p.entries[1],
            Entry {
                location: "b.mp3".into(),
                ..Default::default()
            }
        );
        assert!(parse("#EXTM3U\n#EXT-X-VERSION:3\nseg.ts").is_err());
    }

    #[test]
    fn imports_files_links_and_names_what_is_missing() {
        let dir = TempDir::new();
        dir.file("Кино/Группа крови.mp3", b"x");
        dir.file("a b.mp3", b"x");
        dir.file("notes.txt", b"x");
        let list = dir.file(
            "Мой.m3u8",
            "#EXTM3U\n#EXTINF:285,Кино - Группа крови\nКино\\Группа крови.mp3\na%20b.mp3\n\
             #EXTINF:200,Rick - Never\nhttps://youtu.be/dQw4w9WgXcQ?t=5\nhttps://radio.example/live\n\
             gone.mp3\nnotes.txt\n"
                .as_bytes(),
        );
        let db = test_db();
        let r = import(&db, &list).unwrap();
        assert_eq!((r.name.as_str(), r.added), ("Мой", 4));
        assert_eq!(r.missing, ["gone.mp3", "notes.txt"]);
        let t = saved(&db, "Мой");
        assert_eq!(
            (t[0].artist.as_str(), t[0].title.as_str()),
            ("Кино", "Группа крови")
        );
        assert_eq!(t[0].duration, 285.0);
        assert!(Path::new(&t[0].source_id).is_file());
        assert_eq!(t[1].title, "a b");
        assert_eq!(
            (t[2].source.as_str(), t[2].source_id.as_str()),
            ("youtube", "dQw4w9WgXcQ")
        );
        assert_eq!(t[3].source_id, "https://radio.example/live");
    }

    #[test]
    fn old_code_pages_are_told_apart_by_the_files() {
        let dir = TempDir::new();
        dir.file("Кино/Песня.mp3", b"x");
        dir.file("Café.mp3", b"x");
        let db = test_db();
        for (name, text, enc) in [
            ("ru.m3u", "Кино\\Песня.mp3\n", encoding_rs::WINDOWS_1251),
            ("fr.m3u", "Café.mp3\n", encoding_rs::WINDOWS_1252),
        ] {
            let list = dir.file(name, &enc.encode(text).0);
            assert_eq!(import(&db, &list).unwrap().added, 1, "{name}");
        }
    }

    #[test]
    fn nothing_found_makes_no_playlist() {
        let dir = TempDir::new();
        let list = dir.file("Empty.m3u", b"gone.mp3\n");
        let db = test_db();
        assert_eq!(import(&db, &list).unwrap().added, 0);
        let n: i64 =
            db.0.lock()
                .unwrap()
                .query_row(
                    "SELECT COUNT(*) FROM playlists WHERE name = 'Empty'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn addresses_other_players_can_open() {
        let url = |t: &PlaylistTrack| match address(t) {
            Some(Address::Url(u)) => u,
            Some(Address::File(p)) => p.to_string_lossy().into_owned(),
            None => "-".into(),
        };
        let watch = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
        assert_eq!(url(&track("youtube", "dQw4w9WgXcQ")), watch);
        assert_eq!(
            url(&track("youtube", "goampaudio://localhost/dQw4w9WgXcQ")),
            watch
        );
        assert_eq!(
            url(&track("youtube", "http://goampaudio.localhost/dQw4w9WgXcQ")),
            watch
        );
        assert_eq!(
            url(&track("local", "https://radio.example/live")),
            "https://radio.example/live"
        );
        assert_eq!(url(&track("local", "blob:http://x/1")), "-");
        assert_eq!(url(&track("local", "seed-track-1")), "-");
        if !cfg!(windows) {
            assert_eq!(
                url(&track("youtube", "/c/audio_cache/dQw4w9WgXcQ.m4a")),
                watch
            );
            assert_eq!(
                url(&track("youtube", "/c/audio_cache/12345678901.mp3")),
                "/c/audio_cache/12345678901.mp3"
            );
            assert_eq!(
                url(&track("local", "asset://localhost/%2Fm%2F%D0%AF%201.mp3")),
                "/m/Я 1.mp3"
            );
        }
    }

    #[test]
    fn an_exported_playlist_imports_back() {
        let dir = TempDir::new();
        let song = dir.file("Кино/Песня.mp3", b"x");
        let mut first = track("local", &song.to_string_lossy());
        first.title = "Two\nlines".into();
        let (text, r) = render(
            "My\nmix",
            &[
                first,
                track("youtube", "dQw4w9WgXcQ"),
                track("local", "blob:x"),
            ],
            &dir.0,
        );
        assert_eq!((r.written, r.skipped), (2, 1));
        let rel = Path::new("Кино").join("Песня.mp3");
        assert_eq!(
            text,
            format!("#EXTM3U\n#PLAYLIST:My mix\n#EXTINF:61,A - Two lines\n{}\n#EXTINF:61,A - T\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n", rel.display())
        );
        let list = dir.file("back.m3u8", text.as_bytes());
        let db = test_db();
        import(&db, &list).unwrap();
        let t = saved(&db, "My mix");
        assert_eq!(t[0].source_id, song.to_string_lossy());
        assert_eq!(
            (t[1].source.as_str(), t[1].title.as_str()),
            ("youtube", "T")
        );
    }

    #[test]
    fn an_empty_export_leaves_the_file_alone() {
        let dir = TempDir::new();
        let file = dir.file("keep.m3u8", b"mine");
        let db = test_db();
        db.0.lock()
            .unwrap()
            .execute("INSERT INTO playlists (id, name) VALUES ('p', 'P')", [])
            .unwrap();
        assert_eq!(export(&db, "p", &file).unwrap().written, 0);
        assert_eq!(std::fs::read(&file).unwrap(), b"mine");
    }
}
