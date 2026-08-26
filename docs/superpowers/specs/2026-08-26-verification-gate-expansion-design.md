# Verification Gate Expansion — Design

**Status:** approved 2026-08-26
**Predecessor:** `docs/superpowers/specs/2026-08-23-verification-harness-design.md`

## Problem

The verification gate covers 14 of the app's 108 Tauri commands. The other 94
rest only on `verify::registration`, a static guard proving each
`#[tauri::command]` function is wired into `lib.rs`'s handler — not that it
works. Radio, scrobbling, playlists, YouTube, account, surveys, downloads and
P2P are never invoked by the gate.

That gap is not theoretical. The gate's first run found six commands the
frontend called that the backend never had (`list_moods`, `create_mood`,
`delete_mood`, `list_tag_weights`, `delete_tag_weight`,
`get_track_features`) — a whole feature that had never worked in any real
launch, invisible to 538 passing tests because the frontend swallowed the
failure in `.catch(() => {})`. Every uncovered subsystem can hold the same
class of defect.

## Goal

Bring 101 of 108 commands under the gate, and prove two to three real flows
per subsystem, without making the gate slow, flaky, or falsely green.

## Non-Goals

Carried forward from the predecessor spec, unchanged and still binding:

**This does not guarantee the application works.** The gate proves commands
are reachable, pins their response and argument shapes, and exercises a
handful of flows. It does not prove correctness on edge inputs, under
concurrency, in the real Tauri runtime, or in the production bundle. No
amount of expansion changes that. "101 of 108 covered" must never be read as
"101 commands are tested".

## Current State

Measured 2026-08-26 against `master` at `917c759`:

| | Count |
|---|---|
| `#[tauri::command]` functions declared | 108 |
| In `GATE_COMMANDS` | 14 |
| Ungated | 94 |

Ungated commands by what they depend on:

| Dependency | Count | Notes |
|---|---|---|
| Database only | 74 | same pattern as the existing 14 |
| Network | 11 | see reclassification note below |
| Filesystem | 5 | radio cache, segments, genre lists |
| OS window | 3 | `cursor_position`, `update_tray_tooltip`, `window_send_to_back` |
| Go sidecar | 1 | `sync_profile` |

Of the 74 database-only commands, 41 take `tauri::AppHandle` — a concrete
`AppHandle<Wry>` — and cannot compile under `MockRuntime` until their
signature is made generic over `R: tauri::Runtime`. The other 33 take `State<Db>`,
another managed state, or need no injection.

**Reclassification note.** The dependency table above comes from a crude
body scan and overstates the network column. `lastfm_get_auth_url`, for
example, only reads an API key from the database and formats a string — it
matches on the literal `https://` in its output, not on any request it
makes. Each subsystem's own spec draws the real boundary for its commands
by reading them; this table is a starting estimate, not the contract.

## Coverage Definition

Two tiers. Every gated command gets the first; selected flows get the second.

### Contract

One entry in the golden recorder per command: the command name plus a real
argument payload. The gate invokes it over the real IPC path against a real
SQLite database, records the response to `e2e/golden/<cmd>.json` and the
accepted argument shape to `e2e/golden/args/<cmd>.json`.

Catches: a renamed command, a drifted response shape, a renamed or retyped
frontend argument.

Does not catch: whether the feature works. A contract calls the command once
with one argument. It proves reachability and pins shape — nothing about
edge inputs.

### Scenario

Two to three per subsystem. A test in `verify/scenarios/` that runs a
sequence of commands and asserts an observable consequence. For playlists:
create, add a track, read back, assert the track is present at the right
position.

This tier is what found the mood defect. A contract would have passed it.

### Where each tier lives

L2 (Playwright) is added only where a real UI flow exists — playlists,
radio, search. Scrobbling, surveys and P2P run in the background; their
observable consequence is in the database, not on screen, and an L1 scenario
covers them. No UI test is written for symmetry alone.

## Architecture

### Decomposition

The work is one foundation plus a sequence of independent subsystem cycles.
Each cycle is its own spec, plan and branch, produces a working and
verifiable increase in coverage, and merges on its own. Work can stop after
any cycle.

Five subsystems are large enough to name a cycle each. The remainder —
survey (4), mood (6), recommend (6) and p2p — are small; how they group into
cycles is decided when the fifth cycle lands, not guessed now.

**Subproject 0 — Foundation.** Nothing else moves until this lands.

**Then, in risk order:** playlists (12) → scrobble (13) → radio (16) →
account (10) → youtube (12) → the remainder (survey, mood, recommend, p2p).

Risk order means: where the gate has already found defects, or where the
frontend swallows errors in `.catch()`.

### Foundation contents

**1. Shared managed-state parity.**

Production registers `radio::RadioStreamState`, `node::NodeProcess` and —
on non-Android — `media_keys::MediaControlsState` on the builder, and
registers `Db` separately inside `db::init(app)` in the `setup` closure. The
mock app registers only `Db`. Half of radio's commands take
`State<RadioStreamState>` and will not compile in the mock as it stands.

Extract the three builder-registered states into one function both builders
call:

```rust
pub fn manage_shared_state<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
) -> tauri::Builder<R>
```

`run()` calls it; `mock_app()` calls it and adds its own in-memory `Db`.
Parity then holds by construction — there is nothing to drift.

`Db` stays separate and is the single documented difference: production
opens a file under the app data directory, the mock opens `test_db()`
in memory. That difference is deliberate and must stay disclosed.

**Risk and fallback.** A previous attempt to extract *command* registration
into a generic function failed with 65 compile errors, because
`tauri::AppHandle` is a concrete `AppHandle<Wry>` and 61 commands take it.
State registration is a different shape — `Builder::manage` is already
generic over `R` — so the risk is lower, but it is not zero. The plan's
first task proves this compiles before anything depends on it. If it does
not, the fallback is a parser guard in the style of `verify::registration`:
read the `.manage(` calls out of `lib.rs` and `harness.rs` and require the
type sets to match, with `Db`'s two registration sites named explicitly as
known exceptions. The fallback detects drift instead of preventing it,
which is strictly worse, so it is used only if the extraction genuinely
cannot compile.

**2. Batch signature genericization.**

The 41 `AppHandle` commands become `AppHandle<R>`:

```rust
// before
pub fn get_playlist_tracks(app: tauri::AppHandle, id: String) -> Result<Vec<Track>, String>
// after
pub fn get_playlist_tracks<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    id: String,
) -> Result<Vec<Track>, String>
```

Signature only; bodies are untouched. This exact edit has already been
applied to 15 commands. It is mechanical and belongs in one batched task,
not 41.

**3. External-world stand.**

Hardcoded base addresses become environment-readable, with today's value as
the default:

```rust
// before
const MB_API_URL: &str = "https://musicbrainz.org/ws/2";
// after
fn mb_api_url() -> String {
    std::env::var("GOAMP_MB_API_URL")
        .unwrap_or_else(|_| "https://musicbrainz.org/ws/2".into())
}
```

Same for the sidecar port (`NODE_PORT = 7472`). Production behaviour is
unchanged to the byte: no variable is set, so the default is taken.

The stand is a plain `tokio` HTTP listener bound to port 0 — the kernel
assigns a free port — answering recorded bodies by request path. Roughly 60
lines, no new dependency; `wiremock` would add a dependency for less than it
saves here.

Sidecar fixture bodies are captured once from a running `goamp-node` and
committed beside the golden files. Same principle as the golden responses:
recorded from the real thing, replayed cheaply.

**4. Filesystem helper.**

A per-test temporary directory, so radio's cache and segment writes never
touch the developer's home directory.

**5. File layout.**

`scenarios.rs` is 210 lines holding 4 scenarios; `golden.rs::cases()` holds
11 entries. After eight cycles that becomes roughly 20 scenarios and
about 100 entries. Split before the growth, not during it:

```
verify/scenarios/mod.rs        shared seed helpers
verify/scenarios/charts.rs     the existing 4 move here
verify/scenarios/playlists.rs  one file per subsystem
verify/golden/mod.rs           the recorder
verify/golden/cases.rs         cases() assembled from per-subsystem lists
```

Moving the existing four is part of the foundation, so the first subsystem
lands in a finished shape instead of reshaping someone else's file.

## Boundaries

Declared outside the gate, with the reason recorded in README:

| Commands | Reason |
|---|---|
| `download_track`, `extract_audio`, `extract_audio_url`, `extract_audio_stream_url` | spawn `yt-dlp` as a subprocess and download a file; in the gate that is minutes of runtime and a ~30 MB download in CI |
| `cursor_position`, `window_send_to_back`, `update_tray_tooltip` | need a live OS window, which does not exist under `MockRuntime` — a structural limit, not laziness |

That is 101 of 108 gated, 7 declared out with a reason.

The same rule applied to `main.ts`'s placeholder track applies here: if a
reason ever stops being true, it must go stale loudly rather than sit in the
README forever. For the yt-dlp four this is achievable — a fixed local file
instead of a network fetch — and the subsystem spec for YouTube must say so.
For the OS three it is not, until the gate runs a real Tauri runtime.

**What the stand does not give.** It answers as recorded. A contract change
on MusicBrainz's side, or the sidecar's, is not caught — only our code
drifting from what was recorded is. That is the same boundary the golden
files already have, and it belongs in README beside them.

## Guarding Against a Vacuously Green Gate

This is the expansion's central risk. It has already bitten twice: the
charts period test was simultaneously racy and vacuous, and the whole L2
layer spent a day grading a stale dev server as green. Going from 14
commands to 101 scales the cost of that mistake linearly.

Three structural guards, all in the foundation:

**1. State parity by construction** (above). Production adds a state, the
mock cannot silently lag.

**2. No network leak on L1.** If the environment override does not take
effect, a test reaches the real MusicBrainz and may well pass — falsely
green, indistinguishable from a real pass. So the stand is not optional: a
test that needs it fails when the variable is unset. That behaviour is
itself verified by a negative test that unsets the variable and requires the
failure. Same principle as the `network-lockdown` fixture on L2.

**3. Every scenario must be able to fail.** Each new scenario ships with a
demonstrated falsification in its own commit message: break one line of
production code, watch the test go red, restore the line. A scenario without
one is not accepted. This is exactly what exposed the vacuous period test.

## Runtime Budget

L1 currently runs 14 commands in 0.4s — in-process, no browser, no network.
Adding 87 contracts and roughly 20 scenarios puts it in the low seconds.

L2 grows only where a UI flow exists: playlists, radio, search — an
estimated 6 to 8 tests on top of today's 16, taking it from 27s to about
45s.

`make check` stays in minutes, not tens of minutes. If any single cycle
pushes L2 past roughly 90s, that cycle's spec must say what it is trading
for the time.

Golden files are regenerated by hand via `make verify-golden`; CI never
regenerates them. The rule already holds and simply extends to the new
entries.

## Definition of Done — Foundation

- `manage_shared_state` exists, both builders call it, and a radio command
  taking `State<RadioStreamState>` answers over IPC in the mock (or, if the
  extraction cannot compile, the parser guard is in place and the reason is
  recorded).
- All 41 `AppHandle` commands are generic; `cargo clippy -- -D warnings` is
  clean.
- The HTTP stand serves a recorded body to a command through an environment
  override, and the negative test proves an unset variable fails rather than
  reaching the network.
- The temporary-directory helper is used by at least one filesystem command
  test.
- `verify/scenarios/` and `verify/golden/` are split as described; the
  existing 4 scenarios and 11 contracts pass unchanged from their new homes.
- `make check` is green and the gate's own counts in README are updated.

Each subsystem cycle then defines its own done in its own spec.
