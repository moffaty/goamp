//! The `asset` scheme: files on disk for the player's own page.
//!
//! Tauri's built-in handler answers every webview, and GOAMP also opens pages
//! of other sites (VK) in a window of their own. This one answers only the
//! player, so a page from the internet cannot read files.

use std::borrow::Cow;
use std::path::{Component, Path};

use tauri::http::{Request, Response};
use tauri::{Manager, UriSchemeContext, UriSchemeResponder, Wry};

use crate::audio_protocol::{err, serve_file};

/// The one webview that shows GOAMP's own page.
pub(crate) fn is_player(label: &str) -> bool {
    label == "main"
}

pub fn handle(
    ctx: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let scope = ctx.app_handle().asset_protocol_scope();
    let label = ctx.webview_label().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        responder.respond(answer(&label, &request, |p| scope.is_allowed(p)));
    });
}

fn answer(
    label: &str,
    request: &Request<Vec<u8>>,
    allowed: impl Fn(&Path) -> bool,
) -> Response<Cow<'static, [u8]>> {
    if !is_player(label) {
        return err(403, "forbidden");
    }
    let raw = request.uri().path().get(1..).unwrap_or_default();
    let path = urlencoding::decode_binary(raw.as_bytes());
    let path = String::from_utf8_lossy(&path).into_owned();
    let file = Path::new(&path);
    if file.components().any(|c| c == Component::ParentDir) || !allowed(file) {
        return err(403, "forbidden");
    }
    let range = request.headers().get("range").and_then(|v| v.to_str().ok());
    serve_file(&path, range)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(label: &str, path: &str, range: Option<&str>) -> Response<Cow<'static, [u8]>> {
        let mut req =
            Request::builder().uri(format!("asset://localhost/{}", urlencoding::encode(path)));
        if let Some(r) = range {
            req = req.header("range", r);
        }
        answer(label, &req.body(Vec::new()).unwrap(), |_| true)
    }

    #[test]
    fn only_the_player_reads_files() {
        let dir = std::env::temp_dir().join(format!("goamp-asset-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Песня 100%.mp3");
        std::fs::write(&file, b"0123456789").unwrap();
        let path = file.to_string_lossy();

        let own = ask("main", &path, Some("bytes=2-4"));
        assert_eq!(own.status(), 206);
        assert_eq!(own.body().as_ref(), b"234");
        assert_eq!(own.headers()["content-range"], "bytes 2-4/10");
        assert_eq!(ask("main", &path, None).body().as_ref(), b"0123456789");

        let foreign = ask("vk-import", &path, None);
        assert_eq!(foreign.status(), 403);
        assert_ne!(foreign.body().as_ref(), b"0123456789");
        assert_eq!(ask("main", "/tmp/../etc/hostname", None).status(), 403);
        let _ = std::fs::remove_dir_all(dir);
    }
}
