//! Reading a VK playlist. VK draws its public playlists only in a browser and
//! sometimes asks whether a person is there, so the page opens in a window of
//! its own: the user sees it, answers what VK asks or signs in, and the window
//! closes once the list is read. Only names and lengths are taken, never audio.

use crate::playlist_import::{ImportedPlaylist, ImportedTrack};
use serde::Deserialize;

pub const LABEL: &str = "vk-import";
/// Where the page's script "goes" to hand the list over. The window never
/// loads it, and what follows `#` would not leave the computer anyway.
const HANDOVER_HOST: &str = "goamp.invalid";
const SCRIPT: &str = include_str!("vk_window.js");

#[derive(Debug, Deserialize)]
struct Page {
    #[serde(default)]
    error: String,
    #[serde(default)]
    name: String,
    /// How many tracks VK says there are, 0 when it does not.
    #[serde(default)]
    total: usize,
    #[serde(default)]
    tracks: Vec<(String, String, String)>,
}

/// `3:05` or `1:02:03` in seconds, 0 when VK shows no length.
fn seconds(text: &str) -> f64 {
    let mut sum = 0.0;
    for part in text.split(':') {
        match part.trim().parse::<u32>() {
            Ok(n) => sum = sum * 60.0 + f64::from(n),
            Err(_) => return 0.0,
        }
    }
    sum
}

/// The list in an address the script goes to, when it is ours.
fn handed_over(url: &tauri::Url, token: &str) -> Option<Result<ImportedPlaylist, String>> {
    if url.host_str() != Some(HANDOVER_HOST) || url.path().trim_start_matches('/') != token {
        return None;
    }
    let query = tauri::Url::parse(&format!("x:?{}", url.fragment().unwrap_or(""))).ok()?;
    let data = query.query_pairs().find(|(k, _)| k == "d")?.1.into_owned();
    Some(read_page(&data))
}

fn read_page(data: &str) -> Result<ImportedPlaylist, String> {
    let page: Page = serde_json::from_str(data).map_err(|e| e.to_string())?;
    if !page.error.is_empty() {
        return Err("The playlist was not found. Is it public?".into());
    }
    let tracks: Vec<ImportedTrack> = page
        .tracks
        .into_iter()
        .filter(|(_, title, _)| !title.trim().is_empty())
        .map(|(artist, title, length)| ImportedTrack {
            artist: artist.trim().into(),
            title: title.trim().into(),
            duration: seconds(&length),
        })
        .collect();
    Ok(ImportedPlaylist {
        name: if page.name.trim().is_empty() {
            "VK".into()
        } else {
            page.name.trim().into()
        },
        service: "vk",
        partial: page.total > tracks.len(),
        tracks,
    })
}

#[cfg(desktop)]
pub async fn read<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: &str,
) -> Result<ImportedPlaylist, String> {
    use std::sync::Mutex;
    use tauri::Manager;

    if let Some(open) = app.get_webview_window(LABEL) {
        let _ = open.set_focus();
        return Err("The VK window is already open".into());
    }
    let url = format!("https://vk.ru/music/playlist/{path}")
        .parse()
        .map_err(|_| "Paste a link to a playlist")?;
    let token = uuid::Uuid::new_v4().simple().to_string();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = std::sync::Arc::new(Mutex::new(Some(tx)));
    let send = move |r: Result<ImportedPlaylist, String>| {
        if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(r);
        }
    };

    let on_list = send.clone();
    let expected = token.clone();
    let builder = tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::External(url))
        .title("VK → GOAMP")
        .inner_size(900.0, 700.0)
        .center()
        .initialization_script(SCRIPT.replace("__TOKEN__", &token))
        .on_navigation(move |url| {
            if let Some(list) = handed_over(url, &expected) {
                on_list(list);
            }
            url.host_str() != Some(HANDOVER_HOST)
        });
    // Windows share one browser, and it refuses a window with other arguments
    // than the main one has in tauri.conf.json.
    #[cfg(windows)]
    let builder = builder.additional_browser_args("--force-device-scale-factor=1");
    let window = builder.build().map_err(|e| e.to_string())?;
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            send(Err("The VK window was closed".into()));
        }
    });

    let list = rx
        .await
        .unwrap_or_else(|_| Err("The VK window was closed".into()));
    let _ = window.destroy();
    list
}

#[cfg(mobile)]
pub async fn read<R: tauri::Runtime>(
    _app: &tauri::AppHandle<R>,
    _path: &str,
) -> Result<ImportedPlaylist, String> {
    Err("VK playlists open only on a computer".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_lengths() {
        assert_eq!(seconds("2:50"), 170.0);
        assert_eq!(seconds("1:02:03"), 3723.0);
        assert_eq!(seconds(""), 0.0);
    }

    #[test]
    fn takes_the_list_only_with_its_token() {
        let data = "%7B%22name%22%3A%22Mix%22%2C%22total%22%3A3%2C%22tracks%22%3A%5B%5B%22%D0%A9%D0%95%D0%9D%D0%9A%D0%98%22%2C%22A%2BB%20%26%20C%22%2C%223%3A45%22%5D%2C%5B%22x%22%2C%22%20%22%2C%22%22%5D%5D%7D";
        let url = |token: &str| {
            tauri::Url::parse(&format!("https://goamp.invalid/{token}#d={data}")).unwrap()
        };
        let list = handed_over(&url("abc"), "abc").unwrap().unwrap();
        assert_eq!(list.name, "Mix");
        assert!(list.partial);
        assert_eq!(
            list.tracks,
            vec![ImportedTrack {
                artist: "ЩЕНКИ".into(),
                title: "A+B & C".into(),
                duration: 225.0
            }]
        );
        assert!(handed_over(&url("other"), "abc").is_none());
        let vk = tauri::Url::parse("https://vk.ru/abc#d=1").unwrap();
        assert!(handed_over(&vk, "abc").is_none());
    }

    #[test]
    fn a_closed_playlist_is_an_error() {
        assert!(read_page(r#"{"error":"closed"}"#)
            .unwrap_err()
            .contains("not found"));
    }
}
