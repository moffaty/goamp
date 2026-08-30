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
    // Last.fm multiplexes every method through one endpoint; after `ensure()`
    // drops the production base to a bare host, every Last.fm call lands on
    // "/". This entry MUST stay last: "/" is a prefix of every path above, so
    // ordering it earlier would shadow the ListenBrainz routes. Driven by
    // `lastfm_auth` (and re-exercised by the queue-flush scenario's lastfm item).
    (
        "/",
        r#"{"session":{"name":"stand-user","key":"stand-key"}}"#,
    ),
];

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
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let request = String::from_utf8_lossy(&buf[..n]);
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
            "GOAMP_YTDLP_URL",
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
}
