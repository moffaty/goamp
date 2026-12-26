use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use tauri::Manager;

use crate::db::Db;
use crate::md5::md5_hex;

/// The Last.fm API base. `recommend.rs` and `track_features.rs` call this
/// same accessor rather than holding their own copy of the host.
pub(crate) fn lastfm_api_url() -> String {
    crate::net_base::resolve("GOAMP_LASTFM_API_URL", "https://ws.audioscrobbler.com/2.0/")
}
const LASTFM_API_KEY_SETTING: &str = "lastfm_api_key";
const LASTFM_SECRET_SETTING: &str = "lastfm_secret";
const LASTFM_SESSION_SETTING: &str = "lastfm_session_key";
const LASTFM_USER_SETTING: &str = "lastfm_user";
/// Last.fm answers auth.getSession with this code until the user has
/// allowed the app on the page `lastfm_begin_auth` opened.
const LASTFM_ERR_TOKEN_NOT_AUTHORIZED: u32 = 14;

fn lb_api_url() -> String {
    crate::net_base::resolve(
        "GOAMP_LISTENBRAINZ_API_URL",
        "https://api.listenbrainz.org/1",
    )
}
const LB_TOKEN_SETTING: &str = "listenbrainz_token";
const LB_USERNAME_SETTING: &str = "listenbrainz_username";

#[derive(Debug, Serialize, Deserialize)]
pub struct LastfmSession {
    pub name: String,
    pub key: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct AuthSessionResponse {
    session: LastfmSession,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ScrobbleStatus {
    pub lastfm: bool,
    pub listenbrainz: bool,
    pub queue_count: u32,
}

fn api_sig(params: &BTreeMap<&str, &str>, secret: &str) -> String {
    let mut sig_input = String::new();
    for (k, v) in params {
        sig_input.push_str(k);
        sig_input.push_str(v);
    }
    sig_input.push_str(secret);
    md5_hex(&sig_input)
}

// ─── Queue helpers ───

fn queue_add(db: &Db, artist: &str, track: &str, timestamp: u64, duration: u32, service: &str) {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let _ = conn.execute(
        "INSERT INTO scrobble_queue (artist, track, timestamp, duration, service) VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![artist, track, timestamp, duration, service],
    );
}

fn queue_count(db: &Db) -> u32 {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.query_row(
        "SELECT COUNT(*) FROM scrobble_queue WHERE status = 'pending'",
        [],
        |row| row.get(0),
    )
    .unwrap_or(0)
}

// ─── Last.fm commands ───

/// The app's own Last.fm key, baked in at build time. Release CI passes it
/// from repository secrets; a local build without it falls back to keys the
/// user saved. Last.fm desktop apps ship their secret this way by design.
fn builtin_credentials() -> Option<(String, String)> {
    let key = option_env!("GOAMP_LASTFM_API_KEY").unwrap_or("");
    let secret = option_env!("GOAMP_LASTFM_SECRET").unwrap_or("");
    (!key.is_empty() && !secret.is_empty()).then(|| (key.to_string(), secret.to_string()))
}

fn saved_credentials(db: &Db) -> Option<(String, String)> {
    let key = db.get_setting(LASTFM_API_KEY_SETTING).unwrap_or_default();
    let secret = db.get_setting(LASTFM_SECRET_SETTING).unwrap_or_default();
    (!key.is_empty() && !secret.is_empty()).then_some((key, secret))
}

/// Keys the user saved win over the built-in ones: a session key only works
/// with the API key that created it.
pub(crate) fn lastfm_credentials(db: &Db) -> Result<(String, String), String> {
    saved_credentials(db)
        .or_else(builtin_credentials)
        .ok_or_else(|| "Last.fm is not set up: add an API key in Settings".to_string())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LastfmSetup {
    /// This build carries the app's own key, so one button is enough.
    pub builtin_key: bool,
    /// The user saved their own key, which takes precedence.
    pub custom_key: bool,
    /// The signed-in Last.fm user, if any.
    pub user: Option<String>,
}

#[tauri::command]
pub fn lastfm_setup<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<LastfmSetup, String> {
    let db = app.state::<Db>();
    let connected = db.get_setting(LASTFM_SESSION_SETTING).is_some();
    Ok(LastfmSetup {
        builtin_key: builtin_credentials().is_some(),
        custom_key: saved_credentials(&db).is_some(),
        user: connected.then(|| db.get_setting(LASTFM_USER_SETTING).unwrap_or_default()),
    })
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LastfmAuthStart {
    pub token: String,
    pub url: String,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    token: String,
}

#[derive(Debug, Deserialize)]
struct LastfmError {
    error: u32,
    message: String,
}

/// Step one of the Last.fm desktop flow: get a request token and the page
/// where the user allows GOAMP. `lastfm_finish_auth` then trades the token
/// for a session once they have.
#[tauri::command]
pub async fn lastfm_begin_auth<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<LastfmAuthStart, String> {
    let (api_key, secret) = lastfm_credentials(&app.state::<Db>())?;
    let mut params = BTreeMap::new();
    params.insert("api_key", api_key.as_str());
    params.insert("method", "auth.getToken");
    let sig = api_sig(&params, &secret);

    let body = Client::new()
        .post(lastfm_api_url())
        .form(&[
            ("method", "auth.getToken"),
            ("api_key", api_key.as_str()),
            ("api_sig", sig.as_str()),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?
        .text()
        .await
        .map_err(|e| format!("read failed: {e}"))?;
    if let Ok(err) = serde_json::from_str::<LastfmError>(&body) {
        return Err(format!("Last.fm: {}", err.message));
    }
    let token = serde_json::from_str::<TokenResponse>(&body)
        .map_err(|e| format!("parse error: {e}"))?
        .token;
    let url = format!("https://www.last.fm/api/auth/?api_key={api_key}&token={token}");
    Ok(LastfmAuthStart { token, url })
}

/// Step two: `Ok(None)` while the user has not allowed GOAMP yet, so the
/// caller can poll; the session once they have.
#[tauri::command]
pub async fn lastfm_finish_auth<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    token: String,
) -> Result<Option<LastfmSession>, String> {
    let db = app.state::<Db>();
    let (api_key, secret) = lastfm_credentials(&db)?;

    let mut params = BTreeMap::new();
    params.insert("api_key", api_key.as_str());
    params.insert("method", "auth.getSession");
    params.insert("token", token.as_str());
    let sig = api_sig(&params, &secret);

    let body = Client::new()
        .post(lastfm_api_url())
        .form(&[
            ("method", "auth.getSession"),
            ("api_key", api_key.as_str()),
            ("token", token.as_str()),
            ("api_sig", sig.as_str()),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?
        .text()
        .await
        .map_err(|e| format!("read failed: {e}"))?;

    match parse_session_reply(&body)? {
        None => Ok(None),
        Some(session) => {
            db.set_setting(LASTFM_SESSION_SETTING, &session.key);
            db.set_setting(LASTFM_USER_SETTING, &session.name);
            eprintln!("[GOAMP] Last.fm authenticated as: {}", session.name);
            Ok(Some(session))
        }
    }
}

/// Reads an auth.getSession reply: `None` while the token still waits for the
/// user, an error for any other Last.fm failure.
fn parse_session_reply(body: &str) -> Result<Option<LastfmSession>, String> {
    if let Ok(err) = serde_json::from_str::<LastfmError>(body) {
        if err.error == LASTFM_ERR_TOKEN_NOT_AUTHORIZED {
            return Ok(None);
        }
        return Err(format!("Last.fm: {}", err.message));
    }
    serde_json::from_str::<AuthSessionResponse>(body)
        .map(|r| Some(r.session))
        .map_err(|e| format!("parse error: {e}"))
}

#[tauri::command]
pub fn lastfm_logout<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "DELETE FROM settings WHERE key IN (?1, ?2)",
        rusqlite::params![LASTFM_SESSION_SETTING, LASTFM_USER_SETTING],
    )
    .map_err(|e| format!("logout failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn lastfm_now_playing<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    artist: String,
    title: String,
    duration: Option<u32>,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let (api_key, secret) = lastfm_credentials(&db)?;
    let sk = db
        .get_setting(LASTFM_SESSION_SETTING)
        .ok_or("not authenticated")?;

    let dur_str = duration.map(|d| d.to_string()).unwrap_or_default();

    let mut params = BTreeMap::new();
    params.insert("api_key", api_key.as_str());
    params.insert("artist", artist.as_str());
    params.insert("method", "track.updateNowPlaying");
    params.insert("sk", sk.as_str());
    params.insert("track", title.as_str());
    if !dur_str.is_empty() {
        params.insert("duration", dur_str.as_str());
    }

    let sig = api_sig(&params, &secret);

    let mut form = vec![
        ("method", "track.updateNowPlaying"),
        ("api_key", &api_key),
        ("artist", &artist),
        ("track", &title),
        ("sk", &sk),
        ("api_sig", &sig),
        ("format", "json"),
    ];
    if !dur_str.is_empty() {
        form.push(("duration", &dur_str));
    }

    let client = Client::new();
    client
        .post(lastfm_api_url())
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("now_playing failed: {e}"))?;

    Ok(())
}

#[tauri::command]
pub async fn lastfm_scrobble<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    artist: String,
    title: String,
    timestamp: u64,
    duration: Option<u32>,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let (api_key, secret) = lastfm_credentials(&db)?;
    let sk = db
        .get_setting(LASTFM_SESSION_SETTING)
        .ok_or("not authenticated")?;

    let ts_str = timestamp.to_string();
    let dur_str = duration.map(|d| d.to_string());

    let mut params = BTreeMap::new();
    params.insert("api_key", api_key.as_str());
    params.insert("artist[0]", artist.as_str());
    if let Some(ref d) = dur_str {
        params.insert("duration[0]", d.as_str());
    }
    params.insert("method", "track.scrobble");
    params.insert("sk", sk.as_str());
    params.insert("timestamp[0]", ts_str.as_str());
    params.insert("track[0]", title.as_str());

    let sig = api_sig(&params, &secret);

    let client = Client::new();
    let mut form = vec![
        ("method", "track.scrobble".to_string()),
        ("api_key", api_key.clone()),
        ("artist[0]", artist.clone()),
        ("track[0]", title.clone()),
        ("timestamp[0]", ts_str.clone()),
        ("sk", sk.clone()),
        ("api_sig", sig.clone()),
        ("format", "json".to_string()),
    ];
    if let Some(ref d) = dur_str {
        form.push(("duration[0]", d.clone()));
    }
    let result = client.post(lastfm_api_url()).form(&form).send().await;

    match result {
        Ok(resp) if resp.status().is_success() => Ok(()),
        Ok(resp) => {
            let body = resp.text().await.unwrap_or_default();
            // Queue for retry
            queue_add(
                &db,
                &artist,
                &title,
                timestamp,
                duration.unwrap_or(0),
                "lastfm",
            );
            Err(format!("scrobble error (queued): {body}"))
        }
        Err(e) => {
            // Network error — queue for retry
            queue_add(
                &db,
                &artist,
                &title,
                timestamp,
                duration.unwrap_or(0),
                "lastfm",
            );
            Err(format!("scrobble failed (queued): {e}"))
        }
    }
}

#[tauri::command]
pub fn lastfm_save_settings<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    api_key: String,
    secret: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    db.set_setting(LASTFM_API_KEY_SETTING, api_key.trim());
    db.set_setting(LASTFM_SECRET_SETTING, secret.trim());
    // A session only works with the key that created it.
    lastfm_logout(app.clone())
}

#[tauri::command]
pub fn lastfm_get_status<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<String>, String> {
    let db = app.state::<Db>();
    Ok(db.get_setting(LASTFM_SESSION_SETTING))
}

// ─── ListenBrainz commands ───

#[tauri::command]
pub async fn listenbrainz_save_token<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    token: String,
) -> Result<String, String> {
    // Validate token
    let client = Client::new();
    let resp = client
        .get(format!("{}/validate-token", lb_api_url()))
        .header("Authorization", format!("Token {}", token))
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;

    let body = resp.text().await.map_err(|e| format!("read failed: {e}"))?;

    #[derive(Deserialize)]
    struct ValidateResponse {
        valid: bool,
        user_name: Option<String>,
    }

    let parsed: ValidateResponse =
        serde_json::from_str(&body).map_err(|e| format!("parse error: {e}"))?;

    if !parsed.valid {
        return Err("Invalid token".into());
    }

    let username = parsed.user_name.unwrap_or_default();
    let db = app.state::<Db>();
    db.set_setting(LB_TOKEN_SETTING, &token);
    db.set_setting(LB_USERNAME_SETTING, &username);

    eprintln!("[GOAMP] ListenBrainz authenticated as: {}", username);
    Ok(username)
}

#[tauri::command]
pub fn listenbrainz_get_status<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<String>, String> {
    let db = app.state::<Db>();
    Ok(db.get_setting(LB_USERNAME_SETTING))
}

#[tauri::command]
pub fn listenbrainz_logout<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    let db = app.state::<Db>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let _ = conn.execute("DELETE FROM settings WHERE key LIKE 'listenbrainz_%'", []);
    Ok(())
}

#[tauri::command]
pub async fn listenbrainz_now_playing<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    artist: String,
    title: String,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let token = db
        .get_setting(LB_TOKEN_SETTING)
        .ok_or("not authenticated")?;

    let payload = serde_json::json!({
        "listen_type": "playing_now",
        "payload": [{
            "track_metadata": {
                "artist_name": artist,
                "track_name": title
            }
        }]
    });

    let client = Client::new();
    client
        .post(format!("{}/submit-listens", lb_api_url()))
        .header("Authorization", format!("Token {}", token))
        .header("Content-Type", "application/json")
        .body(payload.to_string())
        .send()
        .await
        .map_err(|e| format!("now_playing failed: {e}"))?;

    Ok(())
}

#[tauri::command]
pub async fn listenbrainz_scrobble<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    artist: String,
    title: String,
    timestamp: u64,
    duration: Option<u32>,
) -> Result<(), String> {
    let db = app.state::<Db>();
    let token = db
        .get_setting(LB_TOKEN_SETTING)
        .ok_or("not authenticated")?;

    let payload = serde_json::json!({
        "listen_type": "single",
        "payload": [{
            "listened_at": timestamp,
            "track_metadata": {
                "artist_name": artist,
                "track_name": title
            }
        }]
    });

    let client = Client::new();
    let result = client
        .post(format!("{}/submit-listens", lb_api_url()))
        .header("Authorization", format!("Token {}", token))
        .header("Content-Type", "application/json")
        .body(payload.to_string())
        .send()
        .await;

    match result {
        Ok(resp) if resp.status().is_success() => Ok(()),
        Ok(resp) => {
            let body = resp.text().await.unwrap_or_default();
            queue_add(
                &db,
                &artist,
                &title,
                timestamp,
                duration.unwrap_or(0),
                "listenbrainz",
            );
            Err(format!("listen submit error (queued): {body}"))
        }
        Err(e) => {
            queue_add(
                &db,
                &artist,
                &title,
                timestamp,
                duration.unwrap_or(0),
                "listenbrainz",
            );
            Err(format!("listen submit failed (queued): {e}"))
        }
    }
}

// ─── Scrobble queue ───

#[tauri::command]
pub fn scrobble_get_status<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<ScrobbleStatus, String> {
    let db = app.state::<Db>();
    Ok(ScrobbleStatus {
        lastfm: db.get_setting(LASTFM_SESSION_SETTING).is_some(),
        listenbrainz: db.get_setting(LB_TOKEN_SETTING).is_some(),
        queue_count: queue_count(&db),
    })
}

#[tauri::command]
pub async fn scrobble_flush_queue<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<u32, String> {
    let db = app.state::<Db>();

    // Earlier versions gave up on listens after ten tries without a network.
    if db.get_setting(QUEUE_RESET_SETTING).is_none() {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let _ = conn.execute("UPDATE scrobble_queue SET attempts = 0", []);
        drop(conn);
        db.set_setting(QUEUE_RESET_SETTING, "1");
    }

    // Read pending items (max 50 per flush)
    let items: Vec<(i64, String, String, u64, String)> = {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let mut stmt = conn
            .prepare(
                "SELECT id, artist, track, timestamp, service FROM scrobble_queue WHERE status = 'pending' AND attempts < 10 ORDER BY id LIMIT 50",
            )
            .map_err(|e| format!("query failed: {e}"))?;
        let result = stmt
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            })
            .map_err(|e| format!("query failed: {e}"))?
            .filter_map(|r| r.ok())
            .collect();
        result
    };

    if items.is_empty() {
        return Ok(0);
    }

    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .unwrap_or_default();
    let mut flushed = 0u32;
    // Services that cannot take anything now: their listens wait.
    let mut waiting: Vec<&str> = Vec::new();

    for (id, artist, track, timestamp, service) in &items {
        if waiting.contains(&service.as_str()) {
            continue;
        }
        let sent = match service.as_str() {
            "lastfm" => flush_lastfm_item(&db, &client, artist, track, *timestamp).await,
            "listenbrainz" => flush_lb_item(&db, &client, artist, track, *timestamp).await,
            _ => Err(NotSent::Refused),
        };

        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        match sent {
            Ok(()) => {
                let _ = conn.execute("DELETE FROM scrobble_queue WHERE id = ?1", [id]);
                flushed += 1;
            }
            Err(NotSent::Refused) => {
                let _ = conn.execute(
                    "UPDATE scrobble_queue SET attempts = attempts + 1 WHERE id = ?1",
                    [id],
                );
            }
            Err(NotSent::Later) => waiting.push(service),
        }
    }

    if flushed > 0 {
        eprintln!(
            "[GOAMP] Flushed {}/{} queued scrobbles",
            flushed,
            items.len()
        );
    }

    Ok(flushed)
}

/// Set once the listens stuck in the queue got their tries back.
const QUEUE_RESET_SETTING: &str = "scrobble_queue_reset";

/// Why a queued listen was not taken.
#[derive(Debug, PartialEq)]
enum NotSent {
    /// The service does not want this one: it counts as a try.
    Refused,
    /// No network, no sign-in or too many requests: the queue waits.
    Later,
}

fn judge(status: u16, body: &str) -> Result<(), NotSent> {
    // Last.fm's error codes: 8 failed, 9 signed out, 10 and 26 key,
    // 11 and 16 offline, 29 too many requests.
    let code = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"].as_u64());
    match (status, code) {
        (_, Some(8 | 9 | 10 | 11 | 16 | 26 | 29)) => Err(NotSent::Later),
        (401 | 403 | 408 | 429, _) | (500.., _) => Err(NotSent::Later),
        (200..=299, None) => Ok(()),
        _ => Err(NotSent::Refused),
    }
}

async fn flush_lastfm_item(
    db: &Db,
    client: &Client,
    artist: &str,
    track: &str,
    timestamp: u64,
) -> Result<(), NotSent> {
    let (api_key, secret) = lastfm_credentials(db).map_err(|_| NotSent::Later)?;
    let sk = db
        .get_setting(LASTFM_SESSION_SETTING)
        .ok_or(NotSent::Later)?;

    let ts_str = timestamp.to_string();

    let mut params = BTreeMap::new();
    params.insert("api_key", api_key.as_str());
    params.insert("artist[0]", artist);
    params.insert("method", "track.scrobble");
    params.insert("sk", sk.as_str());
    params.insert("timestamp[0]", ts_str.as_str());
    params.insert("track[0]", track);

    let sig = api_sig(&params, &secret);

    let resp = client
        .post(lastfm_api_url())
        .form(&[
            ("method", "track.scrobble"),
            ("api_key", &api_key),
            ("artist[0]", artist),
            ("track[0]", track),
            ("timestamp[0]", &ts_str),
            ("sk", &sk),
            ("api_sig", &sig),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|_| NotSent::Later)?;

    let status = resp.status().as_u16();
    judge(status, &resp.text().await.unwrap_or_default())
}

async fn flush_lb_item(
    db: &Db,
    client: &Client,
    artist: &str,
    track: &str,
    timestamp: u64,
) -> Result<(), NotSent> {
    let token = db.get_setting(LB_TOKEN_SETTING).ok_or(NotSent::Later)?;

    let payload = serde_json::json!({
        "listen_type": "single",
        "payload": [{
            "listened_at": timestamp,
            "track_metadata": {
                "artist_name": artist,
                "track_name": track
            }
        }]
    });

    let resp = client
        .post(format!("{}/submit-listens", lb_api_url()))
        .header("Authorization", format!("Token {}", token))
        .header("Content-Type", "application/json")
        .body(payload.to_string())
        .send()
        .await
        .map_err(|_| NotSent::Later)?;

    let status = resp.status().as_u16();
    judge(status, &resp.text().await.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_refused_listen_counts_as_a_try() {
        assert_eq!(judge(200, "{}"), Ok(()));
        assert_eq!(judge(400, r#"{"error":6}"#), Err(NotSent::Refused));
        assert_eq!(
            judge(400, r#"{"code":400,"error":"bad"}"#),
            Err(NotSent::Refused)
        );
        assert_eq!(judge(403, r#"{"error":9}"#), Err(NotSent::Later));
        assert_eq!(judge(429, ""), Err(NotSent::Later));
        assert_eq!(judge(503, "<html>"), Err(NotSent::Later));
    }
    use crate::db::test_db;

    #[test]
    fn session_reply_waits_while_token_is_not_authorized() {
        let body =
            r#"{"error":14,"message":"Unauthorized Token - This token has not been authorized"}"#;
        assert!(super::parse_session_reply(body).unwrap().is_none());
    }

    #[test]
    fn session_reply_reports_other_errors() {
        let body = r#"{"error":15,"message":"Token has expired"}"#;
        let err = super::parse_session_reply(body).unwrap_err();
        assert!(err.contains("Token has expired"), "{err}");
    }

    #[test]
    fn session_reply_returns_the_session() {
        let body = r#"{"session":{"name":"rj","key":"abc","subscriber":0}}"#;
        let session = super::parse_session_reply(body).unwrap().unwrap();
        assert_eq!((session.name.as_str(), session.key.as_str()), ("rj", "abc"));
    }

    #[test]
    fn test_api_sig_deterministic() {
        let mut params = BTreeMap::new();
        params.insert("api_key", "testkey");
        params.insert("method", "track.scrobble");
        params.insert("track[0]", "My Song");

        let sig1 = api_sig(&params, "secret123");
        let sig2 = api_sig(&params, "secret123");
        assert_eq!(sig1, sig2);
        assert_eq!(sig1.len(), 32); // MD5 hex is 32 chars
    }

    #[test]
    fn test_api_sig_changes_with_params() {
        let mut params1 = BTreeMap::new();
        params1.insert("method", "a");
        let sig1 = api_sig(&params1, "sec");

        let mut params2 = BTreeMap::new();
        params2.insert("method", "b");
        let sig2 = api_sig(&params2, "sec");

        assert_ne!(sig1, sig2);
    }

    #[test]
    fn test_api_sig_changes_with_secret() {
        let mut params = BTreeMap::new();
        params.insert("method", "test");

        let sig1 = api_sig(&params, "secret1");
        let sig2 = api_sig(&params, "secret2");
        assert_ne!(sig1, sig2);
    }

    #[test]
    fn test_api_sig_sorted_params() {
        let mut params1 = BTreeMap::new();
        params1.insert("b", "2");
        params1.insert("a", "1");

        let mut params2 = BTreeMap::new();
        params2.insert("a", "1");
        params2.insert("b", "2");

        assert_eq!(api_sig(&params1, "sec"), api_sig(&params2, "sec"));
    }

    #[test]
    fn test_get_set_setting() {
        let db = test_db();

        assert!(db.get_setting("nonexistent").is_none());

        db.set_setting("test_key", "test_value");
        assert_eq!(db.get_setting("test_key"), Some("test_value".to_string()));

        db.set_setting("test_key", "new_value");
        assert_eq!(db.get_setting("test_key"), Some("new_value".to_string()));
    }

    #[test]
    fn test_queue_add_and_count() {
        let db = test_db();

        assert_eq!(queue_count(&db), 0);

        queue_add(&db, "Artist", "Track", 1000, 300, "lastfm");
        assert_eq!(queue_count(&db), 1);

        queue_add(&db, "Artist2", "Track2", 2000, 200, "listenbrainz");
        assert_eq!(queue_count(&db), 2);
    }

    #[test]
    fn test_queue_count_excludes_non_pending() {
        let db = test_db();

        queue_add(&db, "Artist", "Track", 1000, 300, "lastfm");
        assert_eq!(queue_count(&db), 1);

        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        conn.execute(
            "UPDATE scrobble_queue SET status = 'completed' WHERE artist = 'Artist'",
            [],
        )
        .unwrap();
        drop(conn);

        assert_eq!(queue_count(&db), 0);
    }

    #[test]
    fn test_scrobble_status_settings() {
        let db = test_db();

        assert!(db.get_setting(LASTFM_SESSION_SETTING).is_none());
        assert!(db.get_setting(LB_TOKEN_SETTING).is_none());

        db.set_setting(LASTFM_SESSION_SETTING, "session_key");
        assert!(db.get_setting(LASTFM_SESSION_SETTING).is_some());

        db.set_setting(LB_TOKEN_SETTING, "lb_token");
        assert!(db.get_setting(LB_TOKEN_SETTING).is_some());
    }
}
