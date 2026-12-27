## Context

See proposal.md for why. The current state that shapes the approach:

- Tauri v2 supports Android: `tauri android init` generates a Gradle project under `src-tauri/gen/android`, and the Rust crate is already a `cdylib` with `#[cfg_attr(mobile, tauri::mobile_entry_point)]`. `lib.rs` already guards the window, tray and media keys with `cfg(desktop)`.
- Tauri's sidecars (`externalBin`: `yt-dlp`, `goamp-node`) and its updater plugin are desktop-only.
- yt-dlp is a Python program. The desktop build runs a PyInstaller binary, and nothing like that runs on Android.
- Since Android 10, an app may only execute files from its native library directory (`nativeLibraryDir`), not from its data directory.
- Audio plays in the WebView through the custom `audio` protocol (`audio_protocol.rs`). On Android, Tauri serves custom schemes as `http://<scheme>.localhost`.
- Webamp listens for mouse events. Chrome on Android turns a tap into a click but sends no `mousemove` during a touch drag, so sliders and window drags do nothing.
- Android pauses a WebView whose activity is stopped, unless a foreground service keeps the process in the foreground state.

## Goals / Non-Goals

**Goals:**
- Reuse the desktop code paths: the same frontend, the same Tauri commands, the same yt-dlp, the same Go node. Android-specific code stays at the edges (layout, service, launching processes).
- Each stage leaves a working APK.

**Non-Goals:**
- iOS. Some decisions (Python in-process, the touch shim) would carry over, but iOS is not planned here.
- Google Play, F-Droid metadata, armeabi-v7a (32-bit) builds.
- A native (non-Webamp) mobile UI.
- Playing audio natively (ExoPlayer) in the first version: see Decision 3.

## Decisions

### 1. YouTube on Android: yt-dlp in embedded Python (Chaquopy), not NewPipe Extractor

Run the same yt-dlp the desktop uses, as a Python module inside the app, through Chaquopy (Python for Android, MIT-licensed). A small Kotlin bridge in the Tauri mobile plugin calls `yt_dlp` with the same arguments `commands/youtube.rs` passes on the command line and returns the same JSON. On Android, `exec_ytdlp` calls the plugin instead of spawning a process, so every command above it (search, stream URL, album import, autoplay) stays the same.

Updates: yt-dlp is pure Python. The Android flavor of `ytdlp_update.rs` downloads the release's platform-independent `yt-dlp` zipapp, checks it against `SHA2-256SUMS` exactly as desktop does, and puts it first on the Python path. The once-a-day check and the retry on outdated-extractor errors are shared code.

Alternatives considered:
- **NewPipe Extractor (Java).** Mature and built for Android, but GPL-3.0. Linking it would make the APK a GPL work, while GOAMP is MIT. Its API also differs from yt-dlp, so commands would need a second implementation. Rejected.
- **A yt-dlp binary for Android (Termux-style static Python).** Large, fragile to build, and it still has to run from `nativeLibraryDir`. Rejected.
- **A server that resolves streams.** Adds infrastructure and a central point to block. Rejected.

Cost: Chaquopy adds Python to the APK (roughly 15–25 MB per ABI). Acceptable for an APK distributed outside Play.

License check (task 2.1, 2026-12-20): Chaquopy fits an MIT project.
- The official repository `chaquo/chaquopy` carries `LICENSE.txt` with the MIT license ("Copyright (c) 2017-2025 Chaquo Ltd and contributors"); GitHub reports the license as MIT. Latest release 17.2.0 (2026-10-26).
- chaquo.com/chaquopy/license says that since version 12.0.1 Chaquopy is free and open-source and all license restrictions have been removed. The license key and the 5-minute limit applied only to 12.0.0 and older. 17.x is published on Maven Central, no extra repository or key.
- What ends up in the APK besides Chaquopy itself: CPython (PSF license) and the pip packages we bundle (yt-dlp: Unlicense; certifi: MPL-2.0, unmodified; requests, urllib3, idna, charset-normalizer: Apache-2.0/MIT/BSD; mutagen is GPL-2.0 and is NOT bundled). All of these are compatible with distributing an MIT app.
- Constraints taken from the 17.2 docs: minSdk ≥ 24 (GOAMP uses 26), Android Gradle Plugin 7.3–9.5 (GOAMP uses 8.11), Python 3.10–3.15; Python 3.12+ supports only 64-bit ABIs (`arm64-v8a`, `x86_64`), which matches the release (arm64) and emulator (x86_64) builds. yt-dlp needs Python ≥ 3.11, so the app uses Python 3.12, and pip packages need a build-machine Python of the same minor version (`python3.12` in WSL).

BeeWare's Python Android support stays the fallback, not needed.

### 2. goamp-node: executable shipped as a native library

Cross-compile `goamp-node` with `GOOS=android GOARCH=arm64` (and `amd64` for the emulator) using the NDK toolchain, name it `libgoamp_node.so`, and put it in `jniLibs/<abi>/`. Android extracts it to `nativeLibraryDir`, where it is allowed to run (`android:extractNativeLibs="true"`). On Android, `node.rs` starts it from there with `std::process::Command` and the same arguments and ports as desktop. `NodeProcess::kill` on `RunEvent::Exit` and on service stop works as on desktop.

Alternative: gomobile bind as a library in the app process. Less to manage, but it needs a Go API redesign (the node is a CLI with its own `main`) and loses the crash isolation of a separate process. Can be revisited later.

### 3. Background playback: foreground service that keeps the WebView playing

Keep audio in the WebView (`<audio>` through the `audio` protocol). A Kotlin `MediaSessionService` started as a foreground service of type `mediaPlayback` keeps the process foreground while something plays. Its `MediaSession`:
- publishes the title, artist, artwork and position the frontend sends through the plugin;
- turns notification, lock-screen, headset and Bluetooth buttons into events the frontend already handles (play, pause, next, previous);
- handles audio focus and "becoming noisy" (headphones unplugged).

The service stops when playback is paused and the notification is dismissed.

Stage 2 findings (2026-12-20):
- Audio focus stays with the WebView. Chromium already requests focus for a playing `<audio>` and pauses it on loss (a call, another player). A second request from the service took focus away from the WebView and paused it, so the service requests none. Webamp does not watch the media element's own pause and play events, so `media-element-sync.ts` turns those external pauses and resumes into Webamp actions; the notification state follows from that.
- "Becoming noisy" is a broadcast receiver in the plugin that sends `pause` to the frontend.
- The session runs on a small `SimpleBasePlayer` stand-in that mirrors the WebView's state and forwards play, pause, next and previous. The service calls `addSession`, because nothing binds to it and Media3 shows no notification otherwise.
- While playing, the service holds a partial wake lock and a Wi-Fi lock so streaming survives the screen being off.
- Tauri's asset protocol on Android fails for Range requests that do not start at byte 0, so a local file stopped 30 to 70 seconds in. The cause is the WebView: for an intercepted request it skips `start` bytes of the returned body itself, so a body that already begins at `start` is too short. Local files on Android therefore go through the `goampaudio` scheme by path (app-private folders only), and on Android its 206 bodies begin at byte 0 of the resource.
- wry on Android aborts the process when a custom-protocol request gets no answer within 10 seconds. A `goampaudio` request for an uncached track waits for yt-dlp, and the runs share one Python interpreter, so under load it took longer and the app died. On Android the handler answers 504 after 8 seconds; the player skips that track, and the resolve and background download still finish.

Alternative: native playback with ExoPlayer, the WebView only as UI. More robust under Doze and on aggressive OEM ROMs, but it duplicates the player (queue, Webamp's equalizer, visualizer data) across two engines. Kept as a fallback if stage 2 testing shows the WebView being throttled (see Risks).

### 4. Phone layout and touch: one frontend, a mobile mode

`isMobile()` = Tauri `platform() === 'android'` (or a narrow viewport in the browser e2e build). In mobile mode:
- the existing pixel-snap zoom picks the largest whole factor that fits the main window into the screen width;
- Webamp windows are stacked (main, EQ, playlist) and dragging them is disabled;
- GOAMP skin windows (`retroPanel`) open full width over the player, one at a time, and the back gesture closes the top one (the plugin forwards back presses; the app consumes them only while a window is open);
- a touch shim translates `touchstart` / `touchmove` / `touchend` on `#webamp` into the matching mouse events, so sliders, EQ bands and list scrolling work without Webamp changes; a 500 ms long press sends `contextmenu`.

  Found in stage 1: Webamp 1.5 already handles touches on its sliders (the position, volume and balance `<input type="range">`s, the EQ bands' vertical slider) and on window frames, and Chrome turns a tap into a click. So the shim (`src/webamp/touch-shim.ts`) does not translate every touch into mouse events. It adds only what is missing: the 500 ms long press that sends `contextmenu`, stopping the touch on a window's `draggable` frame so the stacked layout cannot be dragged, and turning a vertical drag on the playlist's track list into wheel events (instead of moving the touched track).
- Stage 1 file opening: Android's picker returns `content://` URIs that neither `scan_directory` nor the asset protocol can open. "Open Files" reads the chosen files through the fs plugin and plays them from blob URLs, and "Open Folder" is hidden on the phone. Blob URLs do not survive a restart, so a restored session loses local tracks on Android until a later change copies them into app storage or keeps URI permissions.

Desktop-only features are already behind `cfg(desktop)` in Rust. The frontend hides their menu items and shortcuts by the same `isMobile()` check, in the menu and shortcut tables, not per feature.

### 5. Distribution and updates

- **CI**: a new `android` job in `release.yml` on `ubuntu-latest` sets up JDK 17, the Android SDK and NDK, the Rust Android targets and Go. It builds `goamp-node` for Android, runs `tauri android build --apk --target aarch64`, signs with the keystore from secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) and uploads `GOAMP_<version>_arm64.apk` plus `.sha256` to the same draft release.
- **versionCode** derives from the semver: `major*10000 + minor*100 + patch`, so every release installs over the previous one.
- **Update notice**: on Android, `UpdateNotification` skips the Tauri updater and asks the GitHub API for `releases/latest`. When the tag is newer, it shows the same skin window with "Download" opening the APK URL in the browser. There is no self-install, so no `REQUEST_INSTALL_PACKAGES` permission.

## Risks / Trade-offs

- [OEM battery savers (Xiaomi, Huawei, Samsung) kill or throttle background WebViews despite the foreground service] → test on at least one aggressive OEM in stage 2. If audio stutters or stops, switch to ExoPlayer (Decision 3 alternative). Offer a one-time hint to exclude GOAMP from battery optimization.
- [YouTube blocks or throttles mobile clients differently than desktop] → same yt-dlp, same update path as desktop. A failure there shows up on both platforms and is fixed by the same yt-dlp release.
- [APK size grows with Python (~20 MB) and the Go node (~15 MB per ABI)] → arm64-only release APK, x86_64 only in debug builds. Strip the Go binary (`-ldflags "-s -w"`).
- [Chaquopy's terms change, or its free license does not cover this use] → confirm the license from the official source before stage 2 starts (task 2.1). Fallback: BeeWare's Python Android support (BSD) with the same bridge.
- [The touch shim does not cover every Webamp control (for example the playlist's custom scrollbar or the EQ graph)] → e2e tests in a mobile viewport with touch emulation for every slider and list. Patch the controls that are missed one by one.
- [Running a P2P node on mobile data costs traffic and battery] → in stage 3 the node runs only while the app or the playback service is active, with a setting to pause P2P on metered networks.
- [Signing key loss would block updates for every installed copy] → the owner keeps an offline backup of the keystore. CI only has it as secrets.

## Migration Plan

Nothing changes for desktop users. Android ships as a new artifact on the release page from the first release where stage 3 is complete. Before that, stage 1–2 APKs are debug builds for testing, not attached to releases. Rollback: remove the `android` job from `release.yml`. Desktop artifacts are unaffected.

## Open Questions

- Minimum Android version: API 26 (8.0) is assumed. If Chaquopy's current version requires higher, raise it; the specs only fix "8.0 or newer" as the target, and raising it is a one-line Gradle change.
- Whether to also publish on F-Droid later. It needs reproducible builds and has its own policy on YouTube clients; it does not change this design.
