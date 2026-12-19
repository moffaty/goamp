//! A per-process temporary cache/data root for the gate.
//!
//! Radio's segment writes go to `app.path().app_cache_dir()`, which on a
//! developer machine is a real directory under `$HOME`. Redirecting the XDG
//! roots keeps the suite from scattering audio files there.
//!
//! One root per process behind a `OnceLock`, for the same reason as the HTTP
//! stand: `set_var` is process-global, so a directory per test would race.

use std::path::PathBuf;
use std::sync::OnceLock;

/// Points `XDG_CACHE_HOME` and `XDG_DATA_HOME` at a temporary root and
/// returns it. Call at the top of any test whose commands write to disk.
pub fn ensure() -> &'static PathBuf {
    static ROOT: OnceLock<PathBuf> = OnceLock::new();

    ROOT.get_or_init(|| {
        let root = std::env::temp_dir().join(format!("goamp-verify-{}", std::process::id()));
        std::fs::create_dir_all(root.join("cache")).expect("the temp cache root is creatable");
        std::fs::create_dir_all(root.join("data")).expect("the temp data root is creatable");
        std::env::set_var("XDG_CACHE_HOME", root.join("cache"));
        std::env::set_var("XDG_DATA_HOME", root.join("data"));
        root
    })
}

#[cfg(test)]
mod tests {
    /// Proves the redirect actually reaches Tauri's path resolver — not just
    /// that the variable is set. If Tauri stops honouring XDG on this
    /// platform, this test says so instead of the suite quietly writing to
    /// `$HOME` again.
    #[test]
    fn the_cache_dir_resolves_inside_the_temp_root() {
        let root = super::ensure();
        let (app, _webview) = crate::verify::harness::mock_app();

        let cache = tauri::Manager::path(&app)
            .app_cache_dir()
            .expect("the mock app resolves a cache dir");

        assert!(
            cache.starts_with(root),
            "app_cache_dir must resolve inside {root:?}, got {cache:?}"
        );
    }
}
