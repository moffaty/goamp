//! Custom `goamp-audio://` URI scheme — streaming audio for the autoplay queue.
//!
//! AutoplayFeature fills the Webamp queue instantly with
//! `goamp-audio://localhost/<videoId>` URLs (metadata only). When the webview's
//! <audio> element loads one — i.e. when that track is played — this handler:
//!
//!   1. Fast path: if a previous background download already cached the file,
//!      serves it from disk (with Range).
//!   2. Otherwise: resolves the direct googlevideo CDN URL (yt-dlp -g, cached
//!      in memory) and PROXIES the requested byte range from it. The webview
//!      drives chunked streaming by requesting successive ranges — playback
//!      starts in ~1-2s, no full download needed.
//!   3. In parallel, kicks off a one-off background download so the next play
//!      (or a replay) hits the instant disk cache.
//!
//! On Android the scheme also serves app-private files by absolute path
//! (`convertFileSrc(path, 'goampaudio')`), because Tauri's own asset protocol
//! breaks there for Range requests that do not start at byte 0.
//!
//! Android WebView quirk: for an intercepted request the WebView itself skips
//! `start` bytes of the body we return (Chromium's stream reader seeks to the
//! requested range). A body that already starts at `start` is too short, the
//! skip fails and the media element reports MEDIA_ERR_NETWORK mid-track. So
//! on Android every 206 body begins at byte 0 of the resource; see
//! [`webview_body`].

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use once_cell::sync::Lazy;
use tauri::http::{Request, Response};
use tauri::{AppHandle, UriSchemeContext, UriSchemeResponder, Wry};

/// Per-request byte cap — the <audio> element drives chunked streaming by
/// requesting successive ranges.
const CHUNK: u64 = 1024 * 1024;
/// googlevideo URLs expire (~6h) — refresh a bit early.
const URL_TTL: Duration = Duration::from_secs(5 * 3600);

struct CachedUrl {
    url: String,
    at: Instant,
}

/// Resolved direct CDN URLs — avoids re-running yt-dlp for every Range request.
static URL_CACHE: Lazy<Mutex<HashMap<String, CachedUrl>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
/// Full sizes of the tracks streamed from the network, by video id.
static STREAMED: Lazy<Mutex<HashMap<String, u64>>> = Lazy::new(|| Mutex::new(HashMap::new()));
/// Video ids whose background cache download is already in progress.
static CACHING: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));

/// Async URI-scheme handler registered for the `goamp-audio` scheme.
pub fn handle(
    ctx: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    if !crate::asset_protocol::is_player(ctx.webview_label()) {
        return responder.respond(err(403, "forbidden"));
    }
    let app = ctx.app_handle().clone();
    let uri = request.uri().to_string();
    let range = request
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok())
        .map(String::from);
    tauri::async_runtime::spawn(async move {
        // Its own task, so on a timeout the work (resolving the CDN URL,
        // starting the background download) still finishes for the next try.
        let work =
            tauri::async_runtime::spawn(async move { serve(&app, &uri, range.as_deref()).await });
        responder.respond(within_deadline(work).await);
    });
}

/// How long the Android WebView waits for this scheme. wry aborts the whole
/// process when a custom-protocol answer takes longer than 10 s, so a slow
/// yt-dlp resolve (several runs share one Python interpreter there) must give
/// up first: the media element gets an error and the player moves on.
#[cfg(target_os = "android")]
const RESPONSE_DEADLINE: Duration = Duration::from_secs(8);

async fn within_deadline(
    work: tauri::async_runtime::JoinHandle<Response<Cow<'static, [u8]>>>,
) -> Response<Cow<'static, [u8]>> {
    #[cfg(target_os = "android")]
    let result = match tokio::time::timeout(RESPONSE_DEADLINE, work).await {
        Ok(r) => r,
        Err(_) => return err(504, "audio not ready in time"),
    };
    #[cfg(not(target_os = "android"))]
    let result = work.await;
    result.unwrap_or_else(|e| err(500, &format!("audio handler failed: {e}")))
}

async fn serve(app: &AppHandle, uri: &str, range: Option<&str>) -> Response<Cow<'static, [u8]>> {
    if let Some(path) = local_file_from_uri(app, uri) {
        return serve_file(&path, range);
    }

    let video_id = video_id_from_uri(uri);
    if video_id.is_empty() {
        return err(400, "missing video id");
    }

    // 1. Fast path — a background download already cached the full file.
    let streamed = STREAMED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&video_id)
        .copied();
    if let Some(path) = crate::commands::youtube::cached_audio_path(app, &video_id) {
        let len = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if file_fits(parse_range(range).0, streamed, len) {
            crate::audio_cache::used_now(&path);
            let range = range.map(String::from);
            return tauri::async_runtime::spawn_blocking(move || {
                serve_file(&path, range.as_deref())
            })
            .await
            .unwrap_or_else(|e| err(500, &format!("cache read: {e}")));
        }
    }

    // A link may have expired or been refused: the second try gets a new one.
    let mut last = err(502, "no answer");
    for _ in 0..2 {
        // 2. Resolve the direct CDN URL (in-memory cached; yt-dlp -g with retry).
        let sound = crate::commands::youtube::first_sound(
            // Goes on when the network is faster: yt-dlp cleans up after itself.
            site_url(app, &video_id),
            from_network(app, &video_id, parse_range(range).0),
        )
        .await;
        let cdn = match sound {
            Ok((url, false)) => url,
            Ok((file, true)) => {
                let range = range.map(String::from);
                return tauri::async_runtime::spawn_blocking(move || {
                    serve_file(&file, range.as_deref())
                })
                .await
                .unwrap_or_else(|e| err(500, &format!("cache read: {e}")));
            }
            Err(e) => return err(502, &format!("resolve failed: {e}")),
        };

        // 3. Kick off a one-off background download for future instant playback.
        spawn_background_cache(app, &video_id);

        // Stream the requested range straight from googlevideo.
        last = proxy_range(&cdn, range).await;
        if last.status().is_success() {
            if let Some(total) = total_of(header_str(last.headers().get("content-range"))) {
                STREAMED
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(video_id, total);
            }
            return last;
        }
        if last.status().as_u16() == 416 {
            return last;
        }
        URL_CACHE
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&video_id);
    }
    last
}

/// Whether a request may be answered from the cached file. The player takes a
/// file whose size changes on the way for a broken one, so what began as a
/// stream goes on from a file only if the two are the same length.
fn file_fits(start: u64, streamed: Option<u64>, file_len: u64) -> bool {
    start == 0 || streamed.is_none_or(|total| total == file_len)
}

/// The full size out of `Content-Range: bytes 0-99/1234`.
fn total_of(content_range: Option<String>) -> Option<u64> {
    content_range?.rsplit('/').next()?.trim().parse().ok()
}

async fn site_url(app: &AppHandle, video_id: &str) -> Result<String, String> {
    if let Some(url) = known_url(video_id) {
        return Ok(url);
    }
    let (app, id) = (app.clone(), video_id.to_string());
    tauri::async_runtime::spawn(async move { resolve_url(&app, &id).await })
        .await
        .map_err(|e| e.to_string())?
}

/// Asks the network for a track that is played. A phone has no P2P node.
async fn from_network(app: &AppHandle, video_id: &str, start: u64) -> Option<String> {
    #[cfg(desktop)]
    return crate::p2p_search::for_playing(app, video_id, start).await;
    #[cfg(not(desktop))]
    {
        let _ = (app, video_id, start);
        None
    }
}

fn known_url(video_id: &str) -> Option<String> {
    let cache = URL_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    cache
        .get(video_id)
        .filter(|c| c.at.elapsed() < URL_TTL)
        .map(|c| c.url.clone())
}

/// yt-dlp -g with an in-memory URL cache and one retry.
async fn resolve_url(app: &AppHandle, video_id: &str) -> Result<String, String> {
    if let Some(url) = known_url(video_id) {
        return Ok(url);
    }

    let mut last_err = String::from("unknown error");
    for _ in 0..2 {
        match crate::commands::youtube::extract_audio_stream_url(app.clone(), video_id.to_string())
            .await
        {
            Ok(url) => {
                let mut cache = URL_CACHE.lock().unwrap_or_else(|e| e.into_inner());
                cache.insert(
                    video_id.to_string(),
                    CachedUrl {
                        url: url.clone(),
                        at: Instant::now(),
                    },
                );
                return Ok(url);
            }
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

/// Download the full audio to the on-disk cache once, in the background.
fn spawn_background_cache(app: &AppHandle, video_id: &str) {
    {
        let mut caching = CACHING.lock().unwrap_or_else(|e| e.into_inner());
        if caching.contains(video_id) {
            return;
        }
        caching.insert(video_id.to_string());
    }
    let app = app.clone();
    let vid = video_id.to_string();
    tauri::async_runtime::spawn(async move {
        let _ = crate::commands::youtube::extract_audio(app, vid.clone()).await;
        let mut caching = CACHING.lock().unwrap_or_else(|e| e.into_inner());
        caching.remove(&vid);
    });
}

/// Proxy a single byte range from the googlevideo CDN URL.
async fn proxy_range(cdn_url: &str, range: Option<&str>) -> Response<Cow<'static, [u8]>> {
    let (start, end_opt) = parse_range(range);
    let req_end = end_opt
        .unwrap_or(u64::MAX)
        .min(start.saturating_add(CHUNK - 1));
    let range_header = format!("bytes={start}-{req_end}");

    let resp = match crate::http::STREAM
        .get(cdn_url)
        .header("Range", &range_header)
        .header("User-Agent", "Mozilla/5.0")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return err(502, &format!("upstream request: {e}")),
    };

    let upstream_status = resp.status().as_u16();
    let content_range = header_str(resp.headers().get("content-range"));
    let content_type =
        header_str(resp.headers().get("content-type")).unwrap_or_else(|| "audio/webm".to_string());

    let bytes = match resp.bytes().await {
        Ok(b) => b.to_vec(),
        Err(e) => return err(502, &format!("upstream body: {e}")),
    };

    let status = if upstream_status == 200 {
        206
    } else {
        upstream_status
    };
    let mut builder = Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("Accept-Ranges", "bytes")
        .header("Access-Control-Allow-Origin", "*");
    if let Some(cr) = content_range {
        builder = builder.header("Content-Range", cr);
    }
    builder
        .body(Cow::Owned(webview_body(start, bytes)))
        .unwrap_or_else(|_| err(500, "failed to build response"))
}

/// Serve a file from disk. With a Range only that part is read: the player
/// asks for a long recording piece by piece.
pub(crate) fn serve_file(path: &str, range: Option<&str>) -> Response<Cow<'static, [u8]>> {
    let read = || -> std::io::Result<Response<Cow<'static, [u8]>>> {
        let mut file = std::fs::File::open(path)?;
        let total = file.metadata()?.len();
        let builder = Response::builder()
            .header("Content-Type", content_type(path))
            .header("Accept-Ranges", "bytes")
            .header("Access-Control-Allow-Origin", "*");
        let mut data = Vec::new();
        let built = if range.is_none() {
            file.read_to_end(&mut data)?;
            builder.status(200).body(Cow::Owned(data))
        } else {
            let (start, end_opt) = parse_range(range);
            if start >= total {
                return Ok(err(416, "range not satisfiable"));
            }
            let end = end_opt
                .unwrap_or(u64::MAX)
                .min(start.saturating_add(CHUNK - 1))
                .min(total - 1);
            // The WebView skips `start` bytes itself on Android (see module doc).
            let from = if cfg!(target_os = "android") {
                0
            } else {
                start
            };
            file.seek(SeekFrom::Start(from))?;
            file.take((end + 1).saturating_sub(from))
                .read_to_end(&mut data)?;
            builder
                .status(206)
                .header("Content-Range", format!("bytes {start}-{end}/{total}"))
                .body(Cow::Owned(data))
        };
        Ok(built.unwrap_or_else(|_| err(500, "build")))
    };
    read().unwrap_or_else(|e| err(404, &format!("file read: {e}")))
}

/// The body of a 206 response for the range starting at `start`.
///
/// Android's WebView skips `start` bytes of an intercepted response itself,
/// so there the body is padded to begin at byte 0 (the padding is never
/// played). Elsewhere it is the range as is.
fn webview_body(start: u64, bytes: Vec<u8>) -> Vec<u8> {
    if !cfg!(target_os = "android") || start == 0 {
        return bytes;
    }
    let mut body = vec![0u8; start as usize];
    body.extend_from_slice(&bytes);
    body
}

/// An app-private file named by the request (`goampaudio://localhost/<path>`
/// with the absolute path percent-encoded), or None for a video id. Only
/// files under the app's data or cache folders are served.
fn local_file_from_uri(app: &AppHandle, uri: &str) -> Option<String> {
    use tauri::Manager;
    let raw = video_id_from_uri(uri);
    let decoded = urlencoding::decode(&raw).ok()?;
    if !decoded.starts_with('/') {
        return None;
    }
    let path = std::fs::canonicalize(decoded.as_ref()).ok()?;
    let roots = [app.path().app_data_dir(), app.path().app_cache_dir()];
    let allowed = roots
        .into_iter()
        .flatten()
        .filter_map(|r| std::fs::canonicalize(r).ok())
        .any(|r| path.starts_with(r));
    allowed.then(|| path.to_string_lossy().into_owned())
}

/// Parse `Range: bytes=START-END` → (start, optional end).
fn parse_range(range: Option<&str>) -> (u64, Option<u64>) {
    let Some(spec) = range.and_then(|r| r.trim().strip_prefix("bytes=")) else {
        return (0, None);
    };
    let mut parts = spec.split('-');
    let start = parts
        .next()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    let end = parts.next().and_then(|s| {
        let t = s.trim();
        if t.is_empty() {
            None
        } else {
            t.parse().ok()
        }
    });
    (start, end)
}

fn header_str(v: Option<&tauri::http::HeaderValue>) -> Option<String> {
    v.and_then(|h| h.to_str().ok()).map(String::from)
}

/// The video id is the last path segment of the request URI.
fn video_id_from_uri(uri: &str) -> String {
    uri.split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("")
        .to_string()
}

fn content_type(path: &str) -> &'static str {
    let p = path.to_ascii_lowercase();
    if p.ends_with(".opus") || p.ends_with(".ogg") {
        "audio/ogg"
    } else if p.ends_with(".m4a") || p.ends_with(".mp4") || p.ends_with(".aac") {
        "audio/mp4"
    } else if p.ends_with(".webm") {
        "audio/webm"
    } else if p.ends_with(".mp3") {
        "audio/mpeg"
    } else if p.ends_with(".wav") {
        "audio/wav"
    } else if p.ends_with(".flac") {
        "audio/flac"
    } else if p.ends_with(".png") {
        "image/png"
    } else if p.ends_with(".jpg") || p.ends_with(".jpeg") {
        "image/jpeg"
    } else if p.ends_with(".webp") {
        "image/webp"
    } else {
        "application/octet-stream"
    }
}

pub(crate) fn err(status: u16, msg: &str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("Content-Type", "text/plain")
        .body(Cow::Owned(msg.as_bytes().to_vec()))
        .unwrap_or_else(|_| {
            Response::builder()
                .status(500)
                .body(Cow::Owned(Vec::new()))
                .expect("static empty response")
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stream_goes_on_from_the_file_only_when_they_are_the_same() {
        assert!(file_fits(0, Some(10), 20)); // starts over: any file will do
        assert!(file_fits(5, None, 20)); // played from the file all along
        assert!(file_fits(5, Some(20), 20));
        assert!(!file_fits(5, Some(10), 20));
    }

    #[test]
    fn reads_the_full_size() {
        assert_eq!(total_of(Some("bytes 0-99/1234".into())), Some(1234));
        assert_eq!(total_of(Some("bytes 0-99/*".into())), None);
        assert_eq!(total_of(None), None);
    }
}
