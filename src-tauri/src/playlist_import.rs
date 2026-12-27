//! Reading the track list of a Spotify, Yandex Music or VK playlist from its
//! link, so the page can find each track on YouTube.
//!
//! Neither needs an account: Spotify's embed page carries the list in its
//! page data, and Yandex Music answers public playlists anonymously. Only
//! names and lengths are taken, never audio. VK needs a window: vk_window.rs.

use serde::Serialize;
use std::time::Duration;

#[derive(Debug, Serialize, PartialEq)]
pub struct ImportedTrack {
    pub artist: String,
    pub title: String,
    /// Seconds, 0 when unknown.
    pub duration: f64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct ImportedPlaylist {
    pub name: String,
    pub service: &'static str,
    pub tracks: Vec<ImportedTrack>,
    /// The service showed only the beginning, or may have.
    pub partial: bool,
}

/// Spotify's embed page lists this many tracks and does not say how many more
/// there are.
const SPOTIFY_SHOWS: usize = 100;

#[derive(Debug, PartialEq)]
pub enum Link {
    Spotify {
        kind: &'static str,
        id: String,
    },
    YandexUser {
        owner: String,
        kind: String,
    },
    YandexUuid(String),
    YandexAlbum(String),
    /// `<owner>_<playlist>`, with `_<key>` when the link carries one.
    Vk(String),
}

fn id_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

/// What a link points to. Accepts open.spotify.com/{playlist,album}/<id>
/// (with or without a locale part) and music.yandex.{ru,com,by,kz}
/// /users/<owner>/playlists/<kind>, /playlists/<uuid> or /album/<id>.
pub fn parse_link(url: &str) -> Option<Link> {
    let u = reqwest::Url::parse(url.trim()).ok()?;
    let host = u.host_str()?.trim_start_matches("www.");
    let parts: Vec<&str> = u.path_segments()?.filter(|p| !p.is_empty()).collect();
    if host == "open.spotify.com" {
        let parts: Vec<&str> = parts
            .into_iter()
            .filter(|p| !p.starts_with("intl-"))
            .collect();
        let kind = match *parts.first()? {
            "playlist" => "playlist",
            "album" => "album",
            _ => return None,
        };
        let id = parts.get(1)?;
        return id_ok(id).then(|| Link::Spotify {
            kind,
            id: id.to_string(),
        });
    }
    if host.starts_with("music.yandex.") {
        return match parts.as_slice() {
            ["users", owner, "playlists", kind, ..]
                if id_ok(owner) && kind.chars().all(|c| c.is_ascii_digit()) =>
            {
                Some(Link::YandexUser {
                    owner: owner.to_string(),
                    kind: kind.to_string(),
                })
            }
            ["playlists", uuid, ..] if id_ok(uuid) => Some(Link::YandexUuid(uuid.to_string())),
            ["album", id] if id.chars().all(|c| c.is_ascii_digit()) => {
                Some(Link::YandexAlbum(id.to_string()))
            }
            _ => None,
        };
    }
    if matches!(host.trim_start_matches("m."), "vk.ru" | "vk.com") {
        return parse_vk(&u).map(Link::Vk);
    }
    None
}

/// VK writes the same playlist as /music/playlist/<owner>_<id>_<key>, or as
/// audio_playlist<owner>_<id> followed by the key after `_`, `/` or `%2F`,
/// on top of any other page.
fn parse_vk(u: &reqwest::Url) -> Option<String> {
    let path = u.path();
    let at = |s: &str, mark: &str| s.split_once(mark).map(|(_, rest)| rest.to_string());
    let rest = at(path, "/music/playlist/")
        .or_else(|| at(path, "/music/album/"))
        .or_else(|| at(path, "audio_playlist"))
        .or_else(|| u.query_pairs().find_map(|(_, v)| at(&v, "audio_playlist")))?;
    let mut parts = rest.split(['_', '/']);
    let owner = parts.next()?;
    let digits = |s: &str| !s.is_empty() && s.len() < 20 && s.chars().all(|c| c.is_ascii_digit());
    let id = parts.next()?;
    if !digits(owner.trim_start_matches('-')) || !digits(id) {
        return None;
    }
    let key = parts
        .next()
        .map(str::to_string)
        .or_else(|| {
            u.query_pairs()
                .find(|(k, _)| k == "access_hash")
                .map(|(_, v)| v.into_owned())
        })
        .filter(|k| !k.is_empty() && k.len() <= 64 && k.chars().all(|c| c.is_ascii_alphanumeric()));
    Some(match key {
        Some(key) => format!("{owner}_{id}_{key}"),
        None => format!("{owner}_{id}"),
    })
}

/// The list in a Spotify embed page (its `__NEXT_DATA__` JSON).
pub fn parse_spotify_embed(html: &str) -> Result<ImportedPlaylist, String> {
    let start_tag = "<script id=\"__NEXT_DATA__\" type=\"application/json\">";
    let start = html
        .find(start_tag)
        .ok_or("Spotify changed its page: no playlist data")?
        + start_tag.len();
    let end = html[start..]
        .find("</script>")
        .ok_or("Spotify page is cut off")?
        + start;
    let data: serde_json::Value =
        serde_json::from_str(&html[start..end]).map_err(|e| e.to_string())?;
    let entity = &data["props"]["pageProps"]["state"]["data"]["entity"];
    let tracks: Vec<ImportedTrack> = entity["trackList"]
        .as_array()
        .ok_or("Spotify changed its page: no track list")?
        .iter()
        .filter_map(|t| {
            let title = t["title"].as_str()?.trim().to_string();
            (!title.is_empty()).then(|| ImportedTrack {
                artist: t["subtitle"]
                    .as_str()
                    .unwrap_or("")
                    .replace('\u{a0}', " ")
                    .trim()
                    .to_string(),
                title,
                duration: t["duration"].as_f64().unwrap_or(0.0) / 1000.0,
            })
        })
        .collect();
    Ok(ImportedPlaylist {
        name: entity["name"].as_str().unwrap_or("Spotify").to_string(),
        service: "spotify",
        partial: tracks.len() == SPOTIFY_SHOWS,
        tracks,
    })
}

/// The list in a Yandex Music answer about a playlist or an album.
pub fn parse_yandex(json: &serde_json::Value) -> Result<ImportedPlaylist, String> {
    if let Some(err) = json["error"]["name"].as_str() {
        return Err(format!("Yandex Music: {err}"));
    }
    let r = &json["result"];
    // An album keeps its tracks by disc.
    let discs = r["volumes"].as_array();
    let tracks = match discs {
        Some(discs) => discs
            .iter()
            .filter_map(|d| d.as_array())
            .flatten()
            .collect::<Vec<_>>(),
        None => r["tracks"]
            .as_array()
            .ok_or("Yandex Music: no tracks in the answer")?
            .iter()
            .collect(),
    };
    let tracks = tracks
        .into_iter()
        .filter_map(|item| {
            let t = if item["track"].is_object() {
                &item["track"]
            } else {
                item
            };
            let title = t["title"].as_str()?.trim().to_string();
            let artist = t["artists"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x["name"].as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default();
            (!title.is_empty()).then(|| ImportedTrack {
                artist,
                title,
                duration: t["durationMs"].as_f64().unwrap_or(0.0) / 1000.0,
            })
        })
        .collect();
    Ok(ImportedPlaylist {
        name: r["title"].as_str().unwrap_or("Yandex Music").to_string(),
        service: "yandex",
        partial: false,
        tracks,
    })
}

async fn get_text(url: &str) -> Result<String, String> {
    let resp = crate::http::CLIENT
        .get(url)
        .header("User-Agent", "Mozilla/5.0 (GOAMP music player)")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    // Yandex Music answers 400 for an album that does not exist.
    if matches!(resp.status().as_u16(), 400 | 404) {
        return Err("The playlist was not found. Is it public?".into());
    }
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

/// Track names of a Spotify, Yandex Music or VK playlist (or album).
#[tauri::command]
pub async fn external_playlist<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    url: String,
) -> Result<ImportedPlaylist, String> {
    match parse_link(&url).ok_or("Paste a link to a Spotify, Yandex Music or VK playlist")? {
        #[cfg(desktop)]
        Link::Vk(path) => crate::vk_window::read(&app, &path).await,
        #[cfg(not(desktop))]
        Link::Vk(_) => {
            let _ = &app;
            Err("VK playlists open only on a computer".into())
        }
        Link::Spotify { kind, id } => {
            let base = crate::net_base::resolve(
                "GOAMP_SPOTIFY_EMBED_URL",
                "https://open.spotify.com/embed",
            );
            parse_spotify_embed(&get_text(&format!("{base}/{kind}/{id}")).await?)
        }
        link => {
            let base = crate::net_base::resolve(
                "GOAMP_YANDEX_MUSIC_API_URL",
                "https://api.music.yandex.net",
            );
            let path = match link {
                Link::YandexUser { owner, kind } => format!("users/{owner}/playlists/{kind}"),
                Link::YandexUuid(uuid) => format!("playlist/{uuid}"),
                Link::YandexAlbum(id) => format!("albums/{id}/with-tracks"),
                Link::Spotify { .. } | Link::Vk(_) => unreachable!(),
            };
            let text = get_text(&format!("{base}/{path}")).await?;
            parse_yandex(&serde_json::from_str(&text).map_err(|e| e.to_string())?)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn understands_playlist_links() {
        assert_eq!(
            parse_link("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc"),
            Some(Link::Spotify {
                kind: "playlist",
                id: "37i9dQZF1DXcBWIGoYBM5M".into()
            })
        );
        assert_eq!(
            parse_link("https://open.spotify.com/intl-ru/album/4aawyAB9vmqN3uQ7FjRGTy"),
            Some(Link::Spotify {
                kind: "album",
                id: "4aawyAB9vmqN3uQ7FjRGTy".into()
            })
        );
        assert_eq!(
            parse_link("https://music.yandex.ru/users/music-blog/playlists/2246"),
            Some(Link::YandexUser {
                owner: "music-blog".into(),
                kind: "2246".into()
            })
        );
        assert_eq!(
            parse_link("https://music.yandex.com/playlists/lk.1a2b-3c"),
            Some(Link::YandexUuid("lk.1a2b-3c".into()))
        );
        assert_eq!(
            parse_link("https://music.yandex.ru/album/3389007?utm=x"),
            Some(Link::YandexAlbum("3389007".into()))
        );
        assert_eq!(
            parse_link("https://music.yandex.ru/album/3389007/track/330817"),
            None
        );
        assert_eq!(parse_link("https://open.spotify.com/track/abc"), None);
        assert_eq!(parse_link("https://example.com/playlist/abc"), None);
        assert_eq!(parse_link("not a link"), None);
    }

    #[test]
    fn understands_vk_links() {
        let vk = |s: &str| Some(Link::Vk(s.into()));
        for (url, want) in [
            ("https://vk.ru/music/playlist/1_22_abc9", "1_22_abc9"),
            ("https://vk.com/music/album/-200_7", "-200_7"),
            (
                "https://vk.ru/audios1?section=all&z=audio_playlist1_22_abc9",
                "1_22_abc9",
            ),
            (
                "https://vk.com/audios1?z=audio_playlist1_22%2Fabc9",
                "1_22_abc9",
            ),
            (
                "https://m.vk.com/audio?act=audio_playlist1_22&access_hash=abc9",
                "1_22_abc9",
            ),
        ] {
            assert_eq!(parse_link(url), vk(want), "{url}");
        }
        assert_eq!(parse_link("https://vk.com/music/playlist/abc"), None);
        assert_eq!(parse_link("https://vk.com/audios1"), None);
        assert_eq!(parse_link("https://notvk.com/music/playlist/1_2"), None);
    }

    #[test]
    fn a_full_spotify_page_may_not_be_the_whole_playlist() {
        let page = |n: usize| {
            let list = vec![json!({"title":"a","subtitle":"b","duration":1000}); n];
            let data = json!({"props":{"pageProps":{"state":{"data":{"entity":{"name":"x","trackList":list}}}}}});
            format!("<script id=\"__NEXT_DATA__\" type=\"application/json\">{data}</script>")
        };
        assert!(parse_spotify_embed(&page(100)).unwrap().partial);
        assert!(!parse_spotify_embed(&page(99)).unwrap().partial);
    }

    #[test]
    fn reads_the_spotify_embed_page() {
        let html = r#"<html><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":{"name":"Hits","trackList":[{"title":"Song","subtitle":"Artist A,\u00a0Artist B","duration":198840},{"title":""}]}}}}}}</script></html>"#;
        let p = parse_spotify_embed(html).unwrap();
        assert_eq!(p.name, "Hits");
        assert_eq!(
            p.tracks,
            vec![ImportedTrack {
                artist: "Artist A, Artist B".into(),
                title: "Song".into(),
                duration: 198.84
            }]
        );
        assert!(parse_spotify_embed("<html></html>").is_err());
    }

    #[test]
    fn reads_a_yandex_answer() {
        let j = json!({"result":{"title":"Подборка","tracks":[{"track":{"title":"Let It Be","artists":[{"name":"Aretha Franklin"}],"durationMs":213370}}]}});
        let p = parse_yandex(&j).unwrap();
        assert_eq!(p.name, "Подборка");
        assert_eq!(
            p.tracks[0],
            ImportedTrack {
                artist: "Aretha Franklin".into(),
                title: "Let It Be".into(),
                duration: 213.37
            }
        );
        let album = json!({"result":{"title":"OK Computer","volumes":[[{"title":"Airbag","artists":[{"name":"Radiohead"}],"durationMs":287880}],[{"title":"Lull","artists":[]}]]}});
        let p = parse_yandex(&album).unwrap();
        assert_eq!(p.name, "OK Computer");
        assert_eq!(p.tracks.len(), 2);
        assert_eq!(p.tracks[0].artist, "Radiohead");
        assert!(
            parse_yandex(&json!({"error":{"name":"playlist-is-deleted"}}))
                .unwrap_err()
                .contains("playlist-is-deleted")
        );
    }
}
