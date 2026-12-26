use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
#[cfg(desktop)]
use std::process::Stdio;
use tauri::Manager;

use crate::db::Db;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct YoutubeResult {
    pub id: String,
    pub title: String,
    pub channel: String,
    pub duration: f64,
    pub thumbnail: String,
    pub source: String,
    pub webpage_url: String,
    pub genre: String,
}

#[derive(Debug, Deserialize)]
struct YtDlpEntry {
    id: Option<String>,
    title: Option<String>,
    channel: Option<String>,
    uploader: Option<String>,
    duration: Option<f64>,
    thumbnail: Option<String>,
    thumbnails: Option<Vec<YtDlpThumb>>,
    webpage_url: Option<String>,
    genre: Option<String>,
    categories: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct YtDlpThumb {
    url: Option<String>,
}

pub(crate) fn cache_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> PathBuf {
    let base = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("goamp"));
    let dir = base.join("audio_cache");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Directory for managed binaries (yt-dlp etc); on Android, the updated
/// yt-dlp zipapp.
pub(crate) fn bin_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("goamp"))
        .join("bin");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub(crate) fn ytdlp_filename() -> &'static str {
    if cfg!(target_os = "android") {
        "yt-dlp.pyz"
    } else if cfg!(target_os = "windows") {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    }
}

/// The yt-dlp chosen for this run, so the version comparison below runs
/// once and not before every call. Cleared when an update installs a new one.
#[cfg(desktop)]
static RESOLVED_YTDLP: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);

#[cfg(desktop)]
pub(crate) fn forget_resolved_ytdlp() {
    *RESOLVED_YTDLP.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// Android: the zipapp chosen for this run ( = the bundled copy).
#[cfg(not(desktop))]
static RESOLVED_ZIPAPP: std::sync::Mutex<Option<Option<PathBuf>>> = std::sync::Mutex::new(None);

#[cfg(not(desktop))]
pub(crate) fn forget_resolved_ytdlp() {
    *RESOLVED_ZIPAPP.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// Android: the zipapp an update installed in , with its version.
#[cfg(not(desktop))]
pub(crate) fn managed_zipapp<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Option<(PathBuf, String)> {
    let p = bin_dir(app).join(ytdlp_filename());
    let v = crate::ytdlp_update::zipapp_version(&p)?;
    Some((p, v))
}

/// Android: which yt-dlp the embedded Python imports, the updated zipapp or
/// the bundled package (), whichever is newer.
#[cfg(not(desktop))]
async fn resolve_zipapp<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<PathBuf> {
    if let Some(chosen) = RESOLVED_ZIPAPP
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
    {
        return chosen;
    }
    let bundled = crate::android::ytdlp_bundled_version(app).await.ok();
    let chosen = crate::ytdlp_update::choose_zipapp(bundled.as_deref(), managed_zipapp(app));
    *RESOLVED_ZIPAPP.lock().unwrap_or_else(|e| e.into_inner()) = Some(chosen.clone());
    chosen
}

/// Android: run yt-dlp in the embedded Python through the GOAMP plugin.
#[cfg(not(desktop))]
async fn exec_ytdlp<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    args: &[&str],
) -> Result<std::process::Output, String> {
    let zipapp = resolve_zipapp(app).await;
    eprintln!("[GOAMP] yt-dlp (embedded, {:?}): {:?}", zipapp, args);
    let output =
        crate::android::ytdlp(app, args, zipapp.map(|p| p.to_string_lossy().to_string())).await?;
    if !output.status.success() {
        eprintln!(
            "[GOAMP] yt-dlp stderr: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    Ok(output)
}

#[cfg(desktop)]
/// The copy bundled next to the executable, if there is one.
fn bundled_ytdlp() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let p = exe.parent()?.join(ytdlp_filename());
    p.exists().then_some(p)
}

#[cfg(desktop)]
/// The copy GOAMP downloads and keeps current in `app_data/bin`.
fn managed_ytdlp<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<PathBuf> {
    let p = bin_dir(app).join(ytdlp_filename());
    p.exists().then_some(p)
}

#[cfg(desktop)]
/// Every yt-dlp binary GOAMP manages or ships, for version checks.
pub(crate) fn ytdlp_candidates<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Vec<PathBuf> {
    bundled_ytdlp()
        .into_iter()
        .chain(managed_ytdlp(app))
        .collect()
}

#[cfg(desktop)]
/// Find yt-dlp: the newer of the bundled and the auto-updated copy, else
/// the system PATH.
async fn find_ytdlp<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<PathBuf> {
    if let Some(p) = RESOLVED_YTDLP
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
    {
        if p.exists() || p == std::path::Path::new("yt-dlp") {
            return Some(p);
        }
    }

    let chosen = match (bundled_ytdlp(), managed_ytdlp(app)) {
        (Some(b), Some(m)) => {
            let bv = crate::ytdlp_update::installed_version(&b).await;
            let mv = crate::ytdlp_update::installed_version(&m).await;
            if crate::ytdlp_update::prefer_managed(bv.as_deref(), mv.as_deref()) {
                Some(m)
            } else {
                Some(b)
            }
        }
        (b, m) => b.or(m),
    }
    .or_else(system_ytdlp);

    if let Some(p) = &chosen {
        *RESOLVED_YTDLP.lock().unwrap_or_else(|e| e.into_inner()) = Some(p.clone());
    }
    chosen
}

#[cfg(desktop)]
fn system_ytdlp() -> Option<PathBuf> {
    let check_cmd = if cfg!(target_os = "windows") {
        "where"
    } else {
        "which"
    };
    let output = std::process::Command::new(check_cmd)
        .arg("yt-dlp")
        .output()
        .ok()?;
    output.status.success().then(|| PathBuf::from("yt-dlp"))
}

#[cfg(desktop)]
/// First run with no yt-dlp anywhere: download the latest one, verified
/// against the release checksums, into app_data/bin/.
async fn download_ytdlp<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    let dest = bin_dir(app).join(ytdlp_filename());
    eprintln!("[GOAMP] Downloading yt-dlp");
    crate::ytdlp_update::install_latest(&dest)
        .await
        .map_err(|e| format!("Failed to download yt-dlp: {e}"))?;
    forget_resolved_ytdlp();
    Ok(dest)
}

#[cfg(desktop)]
/// Get yt-dlp path, downloading if necessary
async fn ensure_ytdlp<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    if let Some(path) = find_ytdlp(app).await {
        return Ok(path);
    }
    download_ytdlp(app).await
}

#[cfg(desktop)]
fn new_command(program: &PathBuf) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd
}

#[cfg(desktop)]
async fn exec_ytdlp<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    args: &[&str],
) -> Result<std::process::Output, String> {
    let ytdlp = ensure_ytdlp(app).await?;
    eprintln!("[GOAMP] yt-dlp: {} {:?}", ytdlp.display(), args);

    let output = new_command(&ytdlp)
        .args(args)
        .output()
        .await
        .map_err(|e| format!("Failed to run yt-dlp ({}): {}", ytdlp.display(), e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        eprintln!("[GOAMP] yt-dlp stderr: {}", stderr);
    }
    Ok(output)
}

async fn run_ytdlp<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    args: &[&str],
) -> Result<std::process::Output, String> {
    let output = exec_ytdlp(app, args).await?;

    // An outdated extractor: fetch a newer yt-dlp and try once more.
    if !output.status.success()
        && crate::ytdlp_update::looks_outdated(&String::from_utf8_lossy(&output.stderr))
        && crate::ytdlp_update::update_now(app).await
    {
        eprintln!("[GOAMP] yt-dlp updated after a failure, retrying");
        return exec_ytdlp(app, args).await;
    }

    Ok(output)
}

#[tauri::command]
pub async fn search_youtube<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    query: String,
    limit: Option<u32>,
    source: Option<String>,
) -> Result<Vec<YoutubeResult>, String> {
    let count = limit.unwrap_or(20).min(100);
    let src = source.as_deref().unwrap_or("youtube");
    if src == "audius" {
        return crate::audius::search(&query, count).await;
    }

    let search_query = match src {
        "soundcloud" => format!("scsearch{}:{}", count, query),
        _ => format!("ytsearch{}:{}", count, query),
    };

    let mut args: Vec<String> = cookies_args(&app);
    args.extend([
        search_query,
        "--dump-json".to_string(),
        "--flat-playlist".to_string(),
        "--no-warnings".to_string(),
    ]);
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let output = run_ytdlp(&app, &arg_refs).await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp error: {}", stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(parse_entries(&stdout, src))
}

/// Infer the logical source from a page/playlist URL host. Only YouTube
/// results carry a bare video id; every other source is played by its page URL.
fn infer_source(url: &str) -> &'static str {
    let host = url
        .split("://")
        .nth(1)
        .unwrap_or(url)
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let is = |domain: &str| host == domain || host.ends_with(&format!(".{domain}"));
    if is("youtube.com") || is("youtu.be") {
        "youtube"
    } else if is("soundcloud.com") {
        "soundcloud"
    } else if is("bandcamp.com") {
        "bandcamp"
    } else {
        "web"
    }
}

/// The cover's address comes from the site behind a link: only the web is taken.
fn is_web_address(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

/// Parse one yt-dlp `--dump-json` line into a YoutubeResult, or None if unusable
/// (missing id, or a SoundCloud ≤31s preview). Pure — unit-testable without yt-dlp.
fn parse_entry(line: &str, src: &str) -> Option<YoutubeResult> {
    let entry: YtDlpEntry = serde_json::from_str(line).ok()?;
    let id = entry.id?;
    let title = entry.title.unwrap_or_else(|| "Unknown".into());
    let channel = entry
        .channel
        .or(entry.uploader)
        .unwrap_or_else(|| "Unknown".into());
    let duration = entry.duration.unwrap_or(0.0);

    // Bandcamp titles repeat the artist ("C418 - Key" by C418): keep the song name.
    let title = match title.strip_prefix(&format!("{channel} - ")) {
        Some(rest) if src == "bandcamp" && !rest.trim().is_empty() => rest.to_string(),
        _ => title,
    };

    // Filter out SoundCloud 30-second previews (unauthenticated).
    if src == "soundcloud" && duration <= 31.0 {
        return None;
    }

    let thumbnail = entry
        .thumbnail
        .or_else(|| {
            entry
                .thumbnails
                .and_then(|t| t.into_iter().last())
                .and_then(|t| t.url)
        })
        .filter(|u| is_web_address(u))
        .unwrap_or_default();

    let webpage_url = entry.webpage_url.unwrap_or_default();

    // Genre: prefer explicit genre field (SoundCloud), fall back to first category (YouTube).
    let genre = entry
        .genre
        .or_else(|| entry.categories.and_then(|c| c.into_iter().next()))
        .unwrap_or_default();

    Some(YoutubeResult {
        id,
        title,
        channel,
        duration,
        thumbnail,
        source: src.to_string(),
        webpage_url,
        genre,
    })
}

/// Parse a full yt-dlp `--dump-json` stdout (one JSON object per line).
fn parse_entries(stdout: &str, src: &str) -> Vec<YoutubeResult> {
    stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| parse_entry(line, src))
        .collect()
}

/// Import a whole playlist/album/set by URL (SoundCloud set, YouTube playlist, …).
/// Uses a full (non-flat) `--dump-json` so each track carries title + duration —
/// SoundCloud sets return nothing useful under `--flat-playlist`. Source is inferred
/// from the URL host, so cross-profile re-uploads import the same way.
#[tauri::command]
pub async fn import_playlist<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    url: String,
) -> Result<Vec<YoutubeResult>, String> {
    let src = infer_source(&url);
    let mut args: Vec<String> = cookies_args(&app);
    args.extend([
        url,
        "--dump-json".to_string(),
        "--no-warnings".to_string(),
        // Keep emitting good tracks even if one entry in the set fails to resolve.
        "--ignore-errors".to_string(),
    ]);
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let output = run_ytdlp(&app, &arg_refs).await?;

    // yt-dlp may exit non-zero on a partial failure while still printing usable
    // tracks, so parse stdout regardless and only error when nothing came back.
    let stdout = String::from_utf8_lossy(&output.stdout);
    let results = parse_entries(&stdout, src);
    if results.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("no tracks found for playlist: {}", stderr));
    }
    Ok(results)
}

/// Build a filesystem-safe `Artist - Title` stem. Pure — unit-testable.
fn sanitize_filename(artist: &str, title: &str) -> String {
    let a = artist.trim();
    let t = title.trim();
    let stem = match (a.is_empty(), t.is_empty()) {
        (false, false) => format!("{a} - {t}"),
        (true, false) => t.to_string(),
        (false, true) => a.to_string(),
        (true, true) => String::new(),
    };

    // Drop chars illegal on Windows/macOS/Linux + control chars; collapse whitespace.
    let mut out = String::with_capacity(stem.len());
    let mut prev_space = false;
    for c in stem.chars() {
        let bad =
            matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control();
        let ch = if bad || c.is_whitespace() { ' ' } else { c };
        if ch == ' ' {
            if prev_space {
                continue;
            }
            prev_space = true;
        } else {
            prev_space = false;
        }
        out.push(ch);
    }
    let out = out.trim().to_string();

    // Cap length (char-safe), then fall back if nothing usable remains.
    let capped: String = out.chars().take(120).collect();
    let capped = capped.trim().to_string();
    // Fall back when nothing meaningful survived (empty, or only separators like "-").
    if capped.chars().any(|c| c.is_alphanumeric()) {
        capped
    } else {
        "track".to_string()
    }
}

// --- P2P content seeding wiring (talks to the local goamp-node) ---

/// Stable, cross-peer content id. Both the seeder (on download) and the fetcher
/// (on play) compute the same string for the same track:
/// `youtube:<videoId>` / `soundcloud:<webpageUrl>`.
fn content_id(source: &str, native: &str) -> String {
    format!("{}:{}", source, native)
}

/// Best-effort: ask the local node to seed `path` under `track_id` (store in the
/// archive + announce to the DHT). Failures are ignored — seeding is optional.
async fn node_provide(track_id: String, path: String) {
    let body = serde_json::json!({ "track_id": track_id, "path": path });
    let _ = crate::http::CLIENT
        .post(format!("{}/content/provide", crate::node_addr::base()))
        .json(&body)
        .send()
        .await;
}

/// Setting that gates P2P seeding of downloaded tracks. OFF unless "1".
const SEED_ENABLED_SETTING: &str = "p2p_seed_enabled";

/// Default OFF: only an explicit "1" enables seeding.
fn parse_seed_enabled(v: Option<String>) -> bool {
    matches!(v.as_deref(), Some("1"))
}

pub(crate) fn seed_enabled<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    let db = app.state::<Db>();
    parse_seed_enabled(db.get_setting(SEED_ENABLED_SETTING))
}

/// Fire-and-forget seed so the download command returns immediately. No-op when
/// the user hasn't opted into seeding (default) or when there's no content id.
fn spawn_provide<R: tauri::Runtime>(app: &tauri::AppHandle<R>, track_id: String, path: String) {
    if track_id.is_empty() || !seed_enabled(app) {
        return;
    }
    tauri::async_runtime::spawn(node_provide(track_id, path));
}

/// Tells the node whether to serve tracks to peers. The node starts closed and
/// keeps the tracks it holds when sharing goes off; it just stops serving them.
pub(crate) async fn push_sharing<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let body = serde_json::json!({ "enabled": seed_enabled(app) });
    let _ = crate::http::CLIENT
        .post(format!("{}/content/sharing", crate::node_addr::base()))
        .json(&body)
        .send()
        .await;
}

/// Enable/disable P2P seeding of downloaded tracks (persisted).
#[tauri::command]
pub async fn set_seed_enabled<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    enabled: bool,
) -> Result<(), String> {
    app.state::<Db>()
        .set_setting(SEED_ENABLED_SETTING, if enabled { "1" } else { "0" });
    push_sharing(&app).await;
    Ok(())
}

/// Whether P2P seeding of downloaded tracks is currently enabled.
///
/// Runtime-generic so the verification gate can invoke it for real against
/// `tauri::test::MockRuntime` — same minimal, behaviour-preserving pattern
/// already used for `get_top_tracks_cmd`, `build_profile`, and friends;
/// production still infers `Wry` at the call site.
#[tauri::command]
pub fn get_seed_enabled<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<bool, String> {
    let db = app.state::<Db>();
    Ok(parse_seed_enabled(db.get_setting(SEED_ENABLED_SETTING)))
}

/// Best-effort peer fetch: if a peer serves `cid`, put the file into the cache
/// and return its path; else None. Only for those who share: the lookup tells
/// peers what is played. A short timeout keeps playback from ever stalling.
async fn node_fetch<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    cid: &str,
    dest_base: &std::path::Path,
) -> Option<String> {
    if !seed_enabled(app) {
        return None;
    }
    let resp = crate::http::CLIENT
        .get(format!("{}/content", crate::node_addr::base()))
        .query(&[("id", cid)])
        .timeout(std::time::Duration::from_secs(4))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let bytes = resp.bytes().await.ok()?;
    let ext = audio_ext(&bytes)?;
    let work = WorkDir::new(dest_base.parent()?).ok()?;
    let file = work.0.join(format!("track.{ext}"));
    fs::write(&file, &bytes).ok()?;
    publish(&file, dest_base).ok()
}

/// The format of what a peer sent, or None when it is not music at all.
fn audio_ext(bytes: &[u8]) -> Option<&'static str> {
    use lofty::file::{AudioFile, FileType};
    // WebM, which lofty does not read, is what YouTube mostly gives.
    if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return Some("webm");
    }
    let file = lofty::probe::Probe::new(std::io::Cursor::new(bytes))
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    if file.properties().duration().is_zero() {
        return None;
    }
    use lofty::file::TaggedFileExt;
    match file.file_type() {
        FileType::Mpeg => Some("mp3"),
        FileType::Mp4 => Some("m4a"),
        FileType::Opus => Some("opus"),
        FileType::Vorbis => Some("ogg"),
        FileType::Wav => Some("wav"),
        FileType::Aac => Some("aac"),
        _ => None,
    }
}

/// Where `download_track` saves files: the OS Downloads folder on desktop;
/// on Android GOAMP's own storage (`files/Music`), which needs no storage
/// permission and plays offline. "Export to Music" copies a file out of it.
pub(crate) fn downloads_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> PathBuf {
    #[cfg(not(desktop))]
    let dir = app.path().app_data_dir().map(|d| d.join("Music"));
    #[cfg(desktop)]
    let dir = app.path().download_dir();
    dir.unwrap_or_else(|_| std::env::temp_dir().join("goamp"))
}

/// Download a track's audio to the OS Downloads folder as `Artist - Title.ext`.
/// `url` is any yt-dlp page URL, or a bare YouTube video id. `track_id` is the
/// P2P content id to seed under (empty = don't seed). Returns the saved path.
#[tauri::command]
pub async fn download_track<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    url: String,
    title: String,
    artist: String,
    track_id: Option<String>,
) -> Result<String, String> {
    let page_url = if url.contains("://") {
        url
    } else {
        format!("https://www.youtube.com/watch?v={}", url)
    };

    let dir = downloads_dir(&app);
    let _ = fs::create_dir_all(&dir);

    let stem = sanitize_filename(&artist, &title);
    let base = dir.join(&stem);
    let out_arg = output_template(&base);

    // Primary: tagged mp3 (needs ffmpeg). Fallback: raw bestaudio.
    let mut args: Vec<String> = cookies_args(&app);
    args.extend([
        page_url.clone(),
        "-x".to_string(),
        "--audio-format".to_string(),
        "mp3".to_string(),
        "--audio-quality".to_string(),
        "5".to_string(),
        "--embed-metadata".to_string(),
        "--embed-thumbnail".to_string(),
        "--no-playlist".to_string(),
        "--no-warnings".to_string(),
        "-o".to_string(),
        out_arg.clone(),
    ]);
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let _ = run_ytdlp(&app, &arg_refs).await?;

    // The primary pass may exit non-zero when ffmpeg is missing (postprocessing
    // fails) yet still leave the fully-downloaded audio on disk — accept that file
    // instead of downloading a second time. Only fall back when nothing landed.
    if let Some(path) = find_cached_file(&base) {
        sweep_sidecar_images(&base);
        spawn_provide(&app, track_id.clone().unwrap_or_default(), path.clone());
        return Ok(path);
    }

    // Fallback: raw bestaudio, no post-processing (no ffmpeg needed).
    let mut args2: Vec<String> = cookies_args(&app);
    args2.extend([
        page_url,
        "-f".to_string(),
        "bestaudio".to_string(),
        "--no-playlist".to_string(),
        "--no-warnings".to_string(),
        "-o".to_string(),
        out_arg,
    ]);
    let arg_refs2: Vec<&str> = args2.iter().map(|s| s.as_str()).collect();
    let output2 = run_ytdlp(&app, &arg_refs2).await?;

    if !output2.status.success() {
        let stderr = String::from_utf8_lossy(&output2.stderr);
        return Err(format!("download failed: {}", stderr));
    }

    sweep_sidecar_images(&base);
    let path =
        find_cached_file(&base).ok_or_else(|| "file not found after download".to_string())?;
    spawn_provide(&app, track_id.unwrap_or_default(), path.clone());
    Ok(path)
}

/// Remove sidecar thumbnail images (`--embed-thumbnail` leaves these when ffmpeg
/// can't embed them) so the Downloads folder gets only the audio file.
fn sweep_sidecar_images(base: &std::path::Path) {
    for ext in &["jpg", "jpeg", "png", "webp"] {
        let _ = fs::remove_file(with_ext(base, ext));
    }
}

/// Extract audio from any yt-dlp supported URL (YouTube, SoundCloud, etc)
#[tauri::command]
pub async fn extract_audio_url<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    url: String,
) -> Result<String, String> {
    // Use URL hash as filename
    let base = cache_dir(&app).join(format!("{:x}", fnv_hash(&url)));
    if let Some(path) = find_cached_file(&base) {
        crate::audio_cache::used_now(&path);
        return Ok(path);
    }
    // Resolve-on-play: try a peer before yt-dlp; fall through on any miss.
    if let Some(p) = node_fetch(&app, &content_id("soundcloud", &url), &base).await {
        return Ok(p);
    }
    download_to_cache(&app, url, &base, &[]).await
}

pub(crate) fn fnv_hash(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// `base.ext`. Not `Path::with_extension`: it would cut "Vol. 2" at the dot.
fn with_ext(base: &std::path::Path, ext: &str) -> PathBuf {
    let mut name = base.as_os_str().to_os_string();
    name.push(".");
    name.push(ext);
    PathBuf::from(name)
}

/// The `-o` of yt-dlp for `base`. A percent sign in a title is not a field.
fn output_template(base: &std::path::Path) -> String {
    format!("{}.%(ext)s", base.to_string_lossy().replace('%', "%%"))
}

/// Formats a cached track may be in, in the order they are looked for.
const CACHED_EXTS: [&str; 8] = ["opus", "m4a", "mp3", "webm", "ogg", "wav", "aac", "mp4"];

fn find_cached_file(base: &std::path::Path) -> Option<String> {
    CACHED_EXTS
        .iter()
        .map(|ext| with_ext(base, ext))
        .find(|p| p.exists())
        .map(|p| p.to_string_lossy().to_string())
}

/// Return the path of an already-downloaded audio file for `video_id`, if any.
/// Used by the goamp-audio:// streaming protocol for its instant-cache path.
pub fn cached_audio_path(app: &tauri::AppHandle, video_id: &str) -> Option<String> {
    find_cached_file(&cache_dir(app).join(video_id))
}

/// Puts a finished file into the cache in one step: the player looks there at
/// any moment and must never find half a file.
fn publish(finished: &std::path::Path, base: &std::path::Path) -> Result<String, String> {
    if let Some(path) = find_cached_file(base) {
        return Ok(path); // another download of the same track was faster
    }
    let ext = finished
        .extension()
        .and_then(|e| e.to_str())
        .ok_or("downloaded file has no extension")?;
    let dest = with_ext(base, ext);
    fs::rename(finished, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

/// A folder of its own for one download, removed with everything in it.
struct WorkDir(PathBuf);

impl WorkDir {
    fn new(cache: &std::path::Path) -> Result<Self, String> {
        let dir = cache
            .join("unfinished")
            .join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(Self(dir))
    }
}

impl Drop for WorkDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Downloads the sound of `url` into the cache as `base.<ext>`, in the format
/// it is stored in: nothing is converted, so a track that is already playing
/// from the network goes on from the file byte for byte.
async fn download_to_cache<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    url: String,
    base: &std::path::Path,
    extra: &[&str],
) -> Result<String, String> {
    let work = WorkDir::new(&cache_dir(app))?;
    let track = work.0.join("track");
    let mut args: Vec<String> = cookies_args(app);
    args.extend([
        url,
        "-f".to_string(),
        "bestaudio/best".to_string(),
        "-o".to_string(),
        output_template(&track),
        "--no-warnings".to_string(),
    ]);
    args.extend(extra.iter().map(|a| a.to_string()));
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let output = run_ytdlp(app, &arg_refs).await?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("download failed: {}", stderr));
    }
    let finished = find_cached_file(&track).ok_or("file not found after download")?;
    publish(std::path::Path::new(&finished), base)
}

#[tauri::command]
pub async fn extract_audio<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    video_id: String,
) -> Result<String, String> {
    let base = cache_dir(&app).join(&video_id);
    if let Some(path) = find_cached_file(&base) {
        crate::audio_cache::used_now(&path);
        return Ok(path);
    }
    // Resolve-on-play: try a peer before yt-dlp; fall through on any miss.
    if let Some(p) = node_fetch(&app, &content_id("youtube", &video_id), &base).await {
        return Ok(p);
    }
    let url = format!("https://www.youtube.com/watch?v={}", video_id);
    download_to_cache(&app, url, &base, &["--no-playlist", "--fixup", "never"]).await
}

/// Extract a directly streamable audio URL WITHOUT downloading the file.
/// `yt-dlp -g` returns the direct CDN URL (n-parameter already deciphered, so
/// the browser gets full-speed playback). The webview's <audio> element then
/// streams it progressively — playback starts in ~1-2s instead of waiting for
/// a full download.
///
/// `input` may be a bare YouTube video id or any yt-dlp-supported page URL.
/// The returned URL is time-limited (~6h) — fine for immediate playback and
/// for the autoplay queue, not for persistent saved playlists.
#[tauri::command]
pub async fn extract_audio_stream_url<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    input: String,
) -> Result<String, String> {
    let url = if input.contains("://") {
        input
    } else {
        format!("https://www.youtube.com/watch?v={}", input)
    };

    let mut args: Vec<String> = cookies_args(&app);
    args.extend([
        url,
        "-g".to_string(),
        "-f".to_string(),
        "bestaudio".to_string(),
        "--no-playlist".to_string(),
        "--no-warnings".to_string(),
    ]);
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let output = run_ytdlp(&app, &arg_refs).await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp -g error: {}", stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .map(|l| l.trim())
        .find(|l| l.starts_with("http"))
        .map(|l| l.to_string())
        .ok_or_else(|| "no stream URL returned by yt-dlp".to_string())
}

// --- Chapters ---

/// One chapter of a long video: a song inside a mix, a set or a concert.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Chapter {
    pub start: f64,
    pub end: f64,
    pub title: String,
}

/// Parses yt-dlp's `%(chapters)j` output: a JSON list of
/// `{start_time, end_time, title}`, or `null`/`NA` when the video has none.
/// Chapters shorter than a second or out of order are dropped.
pub fn parse_chapters(stdout: &str) -> Vec<Chapter> {
    #[derive(Deserialize)]
    struct Raw {
        start_time: Option<f64>,
        end_time: Option<f64>,
        title: Option<String>,
    }
    let line = stdout
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with('['))
        .unwrap_or("");
    let raw: Vec<Raw> = serde_json::from_str(line).unwrap_or_default();
    let mut out: Vec<Chapter> = Vec::new();
    for r in raw {
        let (Some(start), Some(end)) = (r.start_time, r.end_time) else {
            continue;
        };
        if end - start < 1.0 || out.last().is_some_and(|c| start < c.start) {
            continue;
        }
        let title = r.title.unwrap_or_default().trim().to_string();
        out.push(Chapter { start, end, title });
    }
    out
}

fn chapter_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, Vec<Chapter>>> {
    static CACHE: std::sync::OnceLock<
        std::sync::Mutex<std::collections::HashMap<String, Vec<Chapter>>>,
    > = std::sync::OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// The chapters of a YouTube video, from the timestamps in its description.
/// Empty when it has none. Kept in memory for the session.
#[tauri::command]
pub async fn get_chapters<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    video_id: String,
) -> Result<Vec<Chapter>, String> {
    if !crate::sponsorblock::is_video_id(&video_id) {
        return Ok(Vec::new());
    }
    if let Some(hit) = chapter_cache()
        .lock()
        .ok()
        .and_then(|c| c.get(&video_id).cloned())
    {
        return Ok(hit);
    }
    let mut args: Vec<String> = cookies_args(&app);
    args.extend([
        format!("https://www.youtube.com/watch?v={video_id}"),
        "--skip-download".to_string(),
        "--no-playlist".to_string(),
        "--no-warnings".to_string(),
        "--print".to_string(),
        "%(chapters)j".to_string(),
    ]);
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let output = run_ytdlp(&app, &arg_refs).await?;
    if !output.status.success() {
        return Err(format!(
            "yt-dlp error: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    let chapters = parse_chapters(&String::from_utf8_lossy(&output.stdout));
    if let Ok(mut c) = chapter_cache().lock() {
        c.insert(video_id, chapters.clone());
    }
    Ok(chapters)
}

// --- YouTube cookies/auth ---

const YT_COOKIES_SETTING: &str = "youtube_cookies_path";

/// Save YouTube cookies file path to settings
#[tauri::command]
pub fn youtube_set_cookies<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    path: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    db.set_setting(YT_COOKIES_SETTING, &path);
    Ok(())
}

/// Get saved YouTube cookies path
#[tauri::command]
pub fn youtube_get_cookies<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<String>, String> {
    let db = app.state::<Db>();
    Ok(db.get_setting(YT_COOKIES_SETTING).filter(|s| !s.is_empty()))
}

/// Clear YouTube cookies
#[tauri::command]
pub fn youtube_clear_cookies<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    let db = app.state::<Db>();
    db.set_setting(YT_COOKIES_SETTING, "");
    Ok(())
}

fn cookies_args<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Vec<String> {
    let db = app.state::<Db>();
    if let Some(path) = db.get_setting(YT_COOKIES_SETTING) {
        if !path.is_empty() && std::path::Path::new(&path).exists() {
            return vec!["--cookies".to_string(), path];
        }
    }
    Vec::new()
}

// --- YouTube playlist import ---

/// Fetch playlist metadata (title + track list) from a YouTube playlist URL
#[tauri::command]
pub async fn youtube_get_playlist<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    url: String,
) -> Result<Vec<YoutubeResult>, String> {
    let mut args: Vec<String> = cookies_args(&app);
    args.extend([
        url,
        "--dump-json".to_string(),
        "--flat-playlist".to_string(),
        "--no-warnings".to_string(),
    ]);

    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let output = run_ytdlp(&app, &arg_refs).await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp error: {}", stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let results: Vec<YoutubeResult> = stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| {
            let entry: YtDlpEntry = serde_json::from_str(line).ok()?;
            let id = entry.id?;
            let title = entry.title.unwrap_or_else(|| "Unknown".into());
            let channel = entry
                .channel
                .or(entry.uploader)
                .unwrap_or_else(|| "Unknown".into());
            let duration = entry.duration.unwrap_or(0.0);
            let thumbnail = entry
                .thumbnail
                .or_else(|| {
                    entry
                        .thumbnails
                        .and_then(|t| t.into_iter().last())
                        .and_then(|t| t.url)
                })
                .filter(|u| is_web_address(u))
                .unwrap_or_default();
            let webpage_url = entry.webpage_url.unwrap_or_default();
            let genre = entry
                .genre
                .or_else(|| entry.categories.and_then(|c| c.into_iter().next()))
                .unwrap_or_default();

            Some(YoutubeResult {
                id,
                title,
                channel,
                duration,
                thumbnail,
                source: "youtube".to_string(),
                webpage_url,
                genre,
            })
        })
        .collect();

    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_chapters_and_drops_bad_ones() {
        let out = r#"[{"start_time": 0.0, "end_time": 210.5, "title": "Intro - Song"}, {"start_time": 210.5, "end_time": 210.9, "title": "blip"}, {"start_time": 210.5, "end_time": 420.0, "title": " Second "}]"#;
        let ch = parse_chapters(out);
        assert_eq!(ch.len(), 2);
        assert_eq!(ch[0].title, "Intro - Song");
        assert_eq!(
            ch[1],
            Chapter {
                start: 210.5,
                end: 420.0,
                title: "Second".into()
            }
        );
        assert!(parse_chapters("NA").is_empty());
        assert!(parse_chapters("null").is_empty());
    }

    #[test]
    fn infers_source_from_url_host() {
        assert_eq!(
            infer_source(
                "https://soundcloud.com/sofiya-chernyak-646218391/sets/koroli-abstrakta-vi"
            ),
            "soundcloud"
        );
        assert_eq!(
            infer_source("https://www.youtube.com/playlist?list=PLabc"),
            "youtube"
        );
        assert_eq!(infer_source("https://youtu.be/kJQP7kiw5Fk"), "youtube");
        assert_eq!(
            infer_source("https://music.youtube.com/watch?v=x"),
            "youtube"
        );
        assert_eq!(
            infer_source("https://artist.bandcamp.com/album/some-album"),
            "bandcamp"
        );
        assert_eq!(infer_source("https://vimeo.com/123"), "web");
        // A YouTube link in a query string does not make the page YouTube.
        assert_eq!(
            infer_source("https://example.com/?u=youtube.com/watch"),
            "web"
        );
    }

    #[test]
    fn bandcamp_titles_drop_the_repeated_artist() {
        let line = r#"{"id":"1660675500","title":"C418 - Key","uploader":"C418","duration":65.0,"webpage_url":"https://c418.bandcamp.com/track/key"}"#;
        let r = parse_entry(line, "bandcamp").unwrap();
        assert_eq!(r.title, "Key");
        assert_eq!(r.channel, "C418");
        assert_eq!(r.source, "bandcamp");
        assert_eq!(r.webpage_url, "https://c418.bandcamp.com/track/key");
        // Other sources keep the title as uploaded.
        assert_eq!(parse_entry(line, "web").unwrap().title, "C418 - Key");
    }

    #[test]
    fn parses_a_track_line_with_metadata() {
        let line = r#"{"id":"t1","title":"Некропатруль","uploader":"ежемесячные","duration":260.0,"webpage_url":"https://soundcloud.com/x/y","genre":"rap"}"#;
        let r = parse_entry(line, "soundcloud").expect("should parse");
        assert_eq!(r.id, "t1");
        assert_eq!(r.title, "Некропатруль");
        assert_eq!(r.channel, "ежемесячные");
        assert_eq!(r.duration, 260.0);
        assert_eq!(r.source, "soundcloud");
        assert_eq!(r.genre, "rap");
    }

    #[test]
    fn drops_soundcloud_preview_but_keeps_full_track() {
        let preview = r#"{"id":"p","title":"Preview","duration":30.0}"#;
        let full = r#"{"id":"f","title":"Full","duration":200.0}"#;
        assert!(parse_entry(preview, "soundcloud").is_none());
        assert!(parse_entry(full, "soundcloud").is_some());
        // Same 30s clip on YouTube is not a preview — kept.
        assert!(parse_entry(preview, "youtube").is_some());
    }

    #[test]
    fn sanitize_strips_illegal_chars_and_collapses_space() {
        let n = sanitize_filename("AC/DC", "Back:In*Black?");
        assert!(!n.contains('/'));
        assert!(!n.contains(':'));
        assert!(!n.contains('*'));
        assert!(!n.contains('?'));
        assert_eq!(n, "AC DC - Back In Black");
    }

    #[test]
    fn sanitize_handles_one_sided_and_empty_metadata() {
        assert_eq!(sanitize_filename("", "Just Title"), "Just Title");
        assert_eq!(sanitize_filename("Just Artist", ""), "Just Artist");
        assert_eq!(sanitize_filename("", ""), "track");
        // Only-illegal input collapses to the fallback, never empty.
        assert_eq!(sanitize_filename("///", "***"), "track");
    }

    #[test]
    fn a_title_with_dots_and_percents_keeps_its_name() {
        let dir = std::env::temp_dir().join(format!("goamp-dots-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let base = dir.join("Band - 100% Live Vol. 2");
        let file = dir.join("Band - 100% Live Vol. 2.mp3");
        fs::write(&file, b"x").unwrap();
        assert_eq!(
            find_cached_file(&base),
            Some(file.to_string_lossy().into_owned())
        );
        assert!(output_template(&base).ends_with("Band - 100%% Live Vol. 2.%(ext)s"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn covers_come_from_the_web_only() {
        let bad = r#"{"id":"a","title":"T","thumbnail":"x\" onerror=\"alert(1)"}"#;
        assert_eq!(parse_entry(bad, "youtube").unwrap().thumbnail, "");
        let good = r#"{"id":"a","title":"T","thumbnail":"https://i.example/a.jpg"}"#;
        assert_eq!(
            parse_entry(good, "youtube").unwrap().thumbnail,
            "https://i.example/a.jpg"
        );
    }

    #[test]
    fn a_peer_must_send_music() {
        let mp3 = include_bytes!("../../../e2e/fixtures/tone.mp3");
        assert_eq!(audio_ext(mp3), Some("mp3"));
        assert_eq!(audio_ext(b"<html>not music</html>"), None);
        assert_eq!(audio_ext(b""), None);
    }

    #[test]
    fn a_track_appears_in_the_cache_only_when_it_is_whole() {
        let cache = std::env::temp_dir().join(format!("goamp-cache-{}", uuid::Uuid::new_v4()));
        let base = cache.join("dQw4w9WgXcQ");
        let work = WorkDir::new(&cache).unwrap();
        let file = work.0.join("track.webm");
        fs::write(&file, b"whole").unwrap();
        assert_eq!(find_cached_file(&base), None);

        let path = publish(&file, &base).unwrap();
        assert!(path.ends_with("dQw4w9WgXcQ.webm"));
        assert_eq!(fs::read(&path).unwrap(), b"whole");

        // A second download of the same track leaves the first file alone.
        let late = work.0.join("track.m4a");
        fs::write(&late, b"late").unwrap();
        assert_eq!(publish(&late, &base).unwrap(), path);

        let dir = work.0.clone();
        drop(work);
        assert!(!dir.exists());
        let _ = fs::remove_dir_all(&cache);
    }

    #[test]
    fn seed_enabled_defaults_off() {
        assert!(!parse_seed_enabled(None));
        assert!(!parse_seed_enabled(Some("0".into())));
        assert!(!parse_seed_enabled(Some("".into())));
        assert!(!parse_seed_enabled(Some("true".into())));
        assert!(parse_seed_enabled(Some("1".into())));
    }

    #[test]
    fn content_id_is_stable_per_source() {
        assert_eq!(content_id("youtube", "abc123"), "youtube:abc123");
        assert_eq!(
            content_id("soundcloud", "https://soundcloud.com/x/y"),
            "soundcloud:https://soundcloud.com/x/y"
        );
    }

    #[test]
    fn sanitize_caps_length() {
        let long = "x".repeat(500);
        let n = sanitize_filename(&long, &long);
        assert!(n.chars().count() <= 120);
        assert!(!n.is_empty());
    }

    #[test]
    fn parse_entries_sums_a_set() {
        let stdout = concat!(
            r#"{"id":"a","title":"A","duration":100.0}"#,
            "\n",
            r#"{"id":"b","title":"B","duration":150.0}"#,
            "\n",
            "\n", // blank line ignored
            r#"not-json"#,
        );
        let rows = parse_entries(stdout, "soundcloud");
        assert_eq!(rows.len(), 2);
        let total: f64 = rows.iter().map(|r| r.duration).sum();
        assert_eq!(total, 250.0);
    }
}
