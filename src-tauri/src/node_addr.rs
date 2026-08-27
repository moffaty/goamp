//! The local `goamp-node` sidecar's address.
//!
//! One accessor, because fifteen commands depend on this address and it was
//! previously written at six sites in two spellings (`localhost` and
//! `127.0.0.1`). A single source means the verification gate can point every
//! caller at a stand by changing one function.

/// The port the sidecar listens on. `node.rs` passes this to the spawned
/// process as `--api-port`, so the value the app dials and the value the
/// sidecar binds agree — as long as no override is set. Once `GOAMP_NODE_BASE`
/// is set, `base()` below stops deriving from this function while `node.rs`
/// still spawns the sidecar on this port, so the two *can* disagree — which
/// is exactly what happens under the gate.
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
