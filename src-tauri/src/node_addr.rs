//! The local `goamp-node` sidecar's address.
//!
//! One accessor, because fifteen commands depend on this address and it was
//! previously written at six sites in two spellings (`localhost` and
//! `127.0.0.1`). A single source means the verification gate can point every
//! caller at a stand by changing one function.

use std::sync::atomic::{AtomicU16, Ordering};

/// The port the sidecar is asked to use. When another program holds it, the
/// sidecar takes a free one and says which.
#[cfg(desktop)]
pub const PREFERRED_PORT: u16 = 7472;

/// Where the sidecar really listens; 0 while it is not up, so that nothing is
/// sent to a stranger's port.
static PORT: AtomicU16 = AtomicU16::new(0);

/// The port the running sidecar reported. Only test builds honour
/// `GOAMP_NODE_BASE` (see `net_base::resolve`), which bypasses it.
pub fn port() -> u16 {
    PORT.load(Ordering::Relaxed)
}

#[cfg(desktop)]
pub fn set_port(port: u16) {
    PORT.store(port, Ordering::Relaxed);
}

/// The sidecar's HTTP base, with no trailing slash: callers append paths
/// beginning with `/`.
pub fn base() -> String {
    crate::net_base::resolve("GOAMP_NODE_BASE", &format!("http://127.0.0.1:{}", port()))
}

/// What the node asks from everybody but `/health`: other programs of this
/// computer must not read and write files through it. New at every start.
pub fn token() -> &'static str {
    static TOKEN: std::sync::LazyLock<String> =
        std::sync::LazyLock::new(|| uuid::Uuid::new_v4().simple().to_string());
    &TOKEN
}

pub const TOKEN_HEADER: &str = "X-Goamp-Token";

/// A request to the node, `path` begins with `/`.
pub fn get(path: &str) -> reqwest::RequestBuilder {
    crate::http::CLIENT
        .get(format!("{}{path}", base()))
        .header(TOKEN_HEADER, token())
}

pub fn post(path: &str) -> reqwest::RequestBuilder {
    crate::http::CLIENT
        .post(format!("{}{path}", base()))
        .header(TOKEN_HEADER, token())
}

#[cfg(desktop)]
pub fn delete(path: &str) -> reqwest::RequestBuilder {
    crate::http::CLIENT
        .delete(format!("{}{path}", base()))
        .header(TOKEN_HEADER, token())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_has_no_trailing_slash_and_carries_the_port() {
        // Under cfg(test), resolve() never falls through to the production
        // default (see net_base.rs), so this test cannot observe base()
        // carrying the literal port() value — that path is unreachable in
        // any test process by design. crate::verify::stand::ensure() routes
        // GOAMP_NODE_BASE to the stand's own bound port instead.
        crate::verify::stand::ensure();
        let b = base();
        assert!(!b.ends_with('/'), "callers append `/path`, got {b}");
        // Not a prefix check: the production default is also
        // http://127.0.0.1:<port>, so a prefix would pass even if resolve()
        // ignored the environment variable entirely and fell through to the
        // production default — the exact defect this task exists to
        // prevent. Comparing against the live variable pins the one thing
        // that must hold: base() returns what the override says, verbatim.
        let override_value =
            std::env::var("GOAMP_NODE_BASE").expect("stand::ensure() sets GOAMP_NODE_BASE");
        assert_eq!(
            b, override_value,
            "base() must return the override verbatim"
        );
    }
}
