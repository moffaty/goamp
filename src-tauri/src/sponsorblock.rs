//! Skip segments from SponsorBlock (https://sponsor.ajay.app): community
//! marked parts of YouTube videos. For music, the useful category is
//! `music_offtopic`, the talking, skits and silence around the song in a
//! music video; sponsor reads, self-promotion and "subscribe" reminders come
//! along.
//!
//! Lookups use the hash-prefix endpoint: only the first four hex digits of
//! the video id's SHA-256 leave the machine, so the server does not learn
//! which video is playing. Answers are cached in SQLite for a day, since
//! segments keep being added.

use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;

const CACHE_TTL_SECS: i64 = 24 * 60 * 60;
const CATEGORIES: &str = r#"["music_offtopic","sponsor","selfpromo","interaction"]"#;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SkipSegment {
    /// Seconds from the start of the video.
    pub start: f64,
    pub end: f64,
    pub category: String,
}

#[derive(Deserialize)]
struct VideoRecord {
    #[serde(rename = "videoID")]
    video_id: String,
    #[serde(default)]
    segments: Vec<SegmentRecord>,
}

#[derive(Deserialize)]
struct SegmentRecord {
    segment: (f64, f64),
    #[serde(default)]
    category: String,
    #[serde(rename = "actionType", default)]
    action_type: String,
}

fn base_url() -> String {
    crate::net_base::resolve("GOAMP_SPONSORBLOCK_URL", "https://sponsor.ajay.app/api")
}

/// A YouTube video id: 11 characters of `[A-Za-z0-9_-]`.
pub fn is_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn hash_prefix(video_id: &str) -> String {
    Sha256::digest(video_id.as_bytes())
        .iter()
        .take(2)
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The segments of `video_id` from the hash-prefix answer, which also holds
/// other videos that share the prefix. Only skip actions, in time order.
fn segments_for(records: Vec<VideoRecord>, video_id: &str) -> Vec<SkipSegment> {
    let mut out: Vec<SkipSegment> = records
        .into_iter()
        .filter(|r| r.video_id == video_id)
        .flat_map(|r| r.segments)
        .filter(|s| s.action_type.is_empty() || s.action_type == "skip")
        .filter(|s| s.segment.1 > s.segment.0)
        .map(|s| SkipSegment {
            start: s.segment.0,
            end: s.segment.1,
            category: s.category,
        })
        .collect();
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    out
}

async fn lookup(video_id: &str) -> Result<Vec<SkipSegment>, String> {
    let mut url = reqwest::Url::parse(&format!(
        "{}/skipSegments/{}",
        base_url(),
        hash_prefix(video_id)
    ))
    .map_err(|e| format!("SponsorBlock: {e}"))?;
    url.query_pairs_mut().append_pair("categories", CATEGORIES);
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
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("SponsorBlock: {e}"))?;
    // 404: no video with this prefix has segments.
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(Vec::new());
    }
    if !resp.status().is_success() {
        return Err(format!("SponsorBlock: HTTP {}", resp.status()));
    }
    let records: Vec<VideoRecord> = resp
        .json()
        .await
        .map_err(|e| format!("SponsorBlock: {e}"))?;
    Ok(segments_for(records, video_id))
}

pub fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sponsorblock_cache (
            video_id TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            fetched_at INTEGER NOT NULL DEFAULT (unixepoch())
        );",
    )
}

fn cached(conn: &Connection, video_id: &str, now: i64) -> Option<Vec<SkipSegment>> {
    let (data, at): (String, i64) = conn
        .query_row(
            "SELECT data, fetched_at FROM sponsorblock_cache WHERE video_id = ?1",
            params![video_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten()?;
    if now - at >= CACHE_TTL_SECS {
        return None;
    }
    serde_json::from_str(&data).ok()
}

fn store(conn: &Connection, video_id: &str, segments: &[SkipSegment], now: i64) {
    let data = serde_json::to_string(segments).unwrap_or_else(|_| "[]".into());
    let _ = conn.execute(
        "INSERT OR REPLACE INTO sponsorblock_cache (video_id, data, fetched_at) VALUES (?1, ?2, ?3)",
        params![video_id, data, now],
    );
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// The parts of a YouTube video to skip, from the cache or SponsorBlock.
/// Anything that is not a video id gets an empty list.
#[tauri::command]
pub async fn get_skip_segments<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    video_id: String,
) -> Result<Vec<SkipSegment>, String> {
    if !is_video_id(&video_id) {
        return Ok(Vec::new());
    }
    let now = now_secs();
    {
        let db = app.state::<crate::db::Db>();
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(hit) = cached(&conn, &video_id, now) {
            return Ok(hit);
        }
    }

    let segments = lookup(&video_id).await?;

    let db = app.state::<crate::db::Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    store(&conn, &video_id, &segments, now);
    Ok(segments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn video_ids() {
        assert!(is_video_id("kJQP7kiw5Fk"));
        assert!(is_video_id("a-b_c123456"));
        assert!(!is_video_id("kJQP7kiw5F"));
        assert!(!is_video_id("../etc/pass"));
        assert!(!is_video_id("song.mp3abc"));
    }

    #[test]
    fn prefix_is_four_hex_digits_of_sha256() {
        assert_eq!(hash_prefix("kJQP7kiw5Fk"), "f1d9");
        assert_eq!(hash_prefix("dQw4w9WgXcQ"), "5f6b");
    }

    #[test]
    fn keeps_only_this_videos_skip_segments_in_order() {
        let raw = r#"[
            {"videoID":"other123456","segments":[{"segment":[1,2],"category":"sponsor","actionType":"skip"}]},
            {"videoID":"kJQP7kiw5Fk","segments":[
                {"segment":[249.38,281.5],"category":"music_offtopic","actionType":"skip"},
                {"segment":[30,40],"category":"sponsor","actionType":"mute"},
                {"segment":[5,5],"category":"sponsor","actionType":"skip"},
                {"segment":[0,21.8],"category":"music_offtopic","actionType":"skip"}
            ]}
        ]"#;
        let records: Vec<VideoRecord> = serde_json::from_str(raw).unwrap();
        let got = segments_for(records, "kJQP7kiw5Fk");
        assert_eq!(
            got,
            vec![
                SkipSegment {
                    start: 0.0,
                    end: 21.8,
                    category: "music_offtopic".into()
                },
                SkipSegment {
                    start: 249.38,
                    end: 281.5,
                    category: "music_offtopic".into()
                },
            ]
        );
    }

    #[test]
    fn cache_round_trip_and_expiry() {
        let conn = Connection::open_in_memory().unwrap();
        ensure_table(&conn).unwrap();
        let segs = vec![SkipSegment {
            start: 0.0,
            end: 4.0,
            category: "music_offtopic".into(),
        }];
        store(&conn, "kJQP7kiw5Fk", &segs, 1000);
        assert_eq!(cached(&conn, "kJQP7kiw5Fk", 1000 + 60), Some(segs));
        assert_eq!(cached(&conn, "kJQP7kiw5Fk", 1000 + CACHE_TTL_SECS), None);
        store(&conn, "dQw4w9WgXcQ", &[], 1000);
        assert_eq!(cached(&conn, "dQw4w9WgXcQ", 1001), Some(vec![]));
    }
}
