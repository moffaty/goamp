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
    format!("http://127.0.0.1:{}", port())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_has_no_trailing_slash_and_carries_the_port() {
        let b = base();
        assert!(!b.ends_with('/'), "callers append `/path`, got {b}");
        assert!(
            b.ends_with(&port().to_string()),
            "the base must carry the port from `port()`, got {b}"
        );
    }
}
