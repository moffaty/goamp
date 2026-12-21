//! A throwaway HTTP server for L1: answers recorded bodies by request path.
//!
//! `std::net` rather than `tokio`: the gate needs one blocking listener on a
//! background thread, and the crate's tokio features (`process`, `time`,
//! `rt`) do not include `net` — widening a production dependency for a
//! test-only helper buys nothing here.
//!
//! One stand per test process, started on first use. Environment variables
//! are process-global, so starting a stand per test would race; a
//! `OnceLock` gives every test in the binary the same stand and needs no
//! serialisation.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::OnceLock;

/// Recorded responses, matched by request-path prefix. Add a route here when
/// a subsystem cycle needs one; keep the bodies small — they pin a shape,
/// not a dataset.
///
/// INVARIANT: a key here must be a path a real caller produces *after*
/// `ensure()`'s override is applied — never a fragment of the production
/// URL. `ensure()` replaces the whole base (e.g. `GOAMP_MB_API_URL` becomes
/// a bare `http://127.0.0.1:<port>`, dropping the `/ws/2` segment that only
/// lives in the production default), so a caller that builds
/// `{base}/recording?…` sends the path `/recording`, not `/ws/2/recording`.
/// Keying on `/ws/2` here was exactly this mistake: it matched only a
/// hand-built test URL, never a real caller. `resolve_track_id_reaches_the_stand`
/// (`track_id.rs`) is what proves a key is reachable — a route with no such
/// test behind it is unverified.
const ROUTES: &[(&str, &str)] = &[
    (
        "/recording",
        r#"{"recordings":[{"id":"00000000-0000-0000-0000-000000000000","score":100,"title":"stand-title","artist-credit":[{"name":"stand-artist"}]}]}"#,
    ),
    // ListenBrainz token validation — driven by `listenbrainz_save_token`.
    (
        "/validate-token",
        r#"{"valid":true,"user_name":"stand-user"}"#,
    ),
    // ListenBrainz listen submission — driven by the queue-flush scenario.
    ("/submit-listens", r#"{"status":"ok"}"#),
    // SponsorBlock hash-prefix lookup — driven by `get_skip_segments`. The
    // answer holds another video sharing the prefix, which must be dropped.
    (
        "/skipSegments",
        r#"[{"videoID":"other123456","segments":[{"segment":[1.0,2.0],"category":"sponsor","actionType":"skip"}]},{"videoID":"kJQP7kiw5Fk","segments":[{"segment":[0.0,21.8],"category":"music_offtopic","actionType":"skip","UUID":"a"},{"segment":[249.4,281.5],"category":"music_offtopic","actionType":"skip","UUID":"b"}]}]"#,
    ),
    (
        "/get",
        r#"{"id":1,"trackName":"Teardrop","artistName":"Massive Attack","albumName":"Mezzanine","duration":330.0,"instrumental":false,"plainLyrics":"Stand line one\nStand line two","syncedLyrics":"[00:12.00]Stand line one\n[00:16.50]Stand line two"}"#,
    ),
    // Radio Browser — driven by `radio_tags` (the station-count filter must
    // drop "rare"), `radio_by_tag`, `radio_search` and `radio_top_stations`.
    // The stations' streams point at a closed local port: nothing plays.
    (
        "/tags",
        r#"[{"name":"pop","stationcount":5200},{"name":"rock","stationcount":4100},{"name":"jazz","stationcount":1800},{"name":"electronic","stationcount":1500},{"name":"rare","stationcount":3}]"#,
    ),
    (
        "/stations/bytag/",
        r#"[{"stationuuid":"stand-0001","name":"Stand Jazz FM","url":"http://127.0.0.1:9/jazz","url_resolved":"http://127.0.0.1:9/jazz","homepage":"","favicon":"","tags":"jazz,smooth jazz","country":"Germany","countrycode":"DE","language":"","codec":"MP3","bitrate":128,"votes":1200,"clickcount":900},{"stationuuid":"stand-0002","name":"Stand Lounge","url":"http://127.0.0.1:9/lounge","url_resolved":"http://127.0.0.1:9/lounge","homepage":"","favicon":"","tags":"jazz,lounge,chillout","country":"France","countrycode":"FR","language":"","codec":"AAC","bitrate":96,"votes":800,"clickcount":600}]"#,
    ),
    (
        "/stations/search",
        r#"[{"stationuuid":"stand-0001","name":"Stand Jazz FM","url":"http://127.0.0.1:9/jazz","url_resolved":"http://127.0.0.1:9/jazz","homepage":"","favicon":"","tags":"jazz,smooth jazz","country":"Germany","countrycode":"DE","language":"","codec":"MP3","bitrate":128,"votes":1200,"clickcount":900},{"stationuuid":"stand-0002","name":"Stand Lounge","url":"http://127.0.0.1:9/lounge","url_resolved":"http://127.0.0.1:9/lounge","homepage":"","favicon":"","tags":"jazz,lounge,chillout","country":"France","countrycode":"FR","language":"","codec":"AAC","bitrate":96,"votes":800,"clickcount":600}]"#,
    ),
    (
        "/stations/topvote",
        r#"[{"stationuuid":"stand-0001","name":"Stand Jazz FM","url":"http://127.0.0.1:9/jazz","url_resolved":"http://127.0.0.1:9/jazz","homepage":"","favicon":"","tags":"jazz,smooth jazz","country":"Germany","countrycode":"DE","language":"","codec":"MP3","bitrate":128,"votes":1200,"clickcount":900},{"stationuuid":"stand-0002","name":"Stand Lounge","url":"http://127.0.0.1:9/lounge","url_resolved":"http://127.0.0.1:9/lounge","homepage":"","favicon":"","tags":"jazz,lounge,chillout","country":"France","countrycode":"FR","language":"","codec":"AAC","bitrate":96,"votes":800,"clickcount":600}]"#,
    ),
    // Last.fm multiplexes every method through one endpoint; after `ensure()`
    // drops the production base to a bare host, every Last.fm call lands on
    // "/". This entry MUST stay last: "/" is a prefix of every path above, so
    // ordering it earlier would shadow the ListenBrainz routes. The stand
    // routes by path only, so this one body answers every method: auth.getToken
    // reads `token` (`lastfm_begin_auth`), auth.getSession reads `session`
    // (`lastfm_finish_auth`), and scrobbles only look at the status (the
    // queue-flush scenario's lastfm item). Each parser ignores the other field.
    (
        "/",
        r#"{"token":"stand-token","session":{"name":"stand-user","key":"stand-key"}}"#,
    ),
];

/// Reads one whole HTTP request — the head up to the blank line, then
/// `Content-Length` bytes of body — and returns the head.
///
/// The body is read and thrown away, never just left in the socket: closing a
/// TCP stream with unread input makes the kernel send RST instead of FIN, and
/// the client (reqwest) can then report "connection reset" in place of the
/// response the stand already wrote. Last.fm's form POSTs and ListenBrainz's
/// JSON submissions both carry bodies, and a head or body may arrive split
/// over several reads, so a single `read` is not enough.
fn read_request(stream: &mut std::net::TcpStream) -> String {
    // A client that stalls mid-request must not wedge the listener thread.
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));

    let mut data = Vec::new();
    let mut chunk = [0u8; 4096];
    let head_end = loop {
        if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => return String::from_utf8_lossy(&data).into_owned(),
            Ok(n) => data.extend_from_slice(&chunk[..n]),
        }
    };

    let head = String::from_utf8_lossy(&data[..head_end]).into_owned();
    let content_length = head
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.trim().parse::<usize>().ok())
        .unwrap_or(0);

    let mut remaining = content_length.saturating_sub(data.len() - head_end);
    while remaining > 0 {
        match stream.read(&mut chunk[..remaining.min(4096)]) {
            Ok(0) | Err(_) => break,
            Ok(n) => remaining -= n,
        }
    }
    head
}

/// Starts the stand if it is not running and points every external-base
/// override at it. Call at the top of any test whose commands touch the
/// network.
///
/// The `set_var` loop runs only inside `get_or_init` — i.e. exactly once per
/// process — rather than on every call. `set_var`/`get_var` are process-global
/// and `net_base::resolve` calls `std::env::var` from every test thread; with
/// 100+ tests running in parallel, re-running `set_var` on every `ensure()`
/// call would race those concurrent reads under glibc. Nothing in the tree
/// unsets these variables, so a single first-init write is all that is ever
/// needed.
pub fn ensure() {
    static BASE: OnceLock<String> = OnceLock::new();

    BASE.get_or_init(|| {
        let listener = TcpListener::bind("127.0.0.1:0").expect("the stand binds a free port");
        let port = listener
            .local_addr()
            .expect("a bound listener has an address")
            .port();

        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                // Nothing in the handler below can panic today, but ROUTES
                // will grow as later subsystem cycles add entries, and this
                // loop runs on a detached background thread with no
                // supervisor. A panic inside the loop body (as opposed to
                // one caught here) would unwind the thread and end
                // `incoming()` for good — every later test in the process
                // would then hang on connect rather than fail, which is the
                // worst failure mode a verification gate can have. Catching
                // per-connection keeps one bad request from taking the
                // listener down with it.
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    let request = read_request(&mut stream);
                    // "GET /ws/2/recording?query=... HTTP/1.1" — the path is
                    // the second whitespace-separated token.
                    let path = request.split_whitespace().nth(1).unwrap_or("/");

                    let response = match ROUTES.iter().find(|(p, _)| {
                        if *p == "/" {
                            // Last.fm posts to the bare host after ensure() drops the base to
                            // a bare origin, so its requests land on exactly "/". Match "/"
                            // exactly (optionally with a query) rather than as a prefix, or it
                            // would shadow every other route and the stand could never 404 an
                            // unrouted path.
                            path == "/" || path.starts_with("/?")
                        } else {
                            path.starts_with(p)
                        }
                    }) {
                        Some((_, body)) => format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\
                             Content-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        ),
                        // A 404 rather than a hang: an unrouted path is a
                        // test asking for something nobody recorded, and it
                        // should say so immediately.
                        None => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\
                                 Connection: close\r\n\r\n"
                            .to_string(),
                    };
                    let _ = stream.write_all(response.as_bytes());
                }));
            }
        });

        let addr = format!("http://127.0.0.1:{port}");

        for var in [
            "GOAMP_MB_API_URL",
            "GOAMP_LASTFM_API_URL",
            "GOAMP_LISTENBRAINZ_API_URL",
            "GOAMP_RADIO_BROWSER_URL",
            "GOAMP_NODE_BASE",
            "GOAMP_YTDLP_RELEASE_URL",
            "GOAMP_YTDLP_API_URL",
            "GOAMP_LRCLIB_URL",
            "GOAMP_SPONSORBLOCK_URL",
        ] {
            std::env::set_var(var, &addr);
        }

        addr
    });
}

#[cfg(test)]
mod tests {
    /// The stand answers a recorded path, and the override actually reaches
    /// the code under test — `mb_api_url()` must return the stand's address,
    /// not musicbrainz.org.
    #[test]
    fn ensure_points_the_overrides_at_the_stand() {
        super::ensure();

        let url = crate::net_base::resolve("GOAMP_MB_API_URL", "https://musicbrainz.org/ws/2");
        assert!(
            url.starts_with("http://127.0.0.1:"),
            "the override must point at the stand, got {url}"
        );
        assert!(
            !url.contains("musicbrainz.org"),
            "the gate must never reach the real MusicBrainz, got {url}"
        );
    }

    /// Proves the listener is really serving, not merely bound: a recorded path
    /// (`/recording`) returns its body with 200, and an unrecorded path (`/nope`)
    /// returns 404 — the stand is fail-closed. The hit path is `/recording`, the
    /// same path `musicbrainz_search_url` (`track_id.rs`) actually builds against
    /// the overridden base — not a hand-built URL a real caller never sends (that
    /// was F1: keying and testing against `/ws/2/x`, a path no production code
    /// produces once the override replaces the whole base). The `"/"` route for
    /// Last.fm is matched exactly (root path or root with query string), so it
    /// serves Last.fm without shadowing every other route.
    #[test]
    fn the_stand_serves_recorded_bodies_and_404s_the_rest() {
        super::ensure();
        let base = crate::net_base::resolve("GOAMP_MB_API_URL", "unused");

        let hit = std::process::Command::new("curl")
            .args([
                "-s",
                "-o",
                "/dev/null",
                "-w",
                "%{http_code}",
                &format!("{base}/recording?query=x"),
            ])
            .output()
            .expect("curl runs");
        assert_eq!(String::from_utf8_lossy(&hit.stdout), "200");

        // An unrecorded path must 404 — the stand is fail-closed. The "/" route
        // for Last.fm is matched exactly, so it does not swallow this request.
        let miss = std::process::Command::new("curl")
            .args([
                "-s",
                "-o",
                "/dev/null",
                "-w",
                "%{http_code}",
                &format!("{base}/nope"),
            ])
            .output()
            .expect("curl runs");
        assert_eq!(String::from_utf8_lossy(&miss.stdout), "404");
    }

    /// A POST whose body is larger than one read still gets its recorded
    /// response: the stand drains the body before answering, so closing the
    /// socket cannot reset the connection under the client.
    #[test]
    fn the_stand_answers_a_post_with_a_large_body() {
        super::ensure();
        let base = crate::net_base::resolve("GOAMP_LISTENBRAINZ_API_URL", "unused");
        let body = format!("{{\"payload\":\"{}\"}}", "x".repeat(64 * 1024));

        for _ in 0..20 {
            let res = std::process::Command::new("curl")
                .args([
                    "-s",
                    "-o",
                    "/dev/null",
                    "-w",
                    "%{http_code}",
                    "-H",
                    "Content-Type: application/json",
                    "--data-binary",
                    &body,
                    &format!("{base}/submit-listens"),
                ])
                .output()
                .expect("curl runs");
            assert_eq!(String::from_utf8_lossy(&res.stdout), "200");
        }
    }
}
