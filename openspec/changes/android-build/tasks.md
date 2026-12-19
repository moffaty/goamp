## 1. Stage 1: prototype APK (local files and radio, no YouTube or P2P)

- [ ] 1.1 Install JDK 17, Android SDK (platform 34, build-tools), NDK and the Rust targets `aarch64-linux-android` and `x86_64-linux-android` in WSL, document the steps in README, and verify `pnpm tauri info` lists the Android toolchain
- [ ] 1.2 Run `pnpm tauri android init`, commit `src-tauri/gen/android` (minSdk 26), and verify `pnpm tauri android build --debug --apk --target x86_64` produces an APK
- [ ] 1.3 Make the crate build for Android: put sidecar spawning (`yt-dlp`, `goamp-node`), `ytdlp_update`, the updater plugin and the process plugin behind `cfg(desktop)`, return a clear "not available on Android yet" error from YouTube commands, and verify `cargo check --target aarch64-linux-android` and the desktop `make check` both pass
- [ ] 1.4 Start the APK in an emulator and verify the player renders with the default skin, a radio station plays through the `audio` protocol, and local tracks added from the system file picker play (spec: android-app "Opening music on the phone")
- [ ] 1.5 Add `isMobile()` and the phone layout: whole-factor zoom to screen width, stacked Webamp windows, no window drag. Verify with a Playwright test in a 412×915 touch viewport that the main window spans the width and the windows don't overlap
- [ ] 1.6 Make GOAMP skin windows open full width one at a time in mobile mode, with the back gesture closing the top one. Verify with a unit test for the window stack and in the emulator that back closes search, then backgrounds the app
- [ ] 1.7 Add the touch shim on `#webamp` (drag → mouse events, 500 ms long press → contextmenu). Verify with Playwright touch tests for the seek, volume and EQ sliders, playlist scrolling and the long-press GOAMP menu
- [ ] 1.8 Hide desktop-only menu items and shortcuts in mobile mode (open folder by drop, click-through, desktop updater). Verify with a unit test of the menu table for `isMobile() === true`

## 2. Stage 2: YouTube source and background playback

- [ ] 2.1 Confirm Chaquopy's license and terms for an MIT project from its official repository and site, and record the result in design.md. If it doesn't fit, switch the plan to BeeWare Python Android support before going on
- [ ] 2.2 Add Chaquopy to the Gradle project with yt-dlp bundled as a Python package, and a Kotlin bridge in a Tauri mobile plugin that runs yt-dlp with given arguments and returns stdout, stderr and the exit code. Verify an instrumented test runs `--version` and a `ytsearch1:` query in the emulator
- [ ] 2.3 On Android, route `exec_ytdlp` in `commands/youtube.rs` through the plugin instead of spawning a process. Verify search, a stream URL, album import and autoplay resolution work in the emulator with the same JSON shape (the verify-gate golden recordings stay unchanged)
- [ ] 2.4 Add the Android flavor of yt-dlp updates: download the zipapp, check it against `SHA2-256SUMS`, put it first on the Python path, daily check and retry on outdated errors shared with desktop. Verify with Rust unit tests for path selection and a tampered-file test (spec: android-streaming-source "Tampered download")
- [ ] 2.5 Store downloads in app-specific storage and show them in the library, with an explicit "Export to Music" action. Verify a downloaded track plays in airplane mode
- [ ] 2.6 Add a foreground `MediaSessionService` (type `mediaPlayback`) started on play and stopped on pause plus notification dismiss, and the plugin commands to update title, artist, artwork and position. Verify the notification shows the current track and updates on track change
- [ ] 2.7 Wire notification, lock-screen, headset and Bluetooth buttons, audio focus and becoming-noisy to the player events. Verify on a device: pause from the notification, headphones unplug pauses, a call pauses and resumes
- [ ] 2.8 Test 30 minutes of background playback with the screen off on the emulator and on one real phone with aggressive battery management (Xiaomi or Samsung), with autoplay crossing several tracks. Record the result. If playback stops or stutters, open a follow-up to move playback to ExoPlayer (design Decision 3)

## 3. Stage 3: P2P node, CI and signed APK

- [ ] 3.1 Cross-compile `goamp-node` for `android/arm64` and `android/amd64` with the NDK toolchain, stripped, as `jniLibs/<abi>/libgoamp_node.so` with `extractNativeLibs=true`. Verify `file` reports an Android ELF and the APK contains it
- [ ] 3.2 Start the node from `nativeLibraryDir` in `node.rs` on Android, stop it on exit and when the playback service stops. Verify in the emulator that peers connect and recommendations and charts load
- [ ] 3.3 Run the node only while the app or the playback service is active, and add a "Pause P2P on mobile data" setting. Verify the node stops on a metered network when the setting is on
- [ ] 3.4 Create the release keystore (owner), store it and its passwords as GitHub secrets, and keep an offline backup. Verify `gh secret list` shows the four `ANDROID_*` secrets
- [ ] 3.5 Add the `android` job to `release.yml`: toolchains, Go node build, `tauri android build --apk --target aarch64`, signing, versionCode from semver, upload of `GOAMP_<version>_arm64.apk` and `.sha256` to the draft release. Verify on a test tag that the draft release contains both files and the APK installs over the previous one
- [ ] 3.6 Add the Android update notice: GitHub `releases/latest` check on start and at most daily, skin window with "Download" opening the APK URL, drafts and pre-releases ignored. Verify with unit tests for newer, same and failed-check cases (spec: android-distribution)
- [ ] 3.7 End-to-end check on a real phone with a release APK: install, search and play from YouTube, background playback with the screen off, P2P recommendations, update notice from the previous release. Record the results in the PR
