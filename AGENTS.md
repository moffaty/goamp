# GOAMP for agents

A Winamp-style desktop player: Webamp UI (TypeScript, `src/`) inside Tauri
(Rust, `src-tauri/`), a Go P2P sidecar (`goamp-node/`) and yt-dlp.
[README.md](README.md) has features, shortcuts, setup and project layout.

## Commands

| What | Command | Time |
|---|---|---|
| Types | `pnpm lint` | 6 s |
| Unit tests | `pnpm test` | 10 s |
| UI in a real browser, backend replaced | `pnpm e2e` | 1–2 min |
| Rust tests | `cargo test --manifest-path src-tauri/Cargo.toml` | 1–2 min |
| Everything CI runs | `make check` | long |
| Walk the product like a new user | `pnpm walk` | 1–2 min |

Rust, TypeScript and e2e checks do not depend on each other: run them at the
same time.

## Rules that are easy to break

- **Text:** every string a user sees goes through `t("English text")`, with a
  Russian entry in `src/i18n/ru.ts`. Russian addresses the user as «вы».
- **Errors:** never show a raw error or swallow one. `errorReason()` in
  `src/lib/errors.ts` turns it into words, `showLoadError()` puts it in a window
  with "Try again", `showStatus()` says it on screen when no window is open.
- **Privacy:** statistics carry counts and kinds only (`ALLOWED` in
  `src/lib/analytics.ts`). Anything sent to other users needs a switch that is
  off by default and checked in Rust.
- **Windows:** new ones use `retroPanel()` / `skinPanel()`, which give the skin
  frame, snapping and a free spot. They should fit beside the player at
  1280x800, so at most 500 px wide.
- **Questions:** `askText()` / `askYes()` from `src/webamp/ask.ts`, never
  `prompt()` or `confirm()`: they do nothing on macOS.
- **Tauri commands:** register each in `src-tauri/src/lib.rs`. A command the UI
  calls at startup also needs an answer in `e2e/shim/tauri.ts`.
- **No dead switches:** a setting ships together with the code that reads it.

## Before a release or after a UI change

Follow [docs/agents/walkthrough.md](docs/agents/walkthrough.md).

## Leave to a person

Merging, tags, publishing a release, signing keys and accounts.
