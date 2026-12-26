use crate::db::Db;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{Emitter, Manager};
use tokio::sync::{broadcast, watch, Mutex as TokioMutex};

// ─── Types ───

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RadioStation {
    pub stationuuid: String,
    pub name: String,
    pub url: String,
    pub url_resolved: String,
    pub homepage: String,
    pub favicon: String,
    pub tags: String,
    pub country: String,
    pub countrycode: String,
    pub language: String,
    pub codec: String,
    pub bitrate: i32,
    pub votes: i32,
    pub clickcount: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RadioTag {
    pub name: String,
    pub stationcount: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct RadioNowPlaying {
    pub title: String,
    pub station_name: String,
    pub station_uuid: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CachedSegment {
    /// Stays with the song while older ones leave the memory.
    pub index: usize,
    pub title: String,
    pub duration_secs: f64,
}

// ─── Stream state (managed by Tauri) ───

pub struct RadioStreamState {
    /// The run that is on air, 0 when stopped. Every play gets a new number, so
    /// a stream of the station before stops by itself and never mixes in.
    pub current: Arc<AtomicU64>,
    runs: AtomicU64,
    /// What the station on air sends, once it has answered.
    head: Arc<watch::Sender<StreamHead>>,
    /// Audio for the player, with the run it belongs to. Empty means the end.
    audio: broadcast::Sender<(u64, Arc<Vec<u8>>)>,
    pub station: Arc<TokioMutex<Option<RadioStation>>>,
    pub current_title: Arc<TokioMutex<String>>,
    pub cache: Arc<TokioMutex<StreamCache>>,
    pub proxy_port: Arc<TokioMutex<Option<u16>>>,
}

impl RadioStreamState {
    pub fn new() -> Self {
        Self {
            current: Arc::new(AtomicU64::new(0)),
            runs: AtomicU64::new(0),
            head: Arc::new(watch::channel(StreamHead::Waiting).0),
            audio: broadcast::channel(256).0,
            station: Arc::new(TokioMutex::new(None)),
            current_title: Arc::new(TokioMutex::new(String::new())),
            cache: Arc::new(TokioMutex::new(StreamCache::new(10 * 1024 * 1024))), // ~10MB = ~10min at 128kbps
            proxy_port: Arc::new(TokioMutex::new(None)),
        }
    }

    /// The file extension that fits the audio kept in memory.
    fn cached_ext(&self) -> &'static str {
        match *self.head.borrow() {
            StreamHead::Ready(kind) => file_ext(kind),
            _ => "mp3",
        }
    }
}

/// A station's answer: its audio format, or why there is no sound.
#[derive(Debug, Clone, PartialEq)]
pub enum StreamHead {
    Waiting,
    Ready(&'static str),
    Failed(String),
}

// ─── Ring buffer cache ───

pub struct StreamCache {
    buffer: VecDeque<u8>,
    max_size: usize,
    segments: Vec<SegmentMarker>,
    next_id: usize,
}

struct SegmentMarker {
    id: usize,
    title: String,
    byte_offset: usize,
    timestamp: std::time::Instant,
}

impl StreamCache {
    fn new(max_size: usize) -> Self {
        Self {
            buffer: VecDeque::with_capacity(max_size),
            max_size,
            segments: Vec::new(),
            next_id: 0,
        }
    }

    pub fn push(&mut self, data: &[u8]) {
        self.buffer.extend(data);
        while self.buffer.len() > self.max_size {
            let excess = self.buffer.len() - self.max_size;
            self.buffer.drain(..excess);
            // Adjust offsets
            for m in &mut self.segments {
                m.byte_offset = m.byte_offset.saturating_sub(excess);
            }
            self.segments.retain(|m| m.byte_offset > 0);
        }
    }

    pub fn mark_track(&mut self, title: String) {
        self.next_id += 1;
        self.segments.push(SegmentMarker {
            id: self.next_id,
            title,
            byte_offset: self.buffer.len(),
            timestamp: std::time::Instant::now(),
        });
    }

    pub fn list_segments(&self) -> Vec<CachedSegment> {
        self.segments
            .iter()
            .enumerate()
            .map(|(i, m)| {
                let end = self
                    .segments
                    .get(i + 1)
                    .map(|n| n.timestamp)
                    .unwrap_or_else(std::time::Instant::now);
                CachedSegment {
                    index: m.id,
                    title: m.title.clone(),
                    duration_secs: end.duration_since(m.timestamp).as_secs_f64(),
                }
            })
            .collect()
    }

    pub fn extract_segment(&self, id: usize) -> Option<Vec<u8>> {
        let index = self.segments.iter().position(|m| m.id == id)?;
        let start = self.segments[index].byte_offset;
        let end = self
            .segments
            .get(index + 1)
            .map(|m| m.byte_offset)
            .unwrap_or(self.buffer.len());
        if start >= self.buffer.len() || end > self.buffer.len() || start >= end {
            return None;
        }
        Some(self.buffer.range(start..end).copied().collect())
    }

    /// Extract the last N seconds of raw audio (based on bitrate estimate)
    pub fn extract_last_secs(&self, secs: f64, bitrate_kbps: i32) -> Vec<u8> {
        // Own stations and some of the catalog do not say their bitrate.
        let bitrate_kbps = if bitrate_kbps > 0 { bitrate_kbps } else { 128 };
        let bytes = (bitrate_kbps as f64 * 1000.0 / 8.0 * secs) as usize;
        let start = self.buffer.len().saturating_sub(bytes);
        self.buffer.range(start..).copied().collect()
    }

    pub fn clear(&mut self) {
        self.buffer.clear();
        self.segments.clear();
    }
}

// ─── radio-browser.info API ───

fn rb_api() -> String {
    crate::net_base::resolve(
        "GOAMP_RADIO_BROWSER_URL",
        "https://de1.api.radio-browser.info/json",
    )
}

fn http_client() -> Client {
    Client::builder()
        .user_agent("GOAMP/1.0")
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .unwrap_or_default()
}

#[tauri::command]
pub async fn radio_search(
    query: String,
    tag: Option<String>,
    country: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<RadioStation>, String> {
    let client = http_client();
    let limit = limit.unwrap_or(50);

    let mut url = format!(
        "{}/stations/search?limit={}&order=clickcount&reverse=true",
        rb_api(),
        limit
    );
    if !query.is_empty() {
        url.push_str(&format!("&name={}", urlencoding::encode(&query)));
    }
    if let Some(t) = &tag {
        url.push_str(&format!("&tag={}", urlencoding::encode(t)));
    }
    if let Some(c) = &country {
        url.push_str(&format!("&country={}", urlencoding::encode(c)));
    }

    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let stations: Vec<RadioStation> = resp.json().await.map_err(|e| e.to_string())?;
    Ok(stations)
}

#[tauri::command]
pub async fn radio_top_stations(limit: Option<u32>) -> Result<Vec<RadioStation>, String> {
    let client = http_client();
    let limit = limit.unwrap_or(100);
    let url = format!("{}/stations/topvote?limit={}", rb_api(), limit);
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let stations: Vec<RadioStation> = resp.json().await.map_err(|e| e.to_string())?;
    Ok(stations)
}

#[tauri::command]
pub async fn radio_by_tag(tag: String, limit: Option<u32>) -> Result<Vec<RadioStation>, String> {
    let client = http_client();
    let limit = limit.unwrap_or(50);
    let url = format!(
        "{}/stations/bytag/{}?limit={}&order=clickcount&reverse=true",
        rb_api(),
        urlencoding::encode(&tag),
        limit
    );
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let stations: Vec<RadioStation> = resp.json().await.map_err(|e| e.to_string())?;
    Ok(stations)
}

#[tauri::command]
pub async fn radio_tags() -> Result<Vec<RadioTag>, String> {
    let client = http_client();
    let url = format!(
        "{}/tags?order=stationcount&reverse=true&limit=200",
        rb_api()
    );
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let tags: Vec<RadioTag> = resp.json().await.map_err(|e| e.to_string())?;
    // Filter out tags with very few stations
    Ok(tags.into_iter().filter(|t| t.stationcount >= 10).collect())
}

// ─── Favorite stations (DB) ───

#[tauri::command]
pub async fn radio_add_favorite<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    station_json: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "INSERT OR REPLACE INTO radio_favorites (stationuuid, data) VALUES (?1, ?2)",
        rusqlite::params![
            serde_json::from_str::<RadioStation>(&station_json)
                .map_err(|e| e.to_string())?
                .stationuuid,
            station_json
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn radio_remove_favorite<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    stationuuid: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "DELETE FROM radio_favorites WHERE stationuuid = ?1",
        [&stationuuid],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn radio_list_favorites<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<RadioStation>, String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut stmt = conn
        .prepare("SELECT data FROM radio_favorites ORDER BY added_at DESC")
        .map_err(|e| e.to_string())?;
    let stations: Vec<RadioStation> = stmt
        .query_map([], |row| {
            let json: String = row.get(0)?;
            Ok(
                serde_json::from_str(&json).unwrap_or_else(|_| RadioStation {
                    stationuuid: String::new(),
                    name: "?".to_string(),
                    url: String::new(),
                    url_resolved: String::new(),
                    homepage: String::new(),
                    favicon: String::new(),
                    tags: String::new(),
                    country: String::new(),
                    countrycode: String::new(),
                    language: String::new(),
                    codec: String::new(),
                    bitrate: 0,
                    votes: 0,
                    clickcount: 0,
                }),
            )
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(stations)
}

// ─── Custom stations ───

#[tauri::command]
pub async fn radio_add_custom<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    url: String,
    tags: Option<String>,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO radio_custom (id, name, url, tags) VALUES (?1, ?2, ?3, ?4)",
        rusqlite::params![id, name, url, tags.unwrap_or_default()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn radio_remove_custom<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    id: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute("DELETE FROM radio_custom WHERE id = ?1", [&id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn radio_list_custom<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<RadioStation>, String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut stmt = conn
        .prepare("SELECT id, name, url, tags FROM radio_custom ORDER BY added_at DESC")
        .map_err(|e| e.to_string())?;
    let stations: Vec<RadioStation> = stmt
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let name: String = row.get(1)?;
            let url: String = row.get(2)?;
            let tags: String = row.get(3)?;
            Ok(RadioStation {
                stationuuid: format!("custom:{}", id),
                name,
                url: url.clone(),
                url_resolved: url,
                homepage: String::new(),
                favicon: String::new(),
                tags,
                country: String::new(),
                countrycode: String::new(),
                language: String::new(),
                codec: String::new(),
                bitrate: 128,
                votes: 0,
                clickcount: 0,
            })
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(stations)
}

// ─── Stream proxy ───

#[tauri::command]
pub async fn radio_play<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    station_json: String,
) -> Result<String, String> {
    let station: RadioStation = serde_json::from_str(&station_json).map_err(|e| e.to_string())?;
    let state = app.state::<RadioStreamState>();

    let run = state.runs.fetch_add(1, Ordering::SeqCst) + 1;
    state.current.store(run, Ordering::SeqCst);
    state.head.send_replace(StreamHead::Waiting);

    // Clear cache
    {
        let mut cache = state.cache.lock().await;
        cache.clear();
    }

    // Update station
    {
        let mut s = state.station.lock().await;
        *s = Some(station.clone());
    }
    {
        let mut t = state.current_title.lock().await;
        *t = String::new();
    }

    // Start proxy if not running
    let port = {
        let existing = state.proxy_port.lock().await;
        *existing
    };

    let port = if let Some(p) = port {
        p
    } else {
        let p = start_proxy_server(app.clone()).await?;
        let mut port_lock = state.proxy_port.lock().await;
        *port_lock = Some(p);
        p
    };

    let on_air = OnAir {
        run,
        current: state.current.clone(),
        head: state.head.clone(),
        audio: state.audio.clone(),
        cache: state.cache.clone(),
        current_title: state.current_title.clone(),
        station,
        app: app.clone(),
    };
    tokio::spawn(on_air.play());

    // Return proxy URL for Webamp
    Ok(format!("http://127.0.0.1:{}/stream", port))
}

#[tauri::command]
pub async fn radio_stop<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    let state = app.state::<RadioStreamState>();
    let run = state.current.swap(0, Ordering::SeqCst);
    let _ = state.audio.send((run, Arc::default()));
    {
        let mut s = state.station.lock().await;
        *s = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn radio_now_playing<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<RadioNowPlaying>, String> {
    let state = app.state::<RadioStreamState>();
    if state.current.load(Ordering::SeqCst) == 0 {
        return Ok(None);
    }
    let station = state.station.lock().await;
    let title = state.current_title.lock().await;
    Ok(station.as_ref().map(|s| RadioNowPlaying {
        title: title.clone(),
        station_name: s.name.clone(),
        station_uuid: s.stationuuid.clone(),
    }))
}

#[tauri::command]
pub async fn radio_list_cached<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<CachedSegment>, String> {
    let state = app.state::<RadioStreamState>();
    let cache = state.cache.lock().await;
    Ok(cache.list_segments())
}

#[tauri::command]
pub async fn radio_save_segment<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    index: usize,
    title: Option<String>,
) -> Result<String, String> {
    let state = app.state::<RadioStreamState>();
    let cache = state.cache.lock().await;

    let data = cache
        .extract_segment(index)
        .ok_or("Segment not found or expired")?;
    let seg = cache
        .list_segments()
        .into_iter()
        .find(|s| s.index == index)
        .ok_or("Segment not found")?;

    drop(cache);

    let station = state.station.lock().await;
    drop(station);

    let ext = state.cached_ext();

    let filename = sanitize_filename(&title.unwrap_or(seg.title));
    save_recording(&app, &filename, ext, &data)
}

#[tauri::command]
pub async fn radio_save_last_secs<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    secs: f64,
    title: Option<String>,
) -> Result<String, String> {
    let state = app.state::<RadioStreamState>();
    let cache = state.cache.lock().await;

    let station = state.station.lock().await;
    let bitrate = station.as_ref().map(|s| s.bitrate).unwrap_or(128);
    drop(station);

    let data = cache.extract_last_secs(secs, bitrate);
    drop(cache);

    if data.is_empty() {
        return Err("No cached audio".to_string());
    }

    let ext = state.cached_ext();

    let name =
        title.unwrap_or_else(|| format!("radio_{}", chrono::Utc::now().format("%Y%m%d_%H%M%S")));
    let filename = sanitize_filename(&name);
    save_recording(&app, &filename, ext, &data)
}

/// Writes a recording into Downloads, next to the user's other files, and
/// never over an earlier one.
fn save_recording<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    name: &str,
    ext: &str,
    data: &[u8],
) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = free_path(&dir, name, ext);
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// `name.ext`, or `name (2).ext` when that is taken.
fn free_path(dir: &std::path::Path, name: &str, ext: &str) -> std::path::PathBuf {
    let name = if name.is_empty() { "radio" } else { name };
    let mut path = dir.join(format!("{name}.{ext}"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{name} ({n}).{ext}"));
        n += 1;
    }
    path
}

fn sanitize_filename(name: &str) -> String {
    name.chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect::<String>()
        .trim()
        .to_string()
}

// ─── ICY stream reader ───

/// Reconnects in a row before a station counts as gone.
const MAX_RETRIES: u64 = 5;

/// The audio format, by the station's answer or else by the catalog.
fn audio_type(header: &str, codec: &str) -> &'static str {
    let named = |s: &str| {
        let s = s.to_lowercase();
        if s.contains("aac") || s.contains("mp4") {
            Some("audio/aac")
        } else if s.contains("ogg") || s.contains("opus") || s.contains("vorbis") {
            Some("audio/ogg")
        } else if s.contains("flac") {
            Some("audio/flac")
        } else if s.contains("mpeg") || s.contains("mp3") {
            Some("audio/mpeg")
        } else {
            None
        }
    };
    named(header)
        .or_else(|| named(codec))
        .unwrap_or("audio/mpeg")
}

fn file_ext(audio_type: &str) -> &'static str {
    match audio_type {
        "audio/aac" => "aac",
        "audio/ogg" => "ogg",
        "audio/flac" => "flac",
        _ => "mp3",
    }
}

/// The stream address inside a .m3u or .pls file. None for HLS, which is made
/// of pieces and not one stream.
fn address_in_playlist(text: &str) -> Option<String> {
    if text.contains("#EXT-X-") {
        return None;
    }
    text.lines()
        .filter_map(|l| l.find("http").map(|i| l[i..].trim().to_string()))
        .find(|l| l.starts_with("http://") || l.starts_with("https://"))
}

/// One play of a station: reads its stream until another run takes over.
struct OnAir<R: tauri::Runtime> {
    run: u64,
    current: Arc<AtomicU64>,
    head: Arc<watch::Sender<StreamHead>>,
    audio: broadcast::Sender<(u64, Arc<Vec<u8>>)>,
    cache: Arc<TokioMutex<StreamCache>>,
    current_title: Arc<TokioMutex<String>>,
    station: RadioStation,
    app: tauri::AppHandle<R>,
}

impl<R: tauri::Runtime> OnAir<R> {
    fn is_on(&self) -> bool {
        self.current.load(Ordering::SeqCst) == self.run
    }

    async fn play(self) {
        let mut failures = 0;
        while self.is_on() {
            let answer = self.connect().await;
            if !self.is_on() {
                return;
            }
            let error = match answer {
                Ok((kind, resp)) => {
                    // Only the first answer sets the format: the player that
                    // listens cannot change it on the way.
                    if *self.head.borrow() == StreamHead::Waiting {
                        self.head.send_replace(StreamHead::Ready(kind));
                    }
                    match self.pump(resp, &mut failures).await {
                        Ok(()) => "the stream ended".to_string(),
                        Err(e) => e,
                    }
                }
                Err(e) => e,
            };
            if !self.is_on() {
                return;
            }
            eprintln!("[GOAMP] Radio {}: {}", self.station.name, error);
            let never_played = *self.head.borrow() == StreamHead::Waiting;
            failures += 1;
            if never_played || failures > MAX_RETRIES {
                self.fail(error);
                return;
            }
            tokio::time::sleep(std::time::Duration::from_secs(failures)).await;
        }
    }

    fn fail(&self, error: String) {
        if self
            .current
            .compare_exchange(self.run, 0, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            self.head.send_replace(StreamHead::Failed(error));
            let _ = self.audio.send((self.run, Arc::default()));
        }
    }

    async fn connect(&self) -> Result<(&'static str, reqwest::Response), String> {
        let client = reqwest::Client::builder()
            .user_agent("GOAMP/1.0")
            // A station plays for hours: only connecting and silence have a limit.
            .connect_timeout(std::time::Duration::from_secs(10))
            .read_timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        let mut url = if self.station.url_resolved.is_empty() {
            self.station.url.clone()
        } else {
            self.station.url_resolved.clone()
        };
        // The address may be a playlist file that holds the stream's address.
        for _ in 0..3 {
            let resp = client
                .get(&url)
                .header("Icy-MetaData", "1")
                .send()
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|e| e.to_string())?;
            let kind = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_lowercase();
            if kind.contains("mpegurl") || kind.contains("scpls") {
                let text = resp.text().await.map_err(|e| e.to_string())?;
                url = address_in_playlist(&text).ok_or("unsupported radio stream: HLS")?;
                continue;
            }
            if kind.starts_with("text/") {
                return Err("unsupported radio stream: a web page".into());
            }
            return Ok((audio_type(&kind, &self.station.codec), resp));
        }
        Err("unsupported radio stream: a playlist inside a playlist".into())
    }

    /// Keeps audio and hands it to the player. Under one lock: a new listener
    /// takes the kept start and then the live stream, nothing lost or doubled.
    async fn emit_audio(&self, data: Vec<u8>) {
        let mut cache = self.cache.lock().await;
        if !data.is_empty() && self.is_on() {
            cache.push(&data);
            let _ = self.audio.send((self.run, Arc::new(data)));
        }
    }

    async fn set_title(&self, title: String) {
        let mut now = self.current_title.lock().await;
        if *now == title || !self.is_on() {
            return;
        }
        *now = title.clone();
        self.cache.lock().await.mark_track(title.clone());
        let _ = self.app.emit(
            "radio-track-change",
            RadioNowPlaying {
                title,
                station_name: self.station.name.clone(),
                station_uuid: self.station.stationuuid.clone(),
            },
        );
    }

    async fn pump(&self, resp: reqwest::Response, failures: &mut u64) -> Result<(), String> {
        use futures_util::StreamExt;
        let metaint: usize = resp
            .headers()
            .get("icy-metaint")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        let mut icy = IcyReader::new(metaint);
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            if !self.is_on() {
                break;
            }
            *failures = 0;
            for part in icy.read(&chunk) {
                match part {
                    IcyPart::Audio(data) => self.emit_audio(data).await,
                    IcyPart::Title(title) => self.set_title(title).await,
                }
            }
        }
        Ok(())
    }
}

#[derive(Debug, PartialEq)]
enum IcyPart {
    Audio(Vec<u8>),
    Title(String),
}

/// Takes the track names out of a stream: after every `metaint` bytes of audio
/// comes a length byte and that many 16-byte blocks of text.
struct IcyReader {
    metaint: usize,
    audio_left: usize,
    /// Text still to come, once its length is known.
    meta_left: Option<usize>,
    meta: Vec<u8>,
}

impl IcyReader {
    fn new(metaint: usize) -> Self {
        Self {
            metaint,
            audio_left: metaint,
            meta_left: None,
            meta: Vec::new(),
        }
    }

    fn read(&mut self, mut data: &[u8]) -> Vec<IcyPart> {
        if self.metaint == 0 {
            return vec![IcyPart::Audio(data.to_vec())];
        }
        let mut parts = Vec::new();
        while !data.is_empty() {
            if self.audio_left > 0 {
                let (audio, rest) = data.split_at(self.audio_left.min(data.len()));
                parts.push(IcyPart::Audio(audio.to_vec()));
                self.audio_left -= audio.len();
                data = rest;
                continue;
            }
            let left = match self.meta_left {
                Some(n) => n,
                None => {
                    let n = data[0] as usize * 16;
                    data = &data[1..];
                    n
                }
            };
            let (text, rest) = data.split_at(left.min(data.len()));
            self.meta.extend_from_slice(text);
            data = rest;
            if text.len() < left {
                self.meta_left = Some(left - text.len());
                continue;
            }
            if let Some(title) = parse_stream_title(&String::from_utf8_lossy(&self.meta)) {
                parts.push(IcyPart::Title(title));
            }
            self.meta.clear();
            self.meta_left = None;
            self.audio_left = self.metaint;
        }
        parts
    }
}

fn parse_stream_title(meta: &str) -> Option<String> {
    let start = meta.find("StreamTitle='")?;
    let rest = &meta[start + 13..];
    let end = rest.find("';")?;
    let title = rest[..end].trim().to_string();
    if title.is_empty() {
        None
    } else {
        Some(title)
    }
}

// ─── Local proxy HTTP server ───

/// Audio a new listener gets at once.
const START_SECS: f64 = 5.0;
/// How long a listener waits for the station to answer.
const HEAD_WAIT: std::time::Duration = std::time::Duration::from_secs(40);

async fn start_proxy_server<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<u16, String> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    tokio::spawn(async move {
        loop {
            if let Ok((socket, _)) = listener.accept().await {
                tokio::spawn(serve_listener(socket, app.clone()));
            }
        }
    });
    Ok(port)
}

/// Sends the station on air to one listener, until it stops or changes.
async fn serve_listener<R: tauri::Runtime>(
    mut socket: tokio::net::TcpStream,
    app: tauri::AppHandle<R>,
) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    // The request itself does not matter, it only has to be read.
    let mut request = [0u8; 4096];
    let _ = socket.read(&mut request).await;

    let state = app.state::<RadioStreamState>();
    let run = state.current.load(Ordering::SeqCst);
    let mut head = state.head.subscribe();
    let answer = tokio::time::timeout(HEAD_WAIT, head.wait_for(|h| *h != StreamHead::Waiting))
        .await
        .map(|r| r.map(|h| h.clone()));
    let kind = match answer {
        Ok(Ok(StreamHead::Ready(kind))) => kind,
        other => {
            let why = match other {
                Ok(Ok(StreamHead::Failed(e))) => e,
                _ => "timed out".to_string(),
            };
            let _ = socket
                .write_all(
                    format!(
                        "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\n\
                         Content-Length: {}\r\nConnection: close\r\n\
                         Access-Control-Allow-Origin: *\r\n\r\n{}",
                        why.len(),
                        why
                    )
                    .as_bytes(),
                )
                .await;
            return;
        }
    };
    let headers = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nCache-Control: no-cache\r\n\
         Connection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n"
    );
    if socket.write_all(headers.as_bytes()).await.is_err() {
        return;
    }
    let bitrate = state.station.lock().await.as_ref().map_or(0, |s| s.bitrate);
    let (mut audio, start) = {
        let cache = state.cache.lock().await;
        // What already came in, so sound starts without a wait.
        (
            state.audio.subscribe(),
            cache.extract_last_secs(START_SECS, bitrate),
        )
    };
    if state.current.load(Ordering::SeqCst) != run || socket.write_all(&start).await.is_err() {
        return;
    }
    loop {
        match audio.recv().await {
            Ok((r, data)) if r == run && !data.is_empty() => {
                if socket.write_all(&data).await.is_err() {
                    return;
                }
            }
            // Something still on its way from the station before.
            Ok((r, _)) if r < run => continue,
            Err(broadcast::error::RecvError::Lagged(_)) => continue,
            _ => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_stream_title() {
        assert_eq!(
            parse_stream_title("StreamTitle='Artist - Song';StreamUrl='';"),
            Some("Artist - Song".to_string())
        );
        assert_eq!(parse_stream_title("StreamTitle='';"), None);
        assert_eq!(parse_stream_title("no metadata here"), None);
        assert_eq!(
            parse_stream_title("StreamTitle='Hello World';"),
            Some("Hello World".to_string())
        );
    }

    #[test]
    fn icy_reader_splits_audio_and_titles_across_chunks() {
        let mut stream = b"abcd".to_vec();
        let text = b"StreamTitle='A - B';";
        stream.push(2);
        stream.extend_from_slice(text);
        stream.resize(4 + 1 + 32, 0);
        stream.extend_from_slice(b"efgh");
        stream.push(0);
        stream.extend_from_slice(b"ij");
        // However the network cuts it, the same comes out.
        for size in [1, 3, 7, 64] {
            let mut icy = IcyReader::new(4);
            let mut audio = Vec::new();
            let mut titles = Vec::new();
            for chunk in stream.chunks(size) {
                for part in icy.read(chunk) {
                    match part {
                        IcyPart::Audio(d) => audio.extend(d),
                        IcyPart::Title(t) => titles.push(t),
                    }
                }
            }
            assert_eq!(audio, b"abcdefghij", "chunks of {size}");
            assert_eq!(titles, ["A - B"], "chunks of {size}");
        }
    }

    #[test]
    fn audio_type_trusts_the_answer_then_the_catalog() {
        assert_eq!(audio_type("audio/aacp", "MP3"), "audio/aac");
        assert_eq!(audio_type("application/octet-stream", "AAC+"), "audio/aac");
        assert_eq!(audio_type("audio/mpeg", ""), "audio/mpeg");
        assert_eq!(audio_type("application/ogg", ""), "audio/ogg");
        assert_eq!(audio_type("", ""), "audio/mpeg");
    }

    #[test]
    fn finds_the_stream_in_playlist_files() {
        assert_eq!(
            address_in_playlist("[playlist]\nFile1=http://a.example/live\nTitle1=A").as_deref(),
            Some("http://a.example/live")
        );
        assert_eq!(
            address_in_playlist("#EXTM3U\nhttps://b.example/s.mp3\n").as_deref(),
            Some("https://b.example/s.mp3")
        );
        assert_eq!(
            address_in_playlist("#EXTM3U\n#EXT-X-VERSION:3\nhttp://c.example/1.ts"),
            None
        );
    }

    fn station(url: &str) -> String {
        serde_json::json!({
            "stationuuid": url, "name": "Test", "url": url, "url_resolved": "", "homepage": "",
            "favicon": "", "tags": "", "country": "", "countrycode": "", "language": "",
            "codec": "", "bitrate": 0, "votes": 0, "clickcount": 0
        })
        .to_string()
    }

    /// A station that sends `byte` forever, or hangs up after `pieces`.
    async fn fake_station(byte: u8, pieces: usize) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                tokio::spawn(async move {
                    let _ = s.read(&mut [0u8; 2048]).await;
                    let _ = s
                        .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: audio/aacp\r\nConnection: close\r\n\r\n")
                        .await;
                    for _ in 0..pieces {
                        if s.write_all(&[byte; 100]).await.is_err() {
                            return;
                        }
                        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                    }
                });
            }
        });
        format!("http://{addr}/")
    }

    fn radio_app() -> tauri::App<tauri::test::MockRuntime> {
        let app = tauri::test::mock_app();
        app.manage(RadioStreamState::new());
        app
    }

    #[test]
    fn switching_stations_never_mixes_them() {
        tauri::async_runtime::block_on(async {
            let app = radio_app();
            let one = fake_station(1, usize::MAX).await;
            let two = fake_station(2, usize::MAX).await;
            let url = radio_play(app.handle().clone(), station(&one))
                .await
                .unwrap();
            let mut old = reqwest::get(&url).await.unwrap();
            assert_eq!(old.headers()["content-type"], "audio/aac");
            assert!(old.chunk().await.unwrap().unwrap().iter().all(|b| *b == 1));

            let url = radio_play(app.handle().clone(), station(&two))
                .await
                .unwrap();
            let mut new = reqwest::get(&url).await.unwrap();
            let mut got = 0;
            while got < 2000 {
                let c = new.chunk().await.unwrap().unwrap();
                assert!(c.iter().all(|b| *b == 2));
                got += c.len();
            }
            // The listener of the first station is let go, and heard only it.
            while let Ok(Some(c)) = old.chunk().await {
                assert!(c.iter().all(|b| *b == 1));
            }
            radio_stop(app.handle().clone()).await.unwrap();
            while let Ok(Some(_)) = new.chunk().await {}
        });
    }

    #[test]
    fn reconnects_when_the_station_hangs_up() {
        tauri::async_runtime::block_on(async {
            let app = radio_app();
            let st = fake_station(1, 5).await;
            let url = radio_play(app.handle().clone(), station(&st))
                .await
                .unwrap();
            let mut r = reqwest::get(&url).await.unwrap();
            let mut got = 0;
            // More than one connection gives.
            while got < 900 {
                got += r.chunk().await.unwrap().unwrap().len();
            }
            radio_stop(app.handle().clone()).await.unwrap();
        });
    }

    #[test]
    fn a_dead_station_is_reported_at_once() {
        tauri::async_runtime::block_on(async {
            let app = radio_app();
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let dead = format!("http://{}/", l.local_addr().unwrap());
            drop(l);
            let url = radio_play(app.handle().clone(), station(&dead))
                .await
                .unwrap();
            let r = reqwest::get(&url).await.unwrap();
            assert_eq!(r.status(), 502);
            assert!(!r.text().await.unwrap().is_empty());
            assert!(radio_now_playing(app.handle().clone())
                .await
                .unwrap()
                .is_none());
        });
    }

    #[test]
    fn test_sanitize_filename() {
        assert_eq!(sanitize_filename("Artist - Song"), "Artist - Song");
        assert_eq!(sanitize_filename("A/B\\C:D*E"), "A_B_C_D_E");
        assert_eq!(sanitize_filename("  spaced  "), "spaced");
    }

    #[test]
    fn test_stream_cache() {
        let mut cache = StreamCache::new(1024);

        // Push some data
        cache.push(&[1, 2, 3, 4, 5]);
        assert_eq!(cache.buffer.len(), 5);

        // Mark a track
        cache.mark_track("Track 1".to_string());
        cache.push(&[6, 7, 8, 9, 10]);
        cache.mark_track("Track 2".to_string());
        cache.push(&[11, 12, 13]);

        let segments = cache.list_segments();
        assert_eq!(segments.len(), 2);
        assert_eq!(segments[0].title, "Track 1");
        assert_eq!(segments[1].title, "Track 2");

        // Extract segment
        let seg = cache.extract_segment(segments[0].index);
        assert!(seg.is_some());
        assert_eq!(seg.unwrap(), vec![6, 7, 8, 9, 10]);

        // Extract last N seconds (approximation)
        let last = cache.extract_last_secs(1.0, 8); // 8kbps = 1000 bytes/sec
        assert!(!last.is_empty());
    }

    #[test]
    fn a_segment_keeps_its_number_when_older_ones_leave() {
        let mut cache = StreamCache::new(10);
        cache.push(&[0]);
        cache.mark_track("Old".to_string());
        cache.push(&[1; 4]);
        cache.mark_track("New".to_string());
        cache.push(&[2; 4]);
        let new = cache.list_segments()[1].index;
        cache.push(&[2; 3]); // "Old" is gone
        assert_eq!(cache.list_segments().len(), 1);
        assert_eq!(cache.extract_segment(new), Some(vec![2; 7]));
    }

    #[test]
    fn a_second_recording_does_not_replace_the_first() {
        let dir = std::env::temp_dir().join(format!("goamp-rec-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for want in ["Song.mp3", "Song (2).mp3", "Song (3).mp3"] {
            let path = free_path(&dir, "Song", "mp3");
            assert_eq!(path, dir.join(want));
            std::fs::write(path, b"x").unwrap();
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn test_stream_cache_eviction() {
        let mut cache = StreamCache::new(10); // tiny cache

        cache.mark_track("First".to_string());
        cache.push(&[1, 2, 3, 4, 5]);
        cache.mark_track("Second".to_string());
        cache.push(&[6, 7, 8, 9, 10, 11, 12]); // will evict some

        // Buffer should not exceed max_size
        assert!(cache.buffer.len() <= 10);

        // Old segments with evicted data should be cleaned up
        let segments = cache.list_segments();
        // "First" segment might be evicted depending on exact offset tracking
        assert!(!segments.is_empty());
    }

    #[test]
    fn test_stream_cache_clear() {
        let mut cache = StreamCache::new(1024);
        cache.push(&[1, 2, 3]);
        cache.mark_track("Test".to_string());
        cache.clear();
        assert_eq!(cache.buffer.len(), 0);
        assert!(cache.segments.is_empty());
    }
}
