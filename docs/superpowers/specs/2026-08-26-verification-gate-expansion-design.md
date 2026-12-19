# Verification Gate Expansion — Design

**Status:** approved 2026-08-26 · Subproject 0 (Foundation) complete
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

A raw `grep -c '#\[tauri::command\]'` reports 113, not 108. Three of those
are the string appearing in comments in `verify/registration.rs`, and
`commands/window.rs` declares `cursor_position` and `window_send_to_back`
twice each behind `#[cfg(windows)]` / `#[cfg(not(windows))]` — two names,
four attributes. 113 − 3 − 2 = 108. `verify::registration` parses the tree
properly and is the authority; anyone re-counting by hand will land on 113
and should stop here rather than "correcting" the spec.

Ungated commands by what they depend on:

| Dependency | Count | Notes |
|---|---|---|
| Database only | ~59 | same pattern as the existing 14 |
| Go sidecar (`:7472`) | 15 | 10 account + 4 p2p + `sync_profile` |
| External HTTP | ~11 | five distinct hosts, see below |
| yt-dlp subprocess | 7 | four download, three metadata-only |
| Filesystem | 5 | radio cache, segments, genre lists |
| OS window / tray | 3 | `cursor_position`, `update_tray_tooltip`, `window_send_to_back` |

Counts are approximate and overlap: a command can hit both the database and
the network. What is exact, because it was counted by parsing signatures:

- **54** commands take a concrete `tauri::AppHandle` (`AppHandle<Wry>`) and
  will not compile under `MockRuntime` until made generic over
  `R: tauri::Runtime`.
- **10** are already generic — the edit has been applied before and is known
  to work.
- **46** take `State<Db>`, another managed state, or need no injection.

**Reclassification note.** The dependency split comes from reading
signatures and bodies, and it corrects two errors in the first estimate,
in both directions:

- The network column was *overstated*. `lastfm_get_auth_url` only reads an
  API key from the database and formats a string — it matched on the literal
  `https://` in its output, not on any request it makes.
- The sidecar column was *understated*, badly: the first pass called it one
  command (`sync_profile`). All ten `account_*`/`remote_*` commands hit
  `NODE_BASE = "http://127.0.0.1:7472"`, and all four `p2p_*` commands hit
  `http://localhost:{NODE_PORT}`. Fifteen commands, not one.

That second correction changes the plan, not just the table: the account
cycle is **entirely** sidecar-dependent — not one of its ten commands can be
gated before the sidecar stand exists. It is a consumer of the foundation,
not an independent cycle.

Each subsystem's own spec still draws the final boundary for its commands by
reading them.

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

Two facts from the measurement shape this order, and neither was visible
when it was chosen:

- **Playlists needs no genericization at all.** All twelve take
  `State<Db>`; none takes `AppHandle`. The first cycle can therefore start
  the moment the file split lands, without waiting on the 54-signature
  batch. Good: it makes the first cycle a cheap proof that the shape works.
- **Account cannot start until the sidecar stand exists.** All ten of its
  commands talk to `:7472` and none touches the database. It is not an
  independent cycle; it is the first real consumer of foundation item 3, and
  it should be scheduled after that item is proven, not merely after the
  foundation is declared done.

### Foundation contents

**1. Shared managed-state parity.**

Production registers `radio::RadioStreamState`, `node::NodeProcess` and —
on non-Android — `media_keys::MediaControlsState` on the builder, and
registers `Db` separately inside `db::init(app)` in the `setup` closure. The
mock app registers only `Db`.

**The failure mode is a runtime panic, not a compile error.** No command
takes `State<RadioStreamState>` as a parameter; six radio commands take
`AppHandle` and reach for the state inside the body:

```rust
pub async fn radio_play(app: tauri::AppHandle, station_json: String) -> Result<String, String> {
    let state = app.state::<RadioStreamState>();
```

`app.state::<T>()` panics when `T` was never managed. So an unmanaged state
does not stop the build — it kills the test process the moment the gate
invokes that command. Loud enough to catch, but it surfaces per-command at
runtime rather than once at compile time, and a command never added to the
gate hides the gap indefinitely. The same applies to `update_media_metadata`
and `update_media_playback` against `MediaControlsState`, which production
registers only on non-Android — the extracted function must carry that
`cfg` with it.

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

The 54 concrete-`AppHandle` commands become `AppHandle<R>`:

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
applied to 10 commands and is known to work. It is mechanical and belongs in
a small number of batched tasks — split by file, not one task per command.

**3. External-world stand.**

The surface is wider than one address. Measured: five distinct external
hosts, plus the sidecar duplicated across six call sites in two spellings.

| Host | Sites |
|---|---|
| `ws.audioscrobbler.com/2.0/` | `scrobble.rs`, `recommend.rs`, `track_features.rs` |
| `musicbrainz.org/ws/2` | `track_id.rs` |
| `api.listenbrainz.org/1` | `scrobble.rs` |
| `de1.api.radio-browser.info/json` | `radio.rs` |
| `github.com/.../yt-dlp.exe` | `youtube.rs` (binary download) |
| sidecar `:7472` | `youtube.rs` (`localhost`), `account.rs` (`127.0.0.1`), `p2p.rs`, `aggregator.rs`, `node_client.rs`, `node.rs` |

The sidecar row is a consolidation job before it is a stand job: one address
written six times, two of them disagreeing on `localhost` versus
`127.0.0.1`. Collapse it to a single accessor first, then make that one
accessor overridable. Doing it the other way round means six overrides that
can drift apart again.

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

Production behaviour is unchanged to the byte: no variable is set, so the
default is taken.

`src-tauri/src/http.rs` already holds one shared `reqwest::Client` that every
caller uses. It is tempting as a single injection point, but a client cannot
rewrite a host without middleware, so per-host base accessors stay the
cheaper mechanism. The plan should confirm that with a five-minute check
rather than assume it.

The stand is a plain `tokio` HTTP listener bound to port 0 — the kernel
assigns a free port — answering recorded bodies by request path. Roughly 60
lines *for the listener*; the six accessors and the sidecar consolidation are
the real cost of this item, and the plan must budget them separately. No new
dependency; `wiremock` would add one for less than it saves here.

Sidecar fixture bodies are captured once from a running `goamp-node` and
committed beside the golden files. Same principle as the golden responses:
recorded from the real thing, replayed cheaply.

**4. Filesystem helper.**

A per-test temporary directory, so radio's cache and segment writes never
touch the developer's home directory.

**5. File layout.**

`scenarios.rs` is 210 lines holding 4 scenarios; `golden.rs::cases()` holds
11 entries. When every cycle has landed that becomes roughly 20 scenarios
and about 100 entries. Split before the growth, not during it:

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
| `download_track`, `extract_audio`, `extract_audio_url`, `extract_audio_stream_url` | spawn `yt-dlp` and download a file; in the gate that is minutes of runtime and a ~30 MB download in CI |
| `cursor_position`, `window_send_to_back`, `update_tray_tooltip` | need a live OS window, which does not exist under `MockRuntime` — a structural limit, not laziness |

That is 101 of 108 gated, 7 declared out with a reason.

**Three commands sit between the two buckets.** `search_youtube`,
`import_playlist` and `youtube_get_playlist` also spawn `yt-dlp`, but only
to read metadata — no download, no minutes of runtime. The stated reason for
the download four does not cover them, so they belong inside the gate, and
the YouTube cycle owns the mechanism: a stub `yt-dlp` on `PATH` that prints
a recorded JSON payload. That is the same golden-file principle applied to a
subprocess instead of a socket, and it is cheaper than either downloading
the real binary in CI or declaring three more commands out.

The same rule applied to `main.ts`'s placeholder track applies here: if a
reason ever stops being true, it must go stale loudly rather than sit in the
README forever. For the download four the stub `PATH` trick could eventually
cover them too, and the YouTube spec must say whether it does. For the OS
three it cannot, until the gate runs a real Tauri runtime.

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

- `manage_shared_state` exists, both builders call it, and `radio_now_playing`
  — which calls `app.state::<RadioStreamState>()` — answers over IPC in the
  mock instead of panicking (or, if the extraction cannot compile, the parser
  guard is in place and the reason is recorded).
- All 54 concrete-`AppHandle` commands are generic; `cargo clippy -- -D warnings` is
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
