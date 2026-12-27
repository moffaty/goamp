//! GOAMP's Android plugin (Kotlin side: `gen/android/.../GoampPlugin.kt`).
//!
//! - yt-dlp runs in the embedded Python (Chaquopy) instead of as a process;
//!   [`ytdlp`] returns what the desktop executable would: exit code, stdout,
//!   stderr.
//! - The media session (notification, lock screen, headset) gets the player
//!   state from [`media_state`]; its buttons come back as the same
//!   `media-action` events the desktop media keys send.
//! - [`export_to_music`] copies a download into the shared Music folder.

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Emitter, Manager, Runtime};

struct Goamp<R: Runtime>(PluginHandle<R>);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("goamp")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.goamp.app", "GoampPlugin")?;
            app.manage(Goamp(handle));
            Ok(())
        })
        .build()
}

fn plugin<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, Goamp<R>>, String> {
    app.try_state::<Goamp<R>>()
        .ok_or_else(|| "the GOAMP Android plugin is not loaded".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct YtDlpRequest<'a> {
    args: &'a [&'a str],
    zipapp: Option<String>,
}

#[derive(Deserialize)]
struct YtDlpResponse {
    code: i32,
    stdout: String,
    stderr: String,
}

/// Runs yt-dlp with `args` in the embedded Python. `zipapp` is an updated
/// yt-dlp in app storage (see `ytdlp_update`), `None` for the bundled one.
pub async fn ytdlp<R: Runtime>(
    app: &AppHandle<R>,
    args: &[&str],
    zipapp: Option<String>,
) -> Result<std::process::Output, String> {
    let res: YtDlpResponse = plugin(app)?
        .0
        .run_mobile_plugin_async("ytdlp", YtDlpRequest { args, zipapp })
        .await
        .map_err(|e| format!("Failed to run yt-dlp: {e}"))?;
    Ok(output(res.code, res.stdout, res.stderr))
}

/// A `std::process::Output` as if yt-dlp had run as a process, so the code
/// that reads it stays the same on both platforms.
fn output(code: i32, stdout: String, stderr: String) -> std::process::Output {
    use std::os::unix::process::ExitStatusExt;
    std::process::Output {
        // A wait status: the exit code sits in the second byte.
        status: std::process::ExitStatus::from_raw((code & 0xff) << 8),
        stdout: stdout.into_bytes(),
        stderr: stderr.into_bytes(),
    }
}

/// The yt-dlp version bundled in the APK (pinned in `app/build.gradle.kts`).
pub async fn ytdlp_bundled_version<R: Runtime>(app: &AppHandle<R>) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Res {
        version: String,
    }
    let res: Res = plugin(app)?
        .0
        .run_mobile_plugin_async("ytdlpBundled", ())
        .await
        .map_err(|e| format!("yt-dlp version: {e}"))?;
    Ok(res.version)
}

#[derive(Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub title: String,
    pub artist: String,
    pub artwork: Option<String>,
    pub playing: bool,
    pub position_ms: Option<u64>,
    pub duration_ms: Option<u64>,
}

/// Hands the media session's buttons to the page as `media-action` events,
/// once: the first time the page reports a track.
fn watch_media_actions<R: Runtime>(app: &AppHandle<R>) {
    static WATCHING: OnceLock<()> = OnceLock::new();
    if WATCHING.get().is_some() {
        return;
    }
    let Ok(p) = plugin(app) else { return };
    let emitter = app.clone();
    let channel = tauri::ipc::Channel::<serde_json::Value>::new(move |body| {
        if let tauri::ipc::InvokeResponseBody::Json(json) = body {
            if let Some(action) = serde_json::from_str::<serde_json::Value>(&json)
                .ok()
                .and_then(|v| v.get("action")?.as_str().map(str::to_string))
            {
                let _ = emitter.emit("media-action", action);
            }
        }
        Ok(())
    });
    #[derive(Serialize)]
    struct Req {
        channel: tauri::ipc::Channel<serde_json::Value>,
    }
    match p.0.run_mobile_plugin::<()>("mediaWatch", Req { channel }) {
        Ok(()) => {
            let _ = WATCHING.set(());
        }
        Err(e) => eprintln!("[GOAMP] media actions: {e}"),
    }
}

/// The player's current state, for the notification and lock screen.
pub fn media_state<R: Runtime>(app: &AppHandle<R>, state: &MediaState) {
    watch_media_actions(app);
    let Ok(p) = plugin(app) else { return };
    if let Err(e) = p.0.run_mobile_plugin::<()>("mediaState", state) {
        eprintln!("[GOAMP] media state: {e}");
    }
}

/// The last state sent, so a metadata update keeps the play state and back.
static MEDIA: std::sync::Mutex<Option<MediaState>> = std::sync::Mutex::new(None);

fn with_media<R: Runtime>(app: &AppHandle<R>, change: impl FnOnce(&mut MediaState)) {
    let state = {
        let mut guard = MEDIA.lock().unwrap_or_else(|e| e.into_inner());
        let state = guard.get_or_insert_with(MediaState::default);
        change(state);
        state.clone()
    };
    media_state(app, &state);
}

fn ms(secs: Option<f64>) -> Option<u64> {
    secs.filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| (v * 1000.0) as u64)
}

/// Same command the desktop media keys use, for the notification.
#[tauri::command]
pub fn update_media_metadata<R: Runtime>(
    app: AppHandle<R>,
    title: String,
    artist: String,
    cover_url: Option<String>,
    duration_secs: Option<f64>,
) {
    with_media(&app, |s| {
        if (&s.title, &s.artist) != (&title, &artist) {
            s.position_ms = Some(0);
        }
        s.title = title;
        s.artist = artist;
        s.artwork = cover_url.filter(|a| !a.is_empty());
        s.duration_ms = ms(duration_secs);
    });
}

/// Same command the desktop media keys use, for the notification.
#[tauri::command]
pub fn update_media_playback<R: Runtime>(
    app: AppHandle<R>,
    playing: bool,
    position_secs: Option<f64>,
) {
    with_media(&app, |s| {
        s.playing = playing;
        if position_secs.is_some() {
            s.position_ms = ms(position_secs);
        }
    });
}

/// Colors (`#rrggbb`) behind the clock and behind the navigation bar. With a
/// `strip` (a PNG of the header's corner and tile) the skin is drawn behind
/// the clock, `scale` pixels per skin pixel, and `top` is the plate under it.
#[tauri::command]
pub async fn set_bar_colors<R: Runtime>(
    app: AppHandle<R>,
    top: String,
    bottom: String,
    strip: Option<String>,
    scale: Option<u32>,
    edge: Option<String>,
) -> Result<(), String> {
    #[derive(Serialize)]
    struct Req {
        top: String,
        bottom: String,
        strip: Option<String>,
        scale: Option<u32>,
        edge: Option<String>,
    }
    plugin(&app)?
        .0
        .run_mobile_plugin_async(
            "barColors",
            Req {
                top,
                bottom,
                strip,
                scale,
                edge,
            },
        )
        .await
        .map_err(|e| e.to_string())
}

/// "Export to Music": copies a downloaded track into the shared Music/GOAMP
/// folder, where other apps see it. Downloads stay in app storage otherwise.
#[tauri::command]
pub async fn export_to_music<R: Runtime>(
    app: AppHandle<R>,
    path: String,
) -> Result<String, String> {
    // Only GOAMP's own downloads: the page cannot copy arbitrary app files out.
    let dir = crate::commands::youtube::downloads_dir(&app);
    let file = std::path::Path::new(&path)
        .canonicalize()
        .map_err(|e| format!("{path}: {e}"))?;
    let dir = dir.canonicalize().map_err(|e| format!("downloads: {e}"))?;
    if !file.starts_with(&dir) {
        return Err("only tracks downloaded by GOAMP can be exported".to_string());
    }
    export(&app, &file.to_string_lossy()).await
}

/// Copies a downloaded file into the shared Music/GOAMP folder and returns
/// where it went.
async fn export<R: Runtime>(app: &AppHandle<R>, path: &str) -> Result<String, String> {
    #[derive(Serialize)]
    struct Req<'a> {
        path: &'a str,
    }
    #[derive(Deserialize)]
    struct Res {
        location: String,
    }
    let res: Res = plugin(app)?
        .0
        .run_mobile_plugin_async("exportToMusic", Req { path })
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.location)
}

/// Computers with GOAMP's phone remote on, found in this network.
pub async fn find_computers<R: Runtime>(app: &AppHandle<R>) -> Result<serde_json::Value, String> {
    let res: serde_json::Value = plugin(app)?
        .0
        .run_mobile_plugin_async("findComputers", ())
        .await
        .map_err(|e| format!("Search in the network failed: {e}"))?;
    Ok(res.get("found").cloned().unwrap_or_default())
}

/// The phone's model, which the computer shows.
pub async fn device_name<R: Runtime>(app: &AppHandle<R>) -> String {
    let Ok(p) = plugin(app) else {
        return "Android".into();
    };
    p.0.run_mobile_plugin_async::<serde_json::Value>("deviceName", ())
        .await
        .ok()
        .and_then(|v| v.get("name")?.as_str().map(str::to_string))
        .unwrap_or_else(|| "Android".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_survive_the_round_trip() {
        assert_eq!(
            output(0, String::new(), String::new()).status.code(),
            Some(0)
        );
        assert!(output(0, String::new(), String::new()).status.success());
        assert_eq!(
            output(1, String::new(), String::new()).status.code(),
            Some(1)
        );
        assert_eq!(output(2, "a".into(), "b".into()).stdout, b"a");
    }
}
