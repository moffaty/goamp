use once_cell::sync::Lazy;

/// Shared HTTP client. reqwest::Client is cheap to clone — all clones share the
/// same connection pool and TLS session cache. Creating a new Client per request
/// throws away that pool, so we keep one static instance for the entire process.
pub static CLIENT: Lazy<reqwest::Client> = Lazy::new(reqwest::Client::new);

/// For sound that streams from the network. A dead connection must fail soon,
/// so that the player asks again; a long track may still take its time.
pub static STREAM: Lazy<reqwest::Client> = Lazy::new(|| {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .read_timeout(std::time::Duration::from_secs(20))
        .build()
        .unwrap_or_default()
});
