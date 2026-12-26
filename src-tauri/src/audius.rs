//! Search on Audius (https://audius.co), where independent artists publish
//! their music themselves: an open API without a key. A track plays from a
//! lasting address (see `audiusStreamUrl` in the UI), so nothing is downloaded.

use serde::Deserialize;

use crate::commands::youtube::YoutubeResult;

#[derive(Deserialize)]
struct Answer {
    #[serde(default)]
    data: Vec<Track>,
}

#[derive(Deserialize)]
struct Track {
    id: String,
    title: String,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    genre: Option<String>,
    #[serde(default)]
    permalink: Option<String>,
    #[serde(default)]
    artwork: Option<Artwork>,
    user: User,
    /// False for tracks that were taken down.
    #[serde(default = "yes")]
    is_streamable: bool,
    /// Sold, or only for the artist's followers: these do not play here.
    #[serde(default)]
    is_stream_gated: bool,
}

#[derive(Deserialize)]
struct User {
    name: String,
}

#[derive(Deserialize)]
struct Artwork {
    #[serde(rename = "150x150")]
    small: Option<String>,
}

fn yes() -> bool {
    true
}

fn base_url() -> String {
    crate::net_base::resolve("GOAMP_AUDIUS_URL", "https://api.audius.co/v1")
}

/// The tracks of an answer that can be played.
fn playable(answer: Answer) -> Vec<YoutubeResult> {
    answer
        .data
        .into_iter()
        .filter(|t| t.is_streamable && !t.is_stream_gated)
        .map(|t| YoutubeResult {
            webpage_url: t
                .permalink
                .map(|p| format!("https://audius.co{p}"))
                .unwrap_or_default(),
            id: t.id,
            title: t.title,
            channel: t.user.name,
            duration: t.duration,
            thumbnail: t.artwork.and_then(|a| a.small).unwrap_or_default(),
            source: "audius".to_string(),
            genre: t.genre.unwrap_or_default(),
        })
        .collect()
}

pub async fn search(query: &str, limit: u32) -> Result<Vec<YoutubeResult>, String> {
    let limit = limit.to_string();
    let answer = crate::http::CLIENT
        .get(format!("{}/tracks/search", base_url()))
        .query(&[
            ("query", query),
            ("limit", limit.as_str()),
            ("app_name", "GOAMP"),
        ])
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Audius: {e}"))?
        .json::<Answer>()
        .await
        .map_err(|e| format!("Audius: {e}"))?;
    Ok(playable(answer))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_what_can_be_played() {
        let answer: Answer = serde_json::from_str(
            r#"{"data":[
              {"id":"YmJWK","title":"Mix","duration":1690,"genre":"Electronic","permalink":"/a/mix",
               "artwork":{"150x150":"https://x/150x150.jpg"},"user":{"name":"omgkirby"},
               "is_streamable":true,"is_stream_gated":false},
              {"id":"2","title":"Paid","user":{"name":"b"},"is_stream_gated":true},
              {"id":"3","title":"Gone","user":{"name":"c"},"is_streamable":false},
              {"id":"4","title":"Bare","user":{"name":"d"},"artwork":null,"genre":null}
            ]}"#,
        )
        .unwrap();
        let found = playable(answer);
        assert_eq!(
            found.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            ["YmJWK", "4"]
        );
        assert_eq!(found[0].channel, "omgkirby");
        assert_eq!(found[0].webpage_url, "https://audius.co/a/mix");
        assert_eq!(found[0].thumbnail, "https://x/150x150.jpg");
        assert_eq!(found[1].thumbnail, "");
    }
}
