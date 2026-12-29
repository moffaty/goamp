use rusqlite::Connection;
use sha2::{Digest, Sha256};

/// Normalize artist/title: lowercase, trim, collapse whitespace, strip common diacritics.
pub fn normalize(s: &str) -> String {
    let lower = s.to_lowercase();
    let stripped: String = lower
        .chars()
        .map(|c| match c {
            '\u{00e0}'..='\u{00e5}' => 'a',
            '\u{00e8}'..='\u{00eb}' => 'e',
            '\u{00ec}'..='\u{00ef}' => 'i',
            '\u{00f2}'..='\u{00f6}' => 'o',
            '\u{00f9}'..='\u{00fc}' => 'u',
            '\u{00e7}' => 'c',
            '\u{00f1}' => 'n',
            _ => c,
        })
        .collect();
    stripped.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// What a title says besides the song: the same recording comes with and
/// without these.
const EXTRA: [&str; 19] = [
    "feat",
    "ft",
    "featuring",
    "official",
    "video",
    "audio",
    "lyrics",
    "lyric",
    "remaster",
    "remastered",
    "visualizer",
    "visualiser",
    "hd",
    "hq",
    "4k",
    "клип",
    "видео",
    "аудио",
    "официальный",
];
/// With one of these it is another recording.
const OTHER: [&str; 18] = [
    "live",
    "remix",
    "cover",
    "acoustic",
    "instrumental",
    "karaoke",
    "demo",
    "edit",
    "slowed",
    "sped",
    "nightcore",
    "mix",
    "version",
    "session",
    "ремикс",
    "кавер",
    "концерт",
    "минус",
];

fn words(s: &str) -> Vec<String> {
    use unicode_normalization::UnicodeNormalization;
    let plain: String = s
        .nfkd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        // Written with and without: "Don't", "Dont".
        .filter(|c| !matches!(c, '\'' | '’' | '`'))
        .flat_map(char::to_lowercase)
        .collect();
    plain
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(String::from)
        .collect()
}

fn only_extra(part: &str) -> bool {
    let w = words(part);
    w.iter().any(|w| EXTRA.contains(&w.as_str())) && !w.iter().any(|w| OTHER.contains(&w.as_str()))
}

/// The text without "(feat. …)", "[Official Video]", "- Remastered 2011".
fn bare(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(['(', '[']) {
        let close = if rest[at..].starts_with('(') {
            ')'
        } else {
            ']'
        };
        let end = rest[at..]
            .find(close)
            .map_or(rest.len(), |e| at + e + close.len_utf8());
        out.push_str(&rest[..at]);
        if !only_extra(&rest[at..end]) {
            out.push_str(&rest[at..end]);
        }
        out.push(' ');
        rest = &rest[end..];
    }
    out.push_str(rest);
    if let Some(at) = out.rfind(" - ") {
        if only_extra(&out[at..]) {
            out.truncate(at);
        }
    }
    // "Song feat. Somebody" without brackets.
    let mut kept = Vec::new();
    for w in out.split_whitespace() {
        let plain = w.trim_end_matches('.').to_lowercase();
        if !kept.is_empty() && ["feat", "ft", "featuring"].contains(&plain.as_str()) {
            break;
        }
        kept.push(w);
    }
    kept.join(" ")
}

/// Artist and title in the one spelling all GOAMP nodes agree on.
fn name_text(artist: &str, title: &str) -> Option<String> {
    let artist = artist.trim();
    let artist = artist.strip_suffix(" - Topic").unwrap_or(artist);
    let (a, t) = (words(&bare(artist)), words(&bare(title)));
    (!a.is_empty() && !t.is_empty()).then(|| format!("{}\n{}", a.join(" "), t.join(" ")))
}

/// Under what others look for a song by its name. The rule must not change
/// without a new version: peers with another one would not find each other
/// (name_key_vectors.json).
pub fn name_key(artist: &str, title: &str) -> Option<String> {
    let sum = Sha256::digest(name_text(artist, title)?.as_bytes());
    let hex: String = sum.iter().map(|b| format!("{b:02x}")).collect();
    Some(format!("name:v1:{hex}"))
}

/// The keys of a file or a video whose title may hold the artist as well.
pub fn name_keys(artist: &str, title: &str) -> Vec<String> {
    let inside = title.split_once(" - ").and_then(|(a, t)| name_key(a, t));
    let mut keys: Vec<String> = name_key(artist, title).into_iter().chain(inside).collect();
    keys.dedup();
    keys
}

/// Compute deterministic canonical hash from normalized artist + title.
pub fn canonical_hash(artist: &str, title: &str) -> String {
    let input = format!("{}||{}", normalize(artist), normalize(title));
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let result = hasher.finalize();
    result.iter().map(|b| format!("{:02x}", b)).collect()
}

/// Look up or create a track identity entry. Returns the canonical_id.
///
/// Resolution order:
/// 1. Exact source+source_id match in DB -> return existing canonical_id
/// 2. Same canonical_hash exists -> insert new source mapping, return existing canonical_id
/// 3. Nothing found -> insert new entry with computed canonical_hash
pub fn resolve_or_create(
    conn: &Connection,
    source: &str,
    source_id: &str,
    artist: &str,
    title: &str,
    duration: f64,
) -> String {
    // 1. Check exact source+source_id
    if let Ok(cid) = conn.query_row(
        "SELECT canonical_id FROM track_identity WHERE source = ?1 AND source_id = ?2",
        rusqlite::params![source, source_id],
        |row| row.get::<_, String>(0),
    ) {
        return cid;
    }

    let cid = canonical_hash(artist, title);

    // 2. Insert new source mapping (canonical_id may already exist from another source)
    let _ = conn.execute(
        "INSERT OR IGNORE INTO track_identity (canonical_id, source, source_id, artist, title, duration)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![cid, source, source_id, artist, title, duration],
    );

    cid
}

/// Attach a MusicBrainz ID to all entries with a given canonical_id.
pub fn set_musicbrainz_id(conn: &Connection, canonical_id: &str, mbid: &str) {
    let _ = conn.execute(
        "UPDATE track_identity SET musicbrainz_id = ?1, updated_at = unixepoch() WHERE canonical_id = ?2",
        rusqlite::params![mbid, canonical_id],
    );
}

/// Attach an AcoustID fingerprint to a specific source entry.
#[allow(dead_code)]
pub fn set_acoustid(conn: &Connection, source: &str, source_id: &str, acoustid: &str) {
    let _ = conn.execute(
        "UPDATE track_identity SET acoustid = ?1, updated_at = unixepoch() WHERE source = ?2 AND source_id = ?3",
        rusqlite::params![acoustid, source, source_id],
    );
}

/// Update peer_count for all entries with a given canonical_id.
#[allow(dead_code)]
pub fn update_peer_count(conn: &Connection, canonical_id: &str, count: i32) {
    let _ = conn.execute(
        "UPDATE track_identity SET peer_count = ?1, updated_at = unixepoch() WHERE canonical_id = ?2",
        rusqlite::params![count, canonical_id],
    );
}

/// Check if a track should participate in P2P aggregation.
/// Tracks qualify if they have a MusicBrainz ID, OR peer_count >= threshold.
#[allow(dead_code)]
pub fn is_aggregation_eligible(conn: &Connection, canonical_id: &str, peer_threshold: i32) -> bool {
    conn.query_row(
        "SELECT 1 FROM track_identity WHERE canonical_id = ?1 AND (musicbrainz_id IS NOT NULL OR peer_count >= ?2) LIMIT 1",
        rusqlite::params![canonical_id, peer_threshold],
        |_| Ok(true),
    )
    .unwrap_or(false)
}

use serde::{Deserialize, Serialize};
use tauri::Manager;

fn mb_api_url() -> String {
    crate::net_base::resolve("GOAMP_MB_API_URL", "https://musicbrainz.org/ws/2")
}
const MB_USER_AGENT: &str = "GOAMP/1.0 (https://github.com/moffaty/goamp)";

#[derive(Debug, Serialize, Deserialize)]
pub struct MusicBrainzMatch {
    pub mbid: String,
    pub title: String,
    pub artist: String,
    pub score: u32,
}

pub fn musicbrainz_search_url(artist: &str, title: &str) -> String {
    let norm_artist = normalize(artist);
    let norm_title = normalize(title);
    let q_artist = urlencoding::encode(&norm_artist);
    let q_title = urlencoding::encode(&norm_title);
    format!(
        "{}/recording?query=recording:{}+artist:{}&fmt=json&limit=3",
        mb_api_url(),
        q_title,
        q_artist
    )
}

/// Look up a track on MusicBrainz. Returns best match if score >= 90.
pub async fn musicbrainz_lookup(
    client: &reqwest::Client,
    artist: &str,
    title: &str,
) -> Option<MusicBrainzMatch> {
    let url = musicbrainz_search_url(artist, title);
    let resp = client
        .get(&url)
        .header("User-Agent", MB_USER_AGENT)
        .send()
        .await
        .ok()?;

    let body: serde_json::Value = resp.json().await.ok()?;
    let recordings = body.get("recordings")?.as_array()?;

    for rec in recordings {
        let score = rec.get("score")?.as_u64()? as u32;
        if score < 90 {
            continue;
        }
        let mbid = rec.get("id")?.as_str()?.to_string();
        let title = rec.get("title")?.as_str()?.to_string();
        let artist = rec
            .get("artist-credit")?
            .as_array()?
            .first()?
            .get("name")?
            .as_str()?
            .to_string();

        return Some(MusicBrainzMatch {
            mbid,
            title,
            artist,
            score,
        });
    }
    None
}

/// Tauri command: resolve track identity with optional MusicBrainz lookup.
#[tauri::command]
pub async fn resolve_track_id<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    source: String,
    source_id: String,
    artist: String,
    title: String,
    duration: f64,
) -> Result<String, String> {
    let db = app.state::<crate::db::Db>();
    let cid = {
        let conn =
            db.0.lock()
                .unwrap_or_else(|e: std::sync::PoisonError<_>| e.into_inner());
        let cid = resolve_or_create(&conn, &source, &source_id, &artist, &title, duration);
        // Check if MusicBrainz ID already set before releasing lock
        let has_mb: bool = conn.query_row(
            "SELECT musicbrainz_id FROM track_identity WHERE canonical_id = ?1 AND musicbrainz_id IS NOT NULL LIMIT 1",
            [&cid],
            |_| Ok(true),
        ).unwrap_or(false);
        if has_mb {
            return Ok(cid);
        }
        cid
    }; // lock released here

    if !artist.is_empty() && !title.is_empty() {
        if let Some(mb_match) = musicbrainz_lookup(&crate::http::CLIENT, &artist, &title).await {
            let conn =
                db.0.lock()
                    .unwrap_or_else(|e: std::sync::PoisonError<_>| e.into_inner());
            set_musicbrainz_id(&conn, &cid, &mb_match.mbid);
            eprintln!(
                "[GOAMP] MusicBrainz match: {} - {} (score={})",
                mb_match.artist, mb_match.title, mb_match.score
            );
        }
    }

    Ok(cid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn name_key_matches_the_vectors() {
        let all: Vec<(String, String, Option<String>)> =
            serde_json::from_str(include_str!("name_key_vectors.json")).unwrap();
        assert!(all.len() >= 40);
        for (artist, title, want) in all {
            assert_eq!(name_text(&artist, &title), want, "{artist} / {title}");
        }
        assert_eq!(
            name_key("Кино", "Группа крови").unwrap(),
            "name:v1:0e8db6d9feaba1394cc530fa5a631719c11fb0c7e8f2a005ae1c2ed97f6fc32b"
        );
        assert_eq!(name_key("", "Title"), None);
    }

    #[test]
    fn a_video_is_found_under_the_names_in_its_title() {
        let song = name_key("Artist", "Song").unwrap();
        assert!(name_keys("Some Channel", "Artist - Song (Official Video)").contains(&song));
        assert!(name_keys("", "Artist - Song").contains(&song));
        assert_eq!(name_keys("Artist", "Song"), [song]);
        assert!(name_keys("", "Song").is_empty());
    }

    #[test]
    fn test_normalize_artist_title() {
        assert_eq!(normalize("  Rick  ASTLEY "), "rick astley");
        assert_eq!(normalize("Beyoncé feat. Jay-Z"), "beyonce feat. jay-z");
    }

    #[test]
    fn test_compute_canonical_id() {
        let id = canonical_hash("Rick Astley", "Never Gonna Give You Up");
        assert_eq!(id.len(), 64); // SHA-256 hex
        assert_eq!(id, canonical_hash("Rick Astley", "Never Gonna Give You Up"));
        assert_eq!(id, canonical_hash("rick astley", "never gonna give you up"));
        assert_eq!(
            id,
            canonical_hash("  Rick Astley  ", " Never Gonna Give You Up ")
        );
    }

    #[test]
    fn test_canonical_id_differs_for_different_tracks() {
        let id1 = canonical_hash("Artist A", "Track 1");
        let id2 = canonical_hash("Artist A", "Track 2");
        assert_ne!(id1, id2);
    }

    #[test]
    fn test_resolve_with_db_cache() {
        let db = crate::db::test_db();
        let conn = db.0.lock().unwrap();

        let id = resolve_or_create(
            &conn,
            "youtube",
            "dQw4w9WgXcQ",
            "Rick Astley",
            "Never Gonna Give You Up",
            213.0,
        );
        assert!(!id.is_empty());

        let id2 = resolve_or_create(
            &conn,
            "youtube",
            "dQw4w9WgXcQ",
            "Rick Astley",
            "Never Gonna Give You Up",
            213.0,
        );
        assert_eq!(id, id2);

        let id3 = resolve_or_create(
            &conn,
            "soundcloud",
            "sc-12345",
            "Rick Astley",
            "Never Gonna Give You Up",
            213.0,
        );
        assert_eq!(id, id3);
    }

    #[test]
    fn test_resolve_updates_peer_count_on_existing_canonical() {
        let db = crate::db::test_db();
        let conn = db.0.lock().unwrap();

        resolve_or_create(&conn, "youtube", "vid1", "Artist", "Track", 180.0);
        resolve_or_create(&conn, "soundcloud", "sc1", "Artist", "Track", 180.0);

        let count: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM track_identity WHERE canonical_id = ?1",
                [canonical_hash("Artist", "Track")],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);
    }

    #[test]
    fn test_musicbrainz_id_propagates() {
        let db = crate::db::test_db();
        let conn = db.0.lock().unwrap();

        let cid = resolve_or_create(&conn, "youtube", "vid1", "Artist", "Track", 180.0);
        resolve_or_create(&conn, "soundcloud", "sc1", "Artist", "Track", 180.0);

        set_musicbrainz_id(&conn, &cid, "mb-uuid-123");

        let mb_count: i32 = conn.query_row(
            "SELECT COUNT(*) FROM track_identity WHERE canonical_id = ?1 AND musicbrainz_id = 'mb-uuid-123'",
            [&cid],
            |row| row.get(0),
        ).unwrap();
        assert_eq!(mb_count, 2);
    }

    /// Drives `resolve_track_id` over real IPC through the whole L1 loop:
    /// command -> reqwest -> `GOAMP_MB_API_URL` override -> stand ->
    /// recorded body -> deserialised `MusicBrainzMatch` -> `set_musicbrainz_id`.
    /// Closes the F1/F2 findings from the foundation review: nothing in the
    /// tree previously drove a command through the stand, which is why the
    /// stand's only route (`/ws/2`) was keyed on a path no real caller ever
    /// produces and its single recorded body was unreachable.
    ///
    /// `resolve_track_id` itself returns the canonical id (unconditionally),
    /// not the MBID, so the proof that the recorded body actually round-tripped
    /// is the `musicbrainz_id` column it wrote — asserted below against the
    /// stand's fixed MBID.
    #[test]
    fn resolve_track_id_reaches_the_stand_and_records_the_mbid() {
        crate::verify::stand::ensure();
        let (app, webview) = crate::verify::harness::mock_app();
        crate::verify::harness::seed_identity(
            &app,
            "stand-loop-canonical",
            "stand-loop-source",
            "stand-loop-id",
            "Stand Artist",
            "Stand Title",
        );

        let res = crate::verify::harness::invoke(
            &webview,
            "resolve_track_id",
            serde_json::json!({
                "source": "stand-loop-source",
                "sourceId": "stand-loop-id",
                "artist": "Stand Artist",
                "title": "Stand Title",
                "duration": 200.0,
            }),
        )
        .expect("resolve_track_id must succeed over real IPC");
        assert_eq!(
            res,
            serde_json::json!("stand-loop-canonical"),
            "must return the canonical id seeded by seed_identity"
        );

        let db = app.state::<crate::db::Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let mbid: String = conn
            .query_row(
                "SELECT musicbrainz_id FROM track_identity WHERE canonical_id = ?1",
                ["stand-loop-canonical"],
                |row| row.get(0),
            )
            .expect("the seeded row must carry the musicbrainz_id the command wrote");
        assert_eq!(
            mbid, "00000000-0000-0000-0000-000000000000",
            "must be the MBID recorded in stand::ROUTES, proving the loop actually ran"
        );
    }

    #[test]
    fn test_musicbrainz_query_url() {
        crate::verify::stand::ensure();
        let url = musicbrainz_search_url("Rick Astley", "Never Gonna Give You Up");
        assert!(url.contains("recording"));
        assert!(
            url.contains("rick+astley")
                || url.contains("rick%20astley")
                || url.contains("rick astley")
        );
        assert!(
            url.contains("never+gonna+give+you+up")
                || url.contains("never%20gonna")
                || url.contains("never gonna")
        );
    }

    #[test]
    fn test_aggregation_eligibility() {
        let db = crate::db::test_db();
        let conn = db.0.lock().unwrap();

        let cid = resolve_or_create(&conn, "local", "/music/rare.mp3", "Unknown", "Rare", 240.0);
        assert!(!is_aggregation_eligible(&conn, &cid, 3));

        update_peer_count(&conn, &cid, 5);
        assert!(is_aggregation_eligible(&conn, &cid, 3));

        let cid2 = resolve_or_create(&conn, "youtube", "vid2", "Known", "Song", 200.0);
        set_musicbrainz_id(&conn, &cid2, "mb-456");
        assert!(is_aggregation_eligible(&conn, &cid2, 100));
    }
}
