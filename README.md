# GOAMP

Winamp-style desktop music player powered by [Webamp](https://webamp.org) +
[Tauri](https://tauri.app) + a Go P2P sidecar. Streams YouTube, scans local
files, learns your taste, and pretends it's 1999.

![Tauri](https://img.shields.io/badge/tauri-v2-blue) ![CI](https://github.com/moffaty/goamp/actions/workflows/ci.yml/badge.svg)

## Features

- **Winamp UI** — the real thing, via the Webamp library
- **YouTube streaming** — `goampaudio://` protocol streams via yt-dlp,
  caches in the background for instant replay
- **Audius** — a third tab in Search: independent artists, full tracks, straight
  from its open API without a key or a download
- **Similar music after the queue** — an album or playlist plays to its end,
  then tracks like it follow. They come from the YouTube Mix of several of its
  tracks; GOAMP's own recommender steps in when YouTube has nothing. Off by
  default: the menu, or Settings → Audio output → "When the queue ends"
- **Per-track feedback** — `L` like, `D` dislike, `N` normal. Backed by
  `track_signals` so the mood engine learns
- **Local files** — scans folders, reads tags
- **Album import** — paste an album/set/playlist URL, get a playable tracklist
- **Charts** — "Your Top Tracks" over week / month / all time, plus a Community
  tab that sums in the taste profiles gossiped from peers
- **Download to disk** — save a track as a real, human-named file in Downloads
  instead of leaving it in the opaque cache
- **Your music**: pick genres and artists at the first start or in Settings; the radio starts from them, their new releases show up
- **Internet radio**, **playlists**, **scrobbling** (Last.fm / ListenBrainz)
- **P2P node** — Go-based libp2p sidecar for peer-based recommendations, taste
  gossip, and peer-to-peer transfer of tracks, on the local network and over the
  internet. Searching and sharing are **off by default**, each with a question of
  its own; Settings → Data has the list of what is shared and the upload speed.
  While nothing is shared, the node opens nothing to the network and looks for nobody
- **Modular architecture** — sources, renderers, features all plug in via
  `IFeature` / `ISource` / `IRenderer` interfaces

## Install

Grab a build for your OS from
[Releases](https://github.com/moffaty/goamp/releases/latest):

- Windows — `.msi` or `.exe`
- macOS — `.dmg` (Apple Silicon)
- Linux — `.deb` / `.AppImage`

Alpha builds are not code-signed yet, so the OS will warn on first launch:

- Windows SmartScreen — click **More info → Run anyway**
- macOS Gatekeeper — right-click the app and pick **Open**, or run
  `xattr -cr /Applications/GOAMP.app` if macOS says the app is damaged

## Keyboard shortcuts

| Key | Action |
|-----|--------|
| `L` | Like the playing track (positive autoplay signal) |
| `D` | Dislike — this track will never come back in autoplay |
| `N` | Normal — mark as rated, no opinion |
| `Ctrl+Y` | YouTube search |
| `Ctrl+I` | Internet radio |
| `Ctrl+G` | Genres |
| `Ctrl+E` | Recommendations |
| `Ctrl+P` | Playlists |
| `J` | Find a track in the queue |
| `Space` | Play or pause |
| `Z` `X` `C` `V` `B` | Previous, play, pause, stop, next |
| Arrows | Seek 5 s, volume |
| `S` / `R` | Shuffle / repeat |
| `L` / `D` / `N` | Like the playing track (adds it to Liked songs) / not for me / no opinion |
| `Ctrl+B` | Library: music folders on disk |
| `Ctrl+O` | Open folder |
| `Ctrl+Shift+O` | Open files |
| `Ctrl+M` | Visualizer (Butterchurn) |
| `Ctrl+Shift+M` | Visualizer presets |
| `Ctrl+L` | Lyrics |
| `Ctrl+S` | Skins |
| `Ctrl+,` | Settings |
| `Ctrl+D` | Settings: audio output |
| `Ctrl+Shift+L` | Settings: scrobbling |
| `Ctrl+Shift+Y` | Settings: YouTube |

On macOS use `Cmd` instead of `Ctrl`. Shortcuts match physical keys, so they
work on any keyboard layout.

The full menu opens from the button at the left of the player's title bar, or
by right-clicking anywhere on the player. Scrobbling, YouTube and audio output
share one Settings window with a tab each. The equalizer starts rolled up to
its title bar; unroll it once and GOAMP remembers.

ListenBrainz is free: paste your user token and it connects. Last.fm connects
with one button when a build carries GOAMP's own API key (the
`GOAMP_LASTFM_API_KEY` and `GOAMP_LASTFM_SECRET` repository secrets). Current
builds have none, because Last.fm API keys need a Last.fm Pro subscription; you
can add your own key under *Use your own API key*. Panels opened from it behave like
retro windows — draggable, remembered between runs, and collapsible to their
titlebar.

## Development

### Prerequisites

- Node 23 + pnpm 10
- Rust stable
- Go 1.25 (see `goamp-node/go.mod`)
- On Linux: `clang mold libayatana-appindicator3-dev libwebkit2gtk-4.1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libgtk-3-dev librsvg2-dev`

### Setup

```bash
pnpm install --frozen-lockfile
bash scripts/fetch-yt-dlp.sh x86_64-unknown-linux-gnu   # or aarch64-apple-darwin; needed once
make dev          # hot-reload Tauri dev mode, builds the Go sidecar first
```

### Build

```bash
make build        # current platform
make build-win    # cross-compile for Windows via cargo-xwin (Linux/WSL host)
```

`make build-win` copies all three binaries (`goamp.exe`, `goamp-node.exe`,
`yt-dlp.exe`) into `$(WIN_OUT)` and kills any running instances first.

### Android (work in progress)

The Android build is a prototype: local files and radio play, YouTube and
the P2P node are not there yet (openspec change `android-build`). The
toolchain, in WSL or Linux, without Android Studio:

```bash
sudo apt install openjdk-17-jdk-headless
export ANDROID_HOME=$HOME/Android/Sdk
mkdir -p $ANDROID_HOME/cmdline-tools && cd $ANDROID_HOME/cmdline-tools
curl -LO https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
python3 -c "import zipfile; zipfile.ZipFile('commandlinetools-linux-11076708_latest.zip').extractall('.')"
mv cmdline-tools latest && chmod +x latest/bin/*
export PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH
yes | sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-34" "platforms;android-36" \
  "build-tools;34.0.0" "build-tools;35.0.0" "ndk;28.2.13676358" \
  "emulator" "system-images;android-34;google_apis;x86_64"
export NDK_HOME=$ANDROID_HOME/ndk/28.2.13676358
rustup target add aarch64-linux-android x86_64-linux-android
```

Then, from the repo root:

```bash
pnpm tauri android build --debug --apk --target x86_64   # emulator APK
pnpm tauri android build --debug --apk --target aarch64  # phone APK
```

The APK lands in `src-tauri/gen/android/app/build/outputs/apk/`. Run it
through `pnpm tauri android build` (or `pnpm tauri android dev`), not
`node_modules/.bin/tauri`: the Gradle project calls back into the CLI the
way it was first started. A debug build needs about 5 GB of memory; limit
cargo with `CARGO_BUILD_JOBS=8` on a small WSL machine.

The emulator needs KVM. In WSL, give your user access to `/dev/kvm`
(`sudo usermod -aG kvm $USER`, then `wsl --shutdown`), create a device with
`avdmanager create avd -n goamp -k "system-images;android-34;google_apis;x86_64"`
and start it with `emulator -avd goamp`. Without KVM, run the emulator from
Android Studio on Windows and connect to it from WSL with
`adb connect <windows-host-ip>:5555`.

In a desktop browser, `localStorage.goamp_mobile = "1"` turns on the phone
layout for a quick look; `"0"` turns it off.

### Quality

```bash
pnpm lint        # TypeScript
pnpm test        # frontend unit tests
make test-node   # Go sidecar tests
make check       # full CI checks, including Rust and Playwright
```

On a fresh Linux or WSL checkout, prepare the Tauri sidecars before building or
running the full check:

```bash
bash scripts/fetch-yt-dlp.sh x86_64-unknown-linux-gnu
make node-sidecar
```

Develop on a branch and open a pull request against `master`. Lefthook runs
checks on commit and push. Before opening a PR, install Chromium with
`pnpm exec playwright install --with-deps chromium` on Linux or WSL and run
`make check`. PRs and pushes to `master` run the same target in GitHub Actions.

`make check` includes `make verify` — the verification gate. It runs part of
the app's Tauri commands (`GATE_COMMANDS`, `src-tauri/src/verify/harness.rs`)
through the real IPC path against a real SQLite database, then boots the real
frontend in headless Chromium (the vite **dev server**, not a built/minified
bundle — see "What this gate does not cover" below) and drives the core flows.
Screenshots and traces land in `e2e/artifacts/`.

`pnpm walk` is not a check: it leaves screenshots and a report of a new user's
first minutes for whoever reviews the product. See
[docs/agents/walkthrough.md](docs/agents/walkthrough.md).

Golden IPC responses — and the argument shape each command accepted, which the
L2 shim validates every `invoke()` call against — are regenerated by hand with
`make verify-golden`; CI never regenerates them, so a backend change that
alters a response, or a frontend change that alters an argument, surfaces as a
failed check rather than a silent update.

#### What this gate does not cover

- **Commands outside `GATE_COMMANDS`** rest only on the static registration
  guard (`verify::registration`): it proves every `#[tauri::command]` fn is
  actually wired into `lib.rs`'s handler, not that the command *works*. Radio
  (beyond `radio_now_playing`/`radio_list_cached`), moods (beyond
  `list_mood_channels`/`list_tag_weights`), YouTube,
  settings (beyond `feature_flags_list`), surveys, downloads, and P2P (beyond
  `p2p_choices`) are not
  invoked by anything in this gate.
- **Seven commands are permanently outside the gate.** `download_track`,
  `extract_audio`, `extract_audio_url` and `extract_audio_stream_url` spawn
  `yt-dlp` and download a file — minutes of runtime and a ~30 MB download in
  CI. `cursor_position`, `window_send_to_back` and `update_tray_tooltip` need
  a live OS window, which does not exist under `MockRuntime`. The first four
  could be brought in with a stub `yt-dlp` on `PATH`; the last three cannot,
  until the gate runs a real Tauri runtime.
- **The HTTP stand answers as recorded.** A contract change on MusicBrainz's
  side, or the sidecar's, is not caught — only our code drifting from what was
  recorded is. Same boundary as the golden response files.
- **The dev server, not the production bundle.** `playwright.config.ts` points
  at `vite --config vite.e2e.config.ts`, not a `vite build` artifact. No
  tree-shaking, minification, or production `import.meta.env` branches run
  under L2. `make check` still runs `build-check` (`pnpm build`), so the build
  is *compiled*, just never *executed* by this gate.
- **Two scenarios the original spec named but this branch does not
  implement:** stop resetting playback position, and the panel titlebar
  collapsing to a windowshade and expanding back. (Autoplay: the L/D/N
  feedback keys and dislikes are in `e2e/tests/autoplay.spec.ts`, similar
  music following an album in `e2e/tests/autoplay-album.spec.ts`.)

### Project layout

```
src/
  core/               IRenderer / ISource / IFeature, EventBus, GoampCore
  renderers/webamp/   Webamp wrapped as an IRenderer
  sources/            LocalSource, YouTubeSource (and friends)
  features/           autoplay/, scrobble/, history/, p2p/, ...
src-tauri/
  src/                Rust commands, db, audio_protocol, ...
goamp-node/           Go P2P sidecar (libp2p, mDNS, GossipSub)
```

## Optional env vars

| Var | Purpose |
|-----|---------|
| `GOAMP_SENTRY_DSN` | Sentry DSN for crash reports, set at *build* time. Unset = no crash reports. |

## Privacy

GOAMP sends usage statistics to Aptabase: which features are used and which
errors happen, without track names, searches, playlist names or file paths.
Turn it off in Settings → Data.

Nothing goes to other GOAMP users until you allow it there. These are separate
switches, all off by default:

- **Searching over the internet.** Others see your IP address, the permanent
  number of your GOAMP and the songs you look for: by the button and when you
  import a playlist.
- **Searching while playing.** The same for every YouTube track you play.
- **Sharing tracks** on the local network or with everybody. Only the list in
  "What is shared" is given away; downloads join it, tracks that came from the
  network do not. Anybody can check whether you have a song they know.
- **Sharing your taste** (liked and most played tracks, with names), on the
  local network only.

## License

MIT — see `LICENSE`. The catalogue of genres and artists in `catalog/` has its
own licence, CC BY-NC-SA 3.0 — see `catalog/README.md`.
