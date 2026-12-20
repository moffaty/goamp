//! Keeps yt-dlp current.
//!
//! YouTube changes its player often and an old yt-dlp stops resolving
//! streams within weeks, so the copy bundled with a release cannot be the
//! only one. Once a day (and right away when yt-dlp fails in a way that
//! looks like an outdated extractor) GOAMP asks GitHub for the latest
//! release, downloads the binary for this platform, checks it against the
//! release's `SHA2-256SUMS`, and swaps it into `app_data/bin` atomically.
//! `commands::youtube::find_ytdlp` then prefers whichever copy is newer.
//!
//! Network failures are logged and retried at the next check: they never
//! block start-up or a search.
//!
//! Android (android-build, stage 2) runs yt-dlp in the embedded Python, so
//! its flavor downloads the platform-independent `yt-dlp` zipapp instead of a
//! binary, checks it against the same `SHA2-256SUMS`, and keeps its version
//! next to it (`yt-dlp.pyz.version`), since there is no executable to ask.
//! `choose_zipapp` then puts it first on the Python path when it is newer
//! than the copy bundled in the APK. The daily check and the retry on
//! outdated-extractor errors are the same code on both platforms.

use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

/// How often the background check talks to GitHub.
pub const CHECK_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);
/// A failure-triggered update runs at most this often, so a yt-dlp that
/// keeps failing for another reason (no network, a removed video) does not
/// hammer GitHub.
const FORCED_COOLDOWN: Duration = Duration::from_secs(15 * 60);
/// Name of the file in `bin/` that holds the time of the last check.
const STAMP_FILE: &str = "yt-dlp.checked";

/// Only one check or install at a time.
static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static LAST_FORCED: Mutex<Option<Instant>> = Mutex::new(None);

/// The release asset for this platform, as named on GitHub.
pub fn asset_name() -> &'static str {
    if cfg!(target_os = "android") {
        // The zipapp: pure Python, runs in the embedded interpreter.
        "yt-dlp"
    } else if cfg!(target_os = "windows") {
        "yt-dlp.exe"
    } else if cfg!(target_os = "macos") {
        "yt-dlp_macos"
    } else if cfg!(target_arch = "aarch64") {
        "yt-dlp_linux_aarch64"
    } else {
        "yt-dlp_linux"
    }
}

/// Where release assets are downloaded from.
fn release_base() -> String {
    crate::net_base::resolve(
        "GOAMP_YTDLP_RELEASE_URL",
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download",
    )
}

/// GitHub API endpoint that names the latest release.
fn latest_api() -> String {
    crate::net_base::resolve(
        "GOAMP_YTDLP_API_URL",
        "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest",
    )
}

/// A yt-dlp version such as `2026.11.23` or `2026.11.23.232211` (nightly),
/// as numbers so they compare in order. `None` for anything else.
pub fn parse_version(s: &str) -> Option<Vec<u64>> {
    let s = s.trim().trim_start_matches('v');
    let parts: Option<Vec<u64>> = s.split('.').map(|p| p.parse().ok()).collect();
    parts.filter(|p| p.len() >= 3)
}

/// True when `latest` is a newer version than `current`. An unreadable
/// current version counts as older, an unreadable latest one never wins.
pub fn is_newer(latest: &str, current: Option<&str>) -> bool {
    let Some(latest) = parse_version(latest) else {
        return false;
    };
    match current.and_then(parse_version) {
        Some(current) => latest > current,
        None => true,
    }
}

/// The expected SHA-256 of `asset` from a `SHA2-256SUMS` file
/// (`<hex>  <name>` per line), lower-cased.
pub fn expected_sha256(sums: &str, asset: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let mut it = line.split_whitespace();
        let hash = it.next()?;
        let name = it.next()?.trim_start_matches('*');
        (name == asset && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// yt-dlp errors that usually mean its extractor is out of date and a newer
/// release would fix them.
pub fn looks_outdated(stderr: &str) -> bool {
    const MARKERS: &[&str] = &[
        "nsig extraction failed",
        "Unable to extract",
        "Signature extraction failed",
        "Requested format is not available",
        "HTTP Error 403",
        "Sign in to confirm you",
        "please report this issue on",
        "This version of yt-dlp is",
        "Some formats may be missing",
    ];
    MARKERS.iter().any(|m| stderr.contains(m))
}

/// True when the last check was at least `CHECK_INTERVAL` ago, or never.
pub fn is_due(last_check: Option<u64>, now: u64) -> bool {
    match last_check {
        Some(t) => now.saturating_sub(t) >= CHECK_INTERVAL.as_secs(),
        None => true,
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn read_stamp(bin_dir: &Path) -> Option<u64> {
    std::fs::read_to_string(bin_dir.join(STAMP_FILE))
        .ok()?
        .trim()
        .parse()
        .ok()
}

fn write_stamp(bin_dir: &Path, t: u64) {
    let _ = std::fs::write(bin_dir.join(STAMP_FILE), t.to_string());
}

/// The version a yt-dlp binary reports, or `None` if it does not run.
#[cfg(desktop)]
pub async fn installed_version(path: &Path) -> Option<String> {
    let mut cmd = tokio::process::Command::new(path);
    cmd.arg("--version");
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = tokio::time::timeout(Duration::from_secs(20), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    parse_version(&v).map(|_| v)
}

async fn latest_tag() -> Result<String, String> {
    #[derive(serde::Deserialize)]
    struct Release {
        tag_name: String,
    }
    let resp = crate::http::CLIENT
        .get(latest_api())
        .header("User-Agent", concat!("GOAMP/", env!("CARGO_PKG_VERSION")))
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("latest release: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("latest release: HTTP {}", resp.status()));
    }
    let rel: Release = resp
        .json()
        .await
        .map_err(|e| format!("latest release: {e}"))?;
    Ok(rel.tag_name)
}

async fn fetch(url: &str, timeout: Duration) -> Result<Vec<u8>, String> {
    let resp = crate::http::CLIENT
        .get(url)
        .header("User-Agent", concat!("GOAMP/", env!("CARGO_PKG_VERSION")))
        .timeout(timeout)
        .send()
        .await
        .map_err(|e| format!("{url}: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("{url}: HTTP {}", resp.status()));
    }
    resp.bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|e| format!("{url}: {e}"))
}

/// Download the latest yt-dlp for this platform, verify its SHA-256 and
/// move it to `dest`. The old file stays in place until the new one is
/// complete and verified.
pub async fn install_latest(dest: &Path) -> Result<(), String> {
    let base = release_base();
    let asset = asset_name();
    let sums = fetch(&format!("{base}/SHA2-256SUMS"), Duration::from_secs(30)).await?;
    let sums = String::from_utf8_lossy(&sums);
    let expected =
        expected_sha256(&sums, asset).ok_or_else(|| format!("no checksum for {asset}"))?;

    let bytes = fetch(&format!("{base}/{asset}"), Duration::from_secs(300)).await?;
    install_verified(&bytes, &expected, asset, dest)
}

/// Write `bytes` to `dest` if their SHA-256 is `expected`. A download that
/// does not match is dropped and whatever was at `dest` stays as it was.
pub fn install_verified(
    bytes: &[u8],
    expected: &str,
    asset: &str,
    dest: &Path,
) -> Result<(), String> {
    let actual = sha256_hex(bytes);
    if actual != expected {
        return Err(format!(
            "checksum mismatch for {asset}: expected {expected}, got {actual}"
        ));
    }

    let tmp = dest.with_extension("download");
    std::fs::write(&tmp, bytes).map_err(|e| format!("save {}: {e}", tmp.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755));
    }
    std::fs::rename(&tmp, dest).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("replace {}: {e}", dest.display())
    })?;
    eprintln!(
        "[GOAMP] yt-dlp updated: {} ({} bytes, sha256 ok)",
        dest.display(),
        bytes.len()
    );
    Ok(())
}

/// Check GitHub and install a newer yt-dlp into `bin_dir` if there is one.
/// `current` is the newest version already on this machine. Returns true
/// when a new binary was installed.
async fn update_if_newer(bin_dir: &Path, current: Option<String>) -> Result<bool, String> {
    let latest = latest_tag().await?;
    write_stamp(bin_dir, now_secs());
    if !is_newer(&latest, current.as_deref()) {
        return Ok(false);
    }
    eprintln!(
        "[GOAMP] yt-dlp {} available (have {})",
        latest,
        current.as_deref().unwrap_or("none")
    );
    let dest = bin_dir.join(crate::commands::youtube::ytdlp_filename());
    install_latest(&dest).await?;
    // A zipapp cannot be asked for its version without loading it into the
    // app's Python, so remember the one just verified and installed.
    #[cfg(not(desktop))]
    write_zipapp_version(&dest, &latest);
    Ok(true)
}

/// Where the version of an installed zipapp is kept.
fn zipapp_version_file(zipapp: &Path) -> std::path::PathBuf {
    let mut name = zipapp.as_os_str().to_owned();
    name.push(".version");
    std::path::PathBuf::from(name)
}

#[cfg_attr(desktop, allow(dead_code))]
fn write_zipapp_version(zipapp: &Path, version: &str) {
    let _ = std::fs::write(zipapp_version_file(zipapp), version.trim());
}

/// The version recorded for an installed zipapp, if both are there.
#[cfg_attr(desktop, allow(dead_code))]
pub fn zipapp_version(zipapp: &Path) -> Option<String> {
    if !zipapp.is_file() {
        return None;
    }
    let v = std::fs::read_to_string(zipapp_version_file(zipapp)).ok()?;
    let v = v.trim().to_string();
    parse_version(&v).map(|_| v)
}

/// Which yt-dlp the embedded Python should import: the updated zipapp when
/// it is at least as new as the bundled copy, else the bundled one (`None`).
#[cfg_attr(desktop, allow(dead_code))]
pub fn choose_zipapp(
    bundled: Option<&str>,
    managed: Option<(std::path::PathBuf, String)>,
) -> Option<std::path::PathBuf> {
    let (path, version) = managed?;
    prefer_managed(bundled, Some(&version)).then_some(path)
}

/// Daily check: does nothing if the last one was less than a day ago.
pub async fn check_if_due<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    let _busy = BUSY.lock().await;
    let bin_dir = crate::commands::youtube::bin_dir(app);
    if !is_due(read_stamp(&bin_dir), now_secs()) {
        return false;
    }
    let current = newest_installed(app).await;
    match update_if_newer(&bin_dir, current).await {
        Ok(updated) => {
            if updated {
                crate::commands::youtube::forget_resolved_ytdlp();
            }
            updated
        }
        Err(e) => {
            eprintln!("[GOAMP] yt-dlp update check failed: {e}");
            false
        }
    }
}

/// Failure-triggered update, rate-limited by `FORCED_COOLDOWN`. Returns true
/// when a newer yt-dlp was installed and the failed call is worth retrying.
pub async fn update_now<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    {
        let mut last = LAST_FORCED.lock().unwrap_or_else(|e| e.into_inner());
        if last.is_some_and(|t| t.elapsed() < FORCED_COOLDOWN) {
            return false;
        }
        *last = Some(Instant::now());
    }
    let _busy = BUSY.lock().await;
    let bin_dir = crate::commands::youtube::bin_dir(app);
    let current = newest_installed(app).await;
    match update_if_newer(&bin_dir, current).await {
        Ok(updated) => {
            if updated {
                crate::commands::youtube::forget_resolved_ytdlp();
            }
            updated
        }
        Err(e) => {
            eprintln!("[GOAMP] yt-dlp update failed: {e}");
            false
        }
    }
}

/// Android: the newer of the bundled yt-dlp and the updated zipapp.
#[cfg(not(desktop))]
async fn newest_installed<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<String> {
    let bundled = crate::android::ytdlp_bundled_version(app).await.ok();
    let managed = crate::commands::youtube::managed_zipapp(app).map(|(_, v)| v);
    match (bundled, managed) {
        (Some(b), Some(m)) => Some(if is_newer(&m, Some(&b)) { m } else { b }),
        (b, m) => b.or(m),
    }
}

#[cfg(desktop)]
async fn newest_installed<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<String> {
    let mut best: Option<String> = None;
    for path in crate::commands::youtube::ytdlp_candidates(app) {
        if let Some(v) = installed_version(&path).await {
            if is_newer(&v, best.as_deref()) {
                best = Some(v);
            }
        }
    }
    best
}

/// Background loop started from `setup`: first check shortly after launch,
/// then every few hours (the daily stamp decides whether GitHub is asked).
pub fn spawn_background<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(30)).await;
        loop {
            check_if_due(&app).await;
            tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
        }
    });
}

/// Of two yt-dlp binaries, the one to run: the managed copy when it is at
/// least as new as the bundled one (or the bundled one does not run).
pub fn prefer_managed(bundled: Option<&str>, managed: Option<&str>) -> bool {
    match (bundled, managed) {
        (_, None) => false,
        (None, Some(_)) => true,
        (Some(b), Some(m)) => !is_newer(b, Some(m)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_parse_and_compare() {
        assert_eq!(parse_version("2026.11.23"), Some(vec![2026, 11, 23]));
        assert_eq!(
            parse_version("2026.11.23.232211\n"),
            Some(vec![2026, 11, 23, 232211])
        );
        assert_eq!(parse_version("nightly"), None);
        assert_eq!(parse_version("2026.11"), None);
        assert!(is_newer("2026.12.01", Some("2026.11.23")));
        assert!(is_newer("2026.11.23.1", Some("2026.11.23")));
        assert!(!is_newer("2026.11.23", Some("2026.11.23")));
        assert!(!is_newer("2026.10.01", Some("2026.11.23")));
        assert!(is_newer("2026.11.23", None));
        assert!(is_newer("2026.11.23", Some("garbage")));
        assert!(!is_newer("garbage", Some("2026.11.23")));
    }

    #[test]
    fn checksum_is_read_for_the_right_asset() {
        let a = "a".repeat(64);
        let b = "B".repeat(64);
        let sums = format!(
            "{a}  yt-dlp\n{b}  yt-dlp.exe\n{a}  yt-dlp_linux.zip\nbroken line\n{a} *yt-dlp_macos\n"
        );
        assert_eq!(expected_sha256(&sums, "yt-dlp.exe"), Some("b".repeat(64)));
        assert_eq!(expected_sha256(&sums, "yt-dlp_macos"), Some(a.clone()));
        assert_eq!(expected_sha256(&sums, "yt-dlp_linux"), None);
        assert_eq!(expected_sha256("short  yt-dlp.exe", "yt-dlp.exe"), None);
    }

    #[test]
    fn sha256_hex_matches_a_known_digest() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn outdated_errors_are_recognised() {
        assert!(looks_outdated(
            "WARNING: [youtube] abc: nsig extraction failed: You may experience throttling"
        ));
        assert!(looks_outdated(
            "ERROR: unable to download video data: HTTP Error 403: Forbidden"
        ));
        assert!(!looks_outdated("ERROR: [youtube] abc: Video unavailable"));
        assert!(!looks_outdated(""));
    }

    #[test]
    fn the_daily_check_waits_a_day() {
        let day = CHECK_INTERVAL.as_secs();
        assert!(is_due(None, 1_000));
        assert!(!is_due(Some(1_000), 1_000 + day - 1));
        assert!(is_due(Some(1_000), 1_000 + day));
        // A clock that went backwards does not trigger a check.
        assert!(!is_due(Some(5_000), 1_000));
    }

    #[test]
    fn the_newer_copy_is_run() {
        assert!(!prefer_managed(Some("2026.11.23"), None));
        assert!(prefer_managed(None, Some("2026.11.23")));
        assert!(prefer_managed(Some("2026.11.23"), Some("2026.12.01")));
        assert!(prefer_managed(Some("2026.11.23"), Some("2026.11.23")));
        assert!(!prefer_managed(Some("2026.12.01"), Some("2026.11.23")));
    }

    #[test]
    fn the_stamp_round_trips() {
        let dir = std::env::temp_dir().join(format!("goamp-ytdlp-stamp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(read_stamp(&dir), None);
        write_stamp(&dir, 42);
        assert_eq!(read_stamp(&dir), Some(42));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("goamp-ytdlp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_tampered_download_is_dropped_and_the_old_copy_kept() {
        let dir = scratch("tampered");
        let dest = dir.join("yt-dlp.pyz");
        std::fs::write(&dest, b"old, working copy").unwrap();
        let genuine = b"the release zipapp";
        let expected = sha256_hex(genuine);

        let err = install_verified(b"the release zipapp, tampered", &expected, "yt-dlp", &dest)
            .unwrap_err();
        assert!(err.contains("checksum mismatch"), "{err}");
        assert_eq!(std::fs::read(&dest).unwrap(), b"old, working copy");
        assert!(!dest.with_extension("download").exists());

        install_verified(genuine, &expected, "yt-dlp", &dest).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), genuine);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_android_asset_is_the_zipapp() {
        // The zipapp is the release file named plain `yt-dlp`.
        let sums = format!(
            "{}  yt-dlp\n{}  yt-dlp_linux\n",
            "a".repeat(64),
            "b".repeat(64)
        );
        assert_eq!(expected_sha256(&sums, "yt-dlp"), Some("a".repeat(64)));
        if cfg!(target_os = "android") {
            assert_eq!(asset_name(), "yt-dlp");
        } else {
            assert_ne!(asset_name(), "yt-dlp");
        }
    }

    #[test]
    fn a_zipapp_version_needs_both_files() {
        let dir = scratch("zipver");
        let zipapp = dir.join("yt-dlp.pyz");
        assert_eq!(zipapp_version(&zipapp), None);
        write_zipapp_version(&zipapp, "2026.12.12\n");
        // A version file without the zipapp (removed, half-installed) counts as nothing.
        assert_eq!(zipapp_version(&zipapp), None);
        std::fs::write(&zipapp, b"zip").unwrap();
        assert_eq!(zipapp_version(&zipapp), Some("2026.12.12".to_string()));
        write_zipapp_version(&zipapp, "garbage");
        assert_eq!(zipapp_version(&zipapp), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_python_path_gets_the_newer_yt_dlp() {
        let p = std::path::PathBuf::from("/data/goamp/bin/yt-dlp.pyz");
        let managed = |v: &str| Some((p.clone(), v.to_string()));
        // No update installed: the bundled package.
        assert_eq!(choose_zipapp(Some("2026.12.12"), None), None);
        // An update newer than the APK's copy goes first on the path.
        assert_eq!(
            choose_zipapp(Some("2026.12.12"), managed("2027.01.05")),
            Some(p.clone())
        );
        assert_eq!(
            choose_zipapp(Some("2026.12.12"), managed("2026.12.12")),
            Some(p.clone())
        );
        // A new APK brought a newer copy than the old update: bundled wins.
        assert_eq!(
            choose_zipapp(Some("2027.02.01"), managed("2027.01.05")),
            None
        );
        // The bundled version cannot be read: the update is all there is.
        assert_eq!(choose_zipapp(None, managed("2027.01.05")), Some(p));
    }
}
