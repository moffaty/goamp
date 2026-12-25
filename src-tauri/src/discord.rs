//! "Listening to …" in the user's Discord profile (Rich Presence), through
//! the local Discord client's IPC socket. Nothing goes over the network from
//! here; when Discord is not running the calls fail quietly and are tried
//! again with the next track.
//!
//! Discord shows the activity under an application: its id is set at build
//! time with `GOAMP_DISCORD_CLIENT_ID` (the "Application ID" from the
//! Discord developer portal). Without it the feature reports that it is not
//! set up.

use discord_rich_presence::activity::{
    Activity, ActivityType, Assets, StatusDisplayType, Timestamps,
};
use discord_rich_presence::{DiscordIpc, DiscordIpcClient};
use std::sync::Mutex;
use tauri::Manager;

/// The Discord application GOAMP shows up as.
const CLIENT_ID: Option<&str> = option_env!("GOAMP_DISCORD_CLIENT_ID");

#[derive(Default)]
pub struct DiscordState {
    client: Mutex<Option<DiscordIpcClient>>,
}

/// Discord limits each text field to 128 characters and wants at least 2.
fn field(s: &str) -> String {
    let t: String = s.trim().chars().take(128).collect();
    if t.chars().count() < 2 {
        format!("{t}  ").chars().take(2).collect()
    } else {
        t
    }
}

/// Shown for files and radio, which have no cover Discord could load:
/// without a picture it draws a question mark.
const ICON_URL: &str =
    "https://raw.githubusercontent.com/moffaty/goamp/master/src-tauri/icons/icon.png";

fn cover_or_icon(cover: Option<&str>) -> &str {
    cover
        .filter(|u| u.starts_with("https://"))
        .unwrap_or(ICON_URL)
}

fn client_id() -> Result<&'static str, String> {
    CLIENT_ID
        .filter(|id| !id.trim().is_empty())
        .ok_or_else(|| "Discord is not set up in this build".to_string())
}

fn with_client<F>(state: &DiscordState, f: F) -> Result<(), String>
where
    F: FnOnce(&mut DiscordIpcClient) -> Result<(), String>,
{
    let mut guard = state.client.lock().unwrap_or_else(|e| e.into_inner());
    if guard.is_none() {
        let mut c = DiscordIpcClient::new(client_id()?);
        c.connect()
            .map_err(|e| format!("Discord is not running: {e}"))?;
        *guard = Some(c);
    }
    let result = f(guard.as_mut().expect("connected above"));
    if result.is_err() {
        // The client may have closed: connect again next time.
        if let Some(mut c) = guard.take() {
            let _ = c.close();
        }
    }
    result
}

/// Shows the track. `started_ms`/`ends_ms` are Unix milliseconds, so Discord
/// draws the elapsed/remaining bar itself.
#[tauri::command]
pub async fn discord_set_activity<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    title: String,
    artist: String,
    cover_url: Option<String>,
    started_ms: Option<i64>,
    ends_ms: Option<i64>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<DiscordState>();
        with_client(&state, |c| {
            let title = field(&title);
            let artist = field(if artist.trim().is_empty() {
                "GOAMP"
            } else {
                &artist
            });
            let mut times = Timestamps::new();
            if let Some(s) = started_ms {
                times = times.start(s);
            }
            if let Some(e) = ends_ms {
                times = times.end(e);
            }
            // No text for the picture: Discord prints it as a third line.
            let assets = Assets::new().large_image(cover_or_icon(cover_url.as_deref()));
            let activity = Activity::new()
                .activity_type(ActivityType::Listening)
                .status_display_type(StatusDisplayType::Details)
                .details(title.as_str())
                .state(artist.as_str())
                .timestamps(times)
                .assets(assets);
            c.set_activity(activity).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Removes the activity (paused, stopped, or the feature turned off).
#[tauri::command]
pub async fn discord_clear<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<DiscordState>();
        let connected = state
            .client
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some();
        if !connected {
            return Ok(());
        }
        with_client(&state, |c| c.clear_activity().map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Whether this build knows its Discord application.
#[tauri::command]
pub fn discord_available() -> bool {
    client_id().is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_track_without_a_cover_shows_the_icon() {
        assert_eq!(cover_or_icon(Some("https://i/x.jpg")), "https://i/x.jpg");
        assert_eq!(cover_or_icon(Some("blob:x")), ICON_URL);
        assert_eq!(cover_or_icon(None), ICON_URL);
    }

    #[test]
    fn fits_discord_field_limits() {
        assert_eq!(field("  Кино  "), "Кино");
        assert_eq!(field("x"), "x ");
        assert_eq!(field(&"я".repeat(200)).chars().count(), 128);
    }
}
