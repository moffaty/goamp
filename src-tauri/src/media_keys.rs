use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, PlatformConfig};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub struct MediaControlsState {
    controls: Mutex<Option<MediaControls>>,
}

impl MediaControlsState {
    pub fn new() -> Self {
        Self {
            controls: Mutex::new(None),
        }
    }
}

pub fn setup(app: &AppHandle) {
    #[cfg(not(target_os = "windows"))]
    let hwnd = None;

    #[cfg(target_os = "windows")]
    let hwnd = {
        let window = app.get_webview_window("main").unwrap();
        window.hwnd().ok().map(|h| h.0 as *mut std::ffi::c_void)
    };

    let config = PlatformConfig {
        dbus_name: "goamp",
        display_name: "GOAMP",
        hwnd,
    };

    let controls = MediaControls::new(config);
    let mut controls = match controls {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[GOAMP] Failed to create media controls: {e:?}");
            return;
        }
    };

    let app_handle = app.clone();
    let attach_result = controls.attach(move |event: MediaControlEvent| {
        let action = match event {
            MediaControlEvent::Play => "play",
            MediaControlEvent::Pause => "pause",
            MediaControlEvent::Toggle => "play_pause",
            MediaControlEvent::Next => "next",
            MediaControlEvent::Previous => "prev",
            MediaControlEvent::Stop => "stop",
            // The system's seek bar: the page moves the player there.
            MediaControlEvent::SetPosition(souvlaki::MediaPosition(at)) => {
                let _ = app_handle.emit("media-seek", at.as_secs_f64());
                return;
            }
            _ => return,
        };
        let _ = app_handle.emit("media-action", action);
    });

    if let Err(e) = attach_result {
        eprintln!("[GOAMP] Failed to attach media controls: {e:?}");
        return;
    }

    let _ = controls.set_playback(MediaPlayback::Stopped);

    let state = app.state::<MediaControlsState>();
    *state.controls.lock().unwrap_or_else(|e| e.into_inner()) = Some(controls);
}

/// What the system shows for the playing track: in the Windows volume
/// overlay and on the lock screen (SMTC), in the Linux media applet (MPRIS)
/// and in the macOS Now Playing widget. `cover_url` is an `https://` or
/// `file://` address.
#[tauri::command]
pub fn update_media_metadata<R: tauri::Runtime>(
    app: AppHandle<R>,
    title: String,
    artist: String,
    album: Option<String>,
    cover_url: Option<String>,
    duration_secs: Option<f64>,
) {
    let state = app.state::<MediaControlsState>();
    let mut guard = state.controls.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(controls) = guard.as_mut() {
        let _ = controls.set_metadata(MediaMetadata {
            title: Some(&title),
            artist: Some(&artist),
            album: album.as_deref().filter(|a| !a.is_empty()),
            cover_url: cover_url.as_deref().filter(|u| valid_cover(u)),
            duration: duration_secs.and_then(seconds),
        });
    }
}

/// Playing or paused, and where in the track: the system's seek bar follows it.
#[tauri::command]
pub fn update_media_playback<R: tauri::Runtime>(
    app: AppHandle<R>,
    playing: bool,
    position_secs: Option<f64>,
) {
    let state = app.state::<MediaControlsState>();
    let mut guard = state.controls.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(controls) = guard.as_mut() {
        let progress = position_secs.and_then(seconds).map(souvlaki::MediaPosition);
        let playback = if playing {
            MediaPlayback::Playing { progress }
        } else {
            MediaPlayback::Paused { progress }
        };
        let _ = controls.set_playback(playback);
    }
}

/// A length or a position the system can take: finite and not negative.
fn seconds(s: f64) -> Option<Duration> {
    (s.is_finite() && s >= 0.0).then(|| Duration::from_secs_f64(s))
}

/// Only addresses the system can load itself; a page's `blob:` or `data:` URL is not one.
fn valid_cover(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://") || url.starts_with("file://")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_only_real_lengths() {
        assert_eq!(seconds(90.5), Some(Duration::from_millis(90_500)));
        assert_eq!(seconds(-1.0), None);
        assert_eq!(seconds(f64::NAN), None);
        assert_eq!(seconds(f64::INFINITY), None);
    }

    #[test]
    fn takes_only_covers_the_system_can_load() {
        assert!(valid_cover("https://i.ytimg.com/vi/x/hqdefault.jpg"));
        assert!(valid_cover("file:///home/a/cover.jpg"));
        assert!(!valid_cover("blob:http://localhost/123"));
        assert!(!valid_cover("data:image/png;base64,AAAA"));
    }
}
