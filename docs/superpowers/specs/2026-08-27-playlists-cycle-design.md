# Playlists Cycle — Design

**Status:** approved 2026-08-27 · complete
**Parent spec:** `docs/superpowers/specs/2026-08-26-verification-gate-expansion-design.md`
**Depends on:** Subproject 0 (Foundation), merged to master as `1a6c7f8`

## Problem

The gate covers 16 of the app's 108 Tauri commands. Playlists is the first
subsystem cycle in the parent spec's risk order, and 10 of its 12 commands are
ungated: `create_playlist`, `get_playlist_tracks`, `add_track_to_playlist`,
`remove_track_from_playlist`, `delete_playlist`, `save_session`,
`rename_track`, `list_genres`, `get_tracks_by_genre`, `update_track_source`.
Only `list_playlists` and `load_session` are gated, both as contracts.

Playlists leads the order because the gate has already found defects in this
class of code and because the frontend swallows errors here in `.catch()` — the
same shape as the mood-tabs defect, where six commands the frontend called had
never existed in the backend and 538 passing tests said nothing.

## Goal

Bring all 12 playlist commands under the gate: 16 → 26 gated commands. Prove
four real flows behaviourally, and one through the UI.

## Non-Goals

Carried forward from the parent spec, unchanged and still binding:

**This does not guarantee playlists work.** The gate proves commands are
reachable, pins their response and argument shapes, and exercises four flows.
It does not prove correctness on edge inputs, under concurrency, in the real
Tauri runtime, or in the production bundle. "26 of 108 covered" must never be
read as "26 commands are tested".

Two further non-goals specific to this cycle:

- **The duplicated frontend call path is not unified here.** Panels call
  `src/lib/tauri-ipc.ts` directly while the Feature layer goes through
  `src/services/PlaylistService.ts`. Both are live. Collapsing them is an
  application refactor; this cycle's job is to notice when they disagree, not
  to fix why there are two.
- **No playlist command is made runtime-generic.** All 12 take `State<Db>`
  already — the foundation's genericization pass did not need to touch this
  file, and nothing here does either.

## Current State

Measured 2026-08-27 against `master` at `1a6c7f8`:

| | Count |
|---|---|
| Playlist commands declared (`src-tauri/src/commands/playlists.rs`) | 12 |
| Already gated | 2 |
| Ungated | 10 |
| Requiring genericization | 0 |
| Requiring the HTTP stand | 0 |

Playlists is the cheapest possible first cycle: no signature work, no network,
no filesystem. Everything it needs, the foundation already provides.

## Coverage

### Contracts — all 12 commands

Six commands return a meaningful read response and get a golden response file:
`create_playlist`, `add_track_to_playlist`, `get_playlist_tracks`,
`list_genres`, `get_tracks_by_genre`, and the already-gated `list_playlists`.
`add_track_to_playlist` belongs here despite reading like a write — it returns
`Result<PlaylistTrack, String>`, and that response carries a uuid `id` and a
position worth pinning.

Five return `Result<(), String>` and carry nothing to pin. They go in
`write_command_cases()`, which records the argument shape only:
`remove_track_from_playlist`, `delete_playlist`, `save_session`,
`rename_track`, `update_track_source`.

`load_session` keeps its existing contract unchanged. Six plus five plus
`load_session` is the full twelve.

Every one of the twelve gets an argument-shape file either way — that is what
`cases()` and `write_command_cases()` have in common.

### The golden-stability problem

**This is the cycle's one real obstacle, and it is not confined to playlist
files.**

`create_playlist` builds its response from `uuid::Uuid::new_v4()` and
`SystemTime::now()`:

```rust
let id = uuid::Uuid::new_v4().to_string();
let now = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .unwrap()
    .as_secs() as i64;
```

So `Playlist { id, name, created_at, updated_at, track_count }` differs on
every run. `PlaylistTrack` carries a uuid `id` too, which puts
`add_track_to_playlist` and `get_playlist_tracks` in the same position. A
golden file cannot be byte-stable against any of them.

The existing `list_playlists` golden survives today only by accident: the
recorder's seed creates no playlists, so it records `[]`. **The moment this
cycle seeds a playlist, that golden breaks** — and `normalize()` will not save
it, because it pins only `generated_at`, only at the top level of an object,
and `list_playlists` returns an array it does not descend into at all.

The fix belongs in `verify/golden/mod.rs`, not in a playlist file: extend
`normalize()` to walk objects and arrays recursively and replace the volatile
keys — `id`, `created_at`, `updated_at`, alongside the existing `generated_at`
— with fixed sentinels.

**What that deliberately gives up.** Replacing every `id` with one sentinel
means a golden can no longer see that two tracks received *different* ids. That
is acceptable because it is exactly the split the parent spec defines: a
contract pins shape, a scenario proves behaviour. Distinctness of ids is
asserted by the "create and order" scenario below, where it belongs. A golden
that tried to carry it would be pinning the wall clock and a random number
generator, which is how a suite becomes flaky rather than how it becomes
thorough.

### Scenarios — four

The parent spec budgets "two to three per subsystem". This cycle runs four, by
explicit decision rather than drift. All four are pure database work with no
fixtures, and L1 currently runs 16 tests in 0.04s, so the cost is invisible.
Recorded here so the next cycle takes three as the norm and treats four as the
exception it was.

1. **Create and order.** `create_playlist` → `add_track_to_playlist` twice →
   `get_playlist_tracks` returns both tracks, at the right positions, with
   distinct ids. The parent spec names this scenario itself.
2. **Delete cascades.** `create_playlist` → `add_track_to_playlist` →
   `delete_playlist` → `list_playlists` no longer carries it and the playlist's
   tracks are gone with it. Catches a delete that leaves orphaned rows — a
   defect a single-call contract cannot see.
3. **Session round-trip.** `save_session(tracks)` → `load_session` returns the
   same tracks in the same order. This is Webamp's playlist persistence,
   distinct from named playlists. `load_session` has a contract already, but
   nothing proves the round trip.
4. **Genre filtering.** Seed tracks across two genres → `list_genres` returns
   both → `get_tracks_by_genre` returns only the matching ones. Three commands
   in one flow, and filtering fails silently when it fails.

Each ships with a demonstrated falsification in its own commit message, per the
parent spec's guard 3.

### L2 — one test

`e2e/tests/playlists.spec.ts`: open the panel from the context menu's
"Playlists" item, create a playlist, see it appear in `#pl-list`.

The panel's hooks are stable and already exist — `#pl-list`, `#pl-tracks`,
`#pl-new-btn`, `#pl-status` (`src/playlists/PlaylistPanel.ts`) — and the panel
opens through the same `#goamp-context-menu` path `panels.spec.ts` already
uses for Charts.

**One hazard, named in advance.** `promptNewPlaylist` calls the native
`prompt()`. Playwright must register a dialog handler before the click, or the
test hangs rather than failing. This is the kind of detail that turns into an
afternoon if it is discovered during implementation instead of before it.

This test earns its place for the same reason the mood-tabs test did: the UI
layer is where the frontend calls a command the backend does not have, and
`PlaylistPanel.ts` wraps its failures in `trackError(...)` inside a `catch`,
which is exactly the swallow that hid the last defect.

## Cross-Path Argument Verification

Playlist commands have two live frontend call paths:

| Path | Callers |
|---|---|
| `src/services/PlaylistService.ts` | the Feature layer |
| `src/lib/tauri-ipc.ts` | `PlaylistPanel.ts`, `GenrePanel.ts` |

Both spell the same camelCase arguments by hand. Three mechanisms cover this,
and they catch different things:

1. **Argument goldens** are recorded from the Rust side — a payload the backend
   provably accepts. They anchor the shape to the real signature.
2. **The L2 shim** validates every incoming `invoke()` against that recorded
   shape. But only for paths an L2 test actually drives; a panel no test opens
   is checked by nothing.
3. **A vitest cross-path test** closes that gap: for each of the 12 commands,
   call both wrappers with the same input, capture the `(command, args)` pair
   each emits, and require them to match.

The third is roughly forty lines. `PlaylistService` takes an injectable
transport and `tauri-ipc.ts`'s `invoke` import is mockable; the repo's existing
feature tests already establish the mock-transport pattern.

**What the cross-path test cannot do:** it compares the two paths to each
other, not to the backend. If both drift from Rust identically, it stays green.
Only the argument golden catches that, which is why all three mechanisms are
kept rather than one.

## Boundaries

Nothing in this cycle is declared outside the gate. All 12 commands are
covered.

Two limits worth stating so they are not mistaken for coverage:

- **The goldens pin normalised responses.** After the `normalize()` extension,
  a change to how ids or timestamps are *generated* is invisible to a golden by
  construction. Behavioural assertions live in the scenarios.
- **L2 runs against the golden shim, not a real backend.** The playlist L2 test
  proves the UI calls the right command with the right arguments and renders
  the recorded reply. It does not prove the real backend would answer the same
  way; that is the contract's job, on L1.

## Runtime Budget

L1 adds 10 contracts and 4 scenarios to 16 tests currently running in 0.04s.
Expected to stay well under the parent spec's "low seconds".

L2 adds one test to today's 16, which run in about 22s. One panel test costs a
couple of seconds — comfortably inside the parent spec's 90s ceiling.

## Definition of Done

- All 12 playlist commands appear in `GATE_COMMANDS` and in `mock_app()`'s
  handler list, and `every_gate_command_is_reachable` passes.
- `normalize()` walks objects and arrays and pins `id`, `created_at`,
  `updated_at`; the existing `list_playlists` golden is regenerated and still
  passes with a seeded playlist present.
- Six new golden response files exist (five new plus a regenerated
  `list_playlists`), all twelve commands have an argument-shape file, both are
  recorded via `make verify-golden`, and the index test passes.
- Four scenarios live in `verify/scenarios/playlists.rs`, each with a
  demonstrated falsification in its commit message.
- The cross-path vitest test covers all 12 commands and passes.
- `e2e/tests/playlists.spec.ts` opens the panel, creates a playlist, and sees
  it listed — with the `prompt()` dialog handled explicitly.
- `make check` is green and README's counts read 26 of 108 gated, 82 ungated.
