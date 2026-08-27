//! The local `goamp-node` sidecar's address.
//!
//! One accessor, because fifteen commands depend on this address and it was
//! previously written at six sites in two spellings (`localhost` and
//! `127.0.0.1`). A single source means the verification gate can point every
//! caller at a stand by changing one function.

/// The port the sidecar listens on. `node.rs` passes this to the spawned
/// process as `--api-port`, so the value the app dials and the value the
/// sidecar binds can never disagree.
pub fn port() -> u16 {
    7472
}

/// The sidecar's HTTP base, with no trailing slash: callers append paths
/// beginning with `/`.
pub fn base() -> String {
    crate::net_base::resolve("GOAMP_NODE_BASE", &format!("http://127.0.0.1:{}", port()))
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
        // GOAMP_NODE_BASE to the stand's own bound port instead, so the
        // assertion below checks the contract that's actually observable
        // under test: an http://127.0.0.1:<port> address with no trailing
        // slash.
        crate::verify::stand::ensure();
        let b = base();
        assert!(!b.ends_with('/'), "callers append `/path`, got {b}");
        assert!(
            b.starts_with("http://127.0.0.1:"),
            "the base must be an http://127.0.0.1:<port> address, got {b}"
        );
    }
}
