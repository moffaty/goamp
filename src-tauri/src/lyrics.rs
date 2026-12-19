//! Song lyrics from LRCLIB (https://lrclib.net): a free, open lyrics
//! database with time-synced lines, no API key.
//!
//! `get_lyrics` cleans up the artist and title (YouTube titles carry
//! "(Official Video)", "ft. …" and the artist itself), asks LRCLIB for an
//! exact match and falls back to its search, and caches the answer in SQLite,
//! a miss included, so a track is looked up once.

use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::Manager;

/// A cached miss is retried after this long: LRCLIB grows every day.
const MISS_TTL_SECS: i64 = 7 * 24 * 60 * 60;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Lyrics {
    /// LRC text with `[mm:ss.xx]` time tags, when LRCLIB has it.
    pub synced: Option<String>,
    /// Untimed text.
    pub plain: Option<String>,
    /// LRCLIB marks the track as having no vocals.
    pub instrumental: bool,
}

impl Lyrics {
    fn is_empty(&self) -> bool {
        self.synced.is_none() && self.plain.is_none() && !self.instrumental
    }
}

#[derive(Debug, Clone, Deserialize)]
struct LrclibRecord {
    #[serde(rename = "trackName", default)]
    track_name: String,
    #[serde(rename = "artistName", default)]
    artist_name: String,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    instrumental: bool,
    #[serde(rename = "plainLyrics", default)]
    plain_lyrics: Option<String>,
    #[serde(rename = "syncedLyrics", default)]
    synced_lyrics: Option<String>,
}

impl From<LrclibRecord> for Lyrics {
    fn from(r: LrclibRecord) -> Self {
        let keep = |s: Option<String>| s.filter(|t| !t.trim().is_empty());
        Lyrics {
            synced: keep(r.synced_lyrics),
            plain: keep(r.plain_lyrics),
            instrumental: r.instrumental,
        }
    }
}

fn base_url() -> String {
    crate::net_base::resolve("GOAMP_LRCLIB_URL", "https://lrclib.net/api")
}

/// Bracketed or parenthesised tags YouTube uploads add to a title.
const NOISE_WORDS: &[&str] = &[
    "official",
    "video",
    "audio",
    "lyric",
    "lyrics",
    "visualizer",
    "visualiser",
    "hd",
    "hq",
    "4k",
    "remaster",
    "remastered",
    "mv",
    "m/v",
    "live",
    "clip",
    "explicit",
];

fn is_noise(group: &str) -> bool {
    let g = group.to_lowercase();
    NOISE_WORDS.iter().any(|w| {
        g.split(|c: char| !c.is_alphanumeric() && c != '/')
            .any(|t| t == *w)
    })
}

/// Remove `( … )` and `[ … ]` groups that only describe the upload.
fn strip_noise_groups(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(start) = rest.find(['(', '[']) {
        let close = if rest.as_bytes()[start] == b'(' {
            ')'
        } else {
            ']'
        };
        let Some(len) = rest[start + 1..].find(close) else {
            break;
        };
        let group = &rest[start + 1..start + 1 + len];
        out.push_str(&rest[..start]);
        if !is_noise(group) {
            out.push_str(&rest[start..start + len + 2]);
        }
        rest = &rest[start + len + 2..];
    }
    out.push_str(rest);
    out
}

/// The title with every bracketed group removed, like "(Miami remix)" or
/// "(from Suicide Squad: The Album)". A fallback when the full title misses.
fn strip_all_groups(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth = 0usize;
    for c in s.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    squash(out.trim())
}

/// Cut a trailing "ft. X" / "feat. X" / "featuring X".
fn strip_featuring(s: &str) -> String {
    let lower = s.to_lowercase();
    for marker in [" feat. ", " feat ", " ft. ", " ft ", " featuring "] {
        if let Some(i) = lower.find(marker) {
            return s[..i].to_string();
        }
    }
    s.to_string()
}

fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Artist and title as LRCLIB knows them. YouTube puts "Artist - Title" in
/// the title and the channel ("Artist - Topic", "ArtistVEVO") in artist.
pub fn clean_track(artist: &str, title: &str) -> (String, String) {
    let mut artist = squash(artist.trim());
    for suffix in [" - Topic", "VEVO", "Vevo", " Official"] {
        if let Some(a) = artist.strip_suffix(suffix) {
            artist = a.trim().to_string();
        }
    }

    let mut title = squash(&strip_noise_groups(title));
    // "Artist - Title" in the title wins over the channel name.
    for sep in [" - ", " – ", " — ", ": "] {
        if let Some((a, t)) = title.split_once(sep) {
            let (a, t) = (a.trim(), t.trim());
            if !a.is_empty() && !t.is_empty() {
                artist = a.to_string();
                title = t.to_string();
                break;
            }
        }
    }
    let title = squash(strip_featuring(&title).trim_matches(|c: char| c == '"' || c == '\''));
    let artist = squash(&strip_featuring(&artist));
    (artist, title)
}

fn cache_key(artist: &str, title: &str) -> String {
    format!(
        "v2\u{1f}{}\u{1f}{}",
        artist.to_lowercase(),
        title.to_lowercase()
    )
}

pub fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS lyrics_cache (
            key TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            found INTEGER NOT NULL,
            fetched_at INTEGER NOT NULL DEFAULT (unixepoch())
        );",
    )
}

/// A cached answer: `Some(lyrics)` for a hit or a fresh miss, `None` when
/// there is nothing usable and LRCLIB should be asked.
pub fn cached(conn: &Connection, key: &str, now: i64) -> Option<Lyrics> {
    let row: Option<(String, bool, i64)> = conn
        .query_row(
            "SELECT data, found, fetched_at FROM lyrics_cache WHERE key = ?1",
            params![key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .ok()
        .flatten();
    let (data, found, at) = row?;
    if !found && now - at >= MISS_TTL_SECS {
        return None;
    }
    serde_json::from_str(&data).ok()
}

pub fn store(conn: &Connection, key: &str, lyrics: &Lyrics, now: i64) {
    let data = serde_json::to_string(lyrics).unwrap_or_else(|_| "{}".into());
    let _ = conn.execute(
        "INSERT OR REPLACE INTO lyrics_cache (key, data, found, fetched_at) VALUES (?1, ?2, ?3, ?4)",
        params![key, data, !lyrics.is_empty(), now],
    );
}

/// Of LRCLIB's search results, the best: same title and artist if possible,
/// synced lyrics first, closest duration.
fn best_match(
    records: Vec<LrclibRecord>,
    artist: &str,
    title: &str,
    duration: Option<f64>,
) -> Option<LrclibRecord> {
    let a = artist.to_lowercase();
    let t = title.to_lowercase();
    records
        .into_iter()
        .filter(|r| {
            r.track_name.to_lowercase().contains(&t) || t.contains(&r.track_name.to_lowercase())
        })
        .max_by(|x, y| {
            let score = |r: &LrclibRecord| {
                let mut s = 0.0;
                if r.artist_name.to_lowercase() == a {
                    s += 4.0;
                } else if r.artist_name.to_lowercase().contains(&a)
                    || a.contains(&r.artist_name.to_lowercase())
                {
                    s += 2.0;
                }
                if r.synced_lyrics
                    .as_deref()
                    .is_some_and(|l| !l.trim().is_empty())
                {
                    s += 2.0;
                }
                if let (Some(d), Some(rd)) = (duration, r.duration) {
                    s -= ((d - rd).abs() / 10.0).min(3.0);
                }
                s
            };
            score(x).total_cmp(&score(y))
        })
}

async fn fetch_json(url: reqwest::Url) -> Result<Option<serde_json::Value>, String> {
    let resp = crate::http::CLIENT
        .get(url)
        .header(
            "User-Agent",
            concat!(
                "GOAMP/",
                env!("CARGO_PKG_VERSION"),
                " (https://github.com/moffaty/goamp)"
            ),
        )
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("LRCLIB: {e}"))?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(format!("LRCLIB: HTTP {}", resp.status()));
    }
    resp.json()
        .await
        .map(Some)
        .map_err(|e| format!("LRCLIB: {e}"))
}

async fn lookup(
    artist: &str,
    title: &str,
    album: Option<&str>,
    duration: Option<f64>,
) -> Result<Lyrics, String> {
    let base = base_url();
    let mut get = reqwest::Url::parse(&format!("{base}/get")).map_err(|e| e.to_string())?;
    {
        let mut q = get.query_pairs_mut();
        q.append_pair("artist_name", artist)
            .append_pair("track_name", title);
        if let Some(album) = album.filter(|a| !a.trim().is_empty()) {
            q.append_pair("album_name", album);
        }
        if let Some(d) = duration.filter(|d| *d > 0.0) {
            q.append_pair("duration", &format!("{}", d.round() as i64));
        }
    }
    if let Some(v) = fetch_json(get).await? {
        if let Ok(rec) = serde_json::from_value::<LrclibRecord>(v) {
            let lyrics = Lyrics::from(rec);
            if !lyrics.is_empty() {
                return Ok(lyrics);
            }
        }
    }

    let bare = strip_all_groups(title);
    let mut titles = vec![title.to_string()];
    if !bare.is_empty() && bare != title {
        titles.push(bare.clone());
    }
    for t in &titles {
        let records = search(&base, &[("track_name", t), ("artist_name", artist)]).await?;
        if let Some(hit) = best_match(records, artist, t, duration) {
            return Ok(Lyrics::from(hit));
        }
    }
    // Free text, for channels that are not the artist ("Fueled By Ramen and
    // twenty one pilots") and titles that name the artist another way.
    let short = if bare.is_empty() {
        title
    } else {
        bare.as_str()
    };
    let q = if artist.is_empty() {
        short.to_string()
    } else {
        format!("{artist} {short}")
    };
    let records = search(&base, &[("q", &q)]).await?;
    Ok(best_match(records, artist, short, duration)
        .map(Lyrics::from)
        .unwrap_or_default())
}

/// LRCLIB's /search with `params`. A record that does not parse is skipped,
/// not allowed to spoil the whole answer.
async fn search(base: &str, params: &[(&str, &str)]) -> Result<Vec<LrclibRecord>, String> {
    let mut url = reqwest::Url::parse(&format!("{base}/search")).map_err(|e| e.to_string())?;
    url.query_pairs_mut().extend_pairs(params);
    Ok(match fetch_json(url).await? {
        Some(serde_json::Value::Array(items)) => items
            .into_iter()
            .filter_map(|v| serde_json::from_value::<LrclibRecord>(v).ok())
            .filter(|r| !Lyrics::from(r.clone()).is_empty())
            .collect(),
        _ => Vec::new(),
    })
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Lyrics for a track, from the cache or LRCLIB. An empty `Lyrics` (all
/// fields empty, not instrumental) means none were found.
#[tauri::command]
pub async fn get_lyrics<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    artist: String,
    title: String,
    album: Option<String>,
    duration: Option<f64>,
) -> Result<Lyrics, String> {
    let (artist, title) = clean_track(&artist, &title);
    if title.is_empty() {
        return Ok(Lyrics::default());
    }
    let key = cache_key(&artist, &title);
    let now = now_secs();
    {
        let db = app.state::<crate::db::Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(hit) = cached(&conn, &key, now) {
            return Ok(hit);
        }
    }

    let lyrics = lookup(&artist, &title, album.as_deref(), duration).await?;

    let db = app.state::<crate::db::Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    store(&conn, &key, &lyrics, now);
    Ok(lyrics)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colon_titles_and_groups() {
        assert_eq!(
            clean_track(
                "Fueled By Ramen",
                "twenty one pilots: Stressed Out [OFFICIAL VIDEO]"
            ),
            ("twenty one pilots".into(), "Stressed Out".into())
        );
        assert_eq!(
            strip_all_groups("World Hold On ( Miami remix )"),
            "World Hold On"
        );
        assert_eq!(
            strip_all_groups("Heathens (from Suicide Squad: The Album)"),
            "Heathens"
        );
        assert_eq!(strip_all_groups("Roads"), "Roads");
    }

    #[test]
    fn youtube_titles_are_cleaned() {
        assert_eq!(
            clean_track("Massive Attack - Topic", "Teardrop"),
            ("Massive Attack".into(), "Teardrop".into())
        );
        assert_eq!(
            clean_track(
                "MassiveAttackVEVO",
                "Massive Attack - Teardrop (Official Video)"
            ),
            ("Massive Attack".into(), "Teardrop".into())
        );
        assert_eq!(
            clean_track(
                "Some Channel",
                "Daft Punk – Get Lucky [Official Audio] ft. Pharrell Williams"
            ),
            ("Daft Punk".into(), "Get Lucky".into())
        );
        assert_eq!(
            clean_track("Portishead", "Roads (Live at Roseland, 1997) [HD]"),
            ("Portishead".into(), "Roads".into())
        );
        // A meaningful group stays.
        assert_eq!(
            clean_track("Prince", "Purple Rain (Single Version)"),
            ("Prince".into(), "Purple Rain (Single Version)".into())
        );
        assert_eq!(clean_track("", "  "), ("".into(), "".into()));
    }

    #[test]
    fn empty_lyrics_from_lrclib_count_as_missing() {
        let rec: LrclibRecord = serde_json::from_value(serde_json::json!({
            "trackName": "X", "artistName": "Y", "duration": 200.0,
            "instrumental": false, "plainLyrics": "  ", "syncedLyrics": null
        }))
        .unwrap();
        assert!(Lyrics::from(rec).is_empty());
    }

    #[test]
    fn the_best_search_result_wins() {
        let rec = |artist: &str, title: &str, d: f64, synced: bool| LrclibRecord {
            track_name: title.into(),
            artist_name: artist.into(),
            duration: Some(d),
            instrumental: false,
            plain_lyrics: Some("plain".into()),
            synced_lyrics: synced.then(|| "[00:01.00]line".into()),
        };
        let best = best_match(
            vec![
                rec("Cover Band", "Teardrop", 330.0, true),
                rec("Massive Attack", "Teardrop", 331.0, false),
                rec("Massive Attack", "Teardrop", 330.0, true),
                rec("Massive Attack", "Angel", 330.0, true),
            ],
            "Massive Attack",
            "Teardrop",
            Some(330.0),
        )
        .unwrap();
        assert_eq!(best.artist_name, "Massive Attack");
        assert!(best.synced_lyrics.is_some());
        assert!(best_match(vec![rec("A", "Other", 1.0, true)], "A", "Teardrop", None).is_none());
    }

    #[test]
    fn the_cache_keeps_hits_and_retries_old_misses() {
        let conn = Connection::open_in_memory().unwrap();
        ensure_table(&conn).unwrap();
        let hit = Lyrics {
            synced: Some("[00:01.00]hi".into()),
            plain: Some("hi".into()),
            instrumental: false,
        };
        store(&conn, "a", &hit, 1_000);
        assert_eq!(cached(&conn, "a", 1_000 + MISS_TTL_SECS * 10), Some(hit));

        store(&conn, "b", &Lyrics::default(), 1_000);
        assert_eq!(cached(&conn, "b", 1_000 + 60), Some(Lyrics::default()));
        assert_eq!(cached(&conn, "b", 1_000 + MISS_TTL_SECS), None);
        assert_eq!(cached(&conn, "missing", 1_000), None);
    }
}
