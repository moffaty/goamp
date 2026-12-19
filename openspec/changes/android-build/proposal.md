## Why

GOAMP ships only for Windows, macOS and Linux, but most listening happens on phones. The Rust side already has the hooks for a mobile build (`mobile_entry_point`, desktop-only code behind `cfg(desktop)`, media keys left out on Android), yet there is no Android project, no CI job and no APK. The two things that make GOAMP useful, YouTube search and the P2P node, are sidecar binaries that Tauri cannot run on Android, and the Webamp UI assumes a mouse and a desktop.

## What Changes

- An Android project for the existing Tauri app (`src-tauri/gen/android`), built as a debug APK locally and a signed release APK in CI, arm64 first.
- A phone layout: the player fills the screen width, GOAMP windows open one at a time over it, and taps and drags work on Webamp's buttons and sliders. The desktop layout does not change.
- Playback keeps going with the screen off or the app in the background, with a media notification and lock-screen controls.
- YouTube and SoundCloud search and playback on Android without the yt-dlp sidecar binary, through an extractor that runs in-process.
- The P2P node (`goamp-node`) built for Android and started by the app, so taste gossip, recommendations and charts work as on desktop.
- Desktop-only features are hidden on Android instead of failing: click-through window, global media keys, Tauri updater, folder drag-and-drop.
- Updates on Android: the app checks the latest GitHub release and offers to download the new APK. Distribution is APK on GitHub Releases. Google Play is out of scope, because its policy does not allow apps that download from YouTube.
- Done in three stages, each one shippable on its own: (1) prototype APK with local files and radio, (2) YouTube source and background playback, (3) P2P node, CI and a signed APK attached to releases.

## Capabilities

### New Capabilities
- `android-app`: the Android build of GOAMP: what runs, the phone layout and touch input, and which desktop features are hidden.
- `android-background-playback`: playback that survives the app going to the background or the screen turning off, with a media notification and lock-screen controls.
- `android-streaming-source`: YouTube and SoundCloud search and playback on Android without a sidecar binary, kept current like the desktop yt-dlp.
- `android-distribution`: signed APK in GitHub releases and the in-app "new version" check on Android.

### Modified Capabilities
(none: desktop behavior does not change)

## Impact

- **New**: `src-tauri/gen/android` (Gradle project, Kotlin for the playback service and the extractor bridge), a Tauri mobile plugin for media session and service control, an Android job in `.github/workflows/release.yml`.
- **Rust**: more `cfg(desktop)` / `cfg(target_os = "android")` splits in `lib.rs`, `commands/youtube.rs` (a source that does not spawn yt-dlp), `node.rs` (start the node from the APK's native library dir), `ytdlp_update.rs` (desktop only).
- **Frontend**: a phone layout and touch shim for Webamp (`src/webamp/`), an Android flavor of the update notice, hiding desktop-only menu items.
- **Go**: `goamp-node` cross-compiled for `android/arm64` (and `android/amd64` for the emulator).
- **Tooling**: Android SDK, NDK and JDK 17 in WSL and CI; Rust targets `aarch64-linux-android` and `x86_64-linux-android`.
- **Secrets**: an APK signing keystore, created by the owner and stored as GitHub secrets.
- **Licensing**: the in-process extractor must be compatible with the MIT license, or the Android build has to be licensed separately. This is decided in design.md.
