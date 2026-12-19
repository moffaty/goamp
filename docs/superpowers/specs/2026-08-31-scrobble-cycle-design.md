# Scrobble Cycle — Design

**Status:** approved 2026-08-31 · complete
**Parent spec:** `docs/superpowers/specs/2026-08-26-verification-gate-expansion-design.md`
**Depends on:** Subproject 0 (Foundation, incl. `verify::stand`) and the
Playlists cycle, merged to master as `23cdb04`.

## Problem

The gate covers 26 of the app's 108 Tauri commands. Scrobble is second in the
parent spec's risk order, and all 13 of its commands are ungated:
`lastfm_get_auth_url`, `lastfm_auth`, `lastfm_now_playing`, `lastfm_scrobble`,
`lastfm_save_settings`, `lastfm_get_status`, `listenbrainz_save_token`,
`listenbrainz_get_status`, `listenbrainz_logout`, `listenbrainz_now_playing`,
`listenbrainz_scrobble`, `scrobble_get_status`, `scrobble_flush_queue`.

Scrobble ranks second because it runs in the background — a scrobble that
silently fails to send is invisible to the user until their listening history
is simply wrong, weeks later. It is also the **first cycle whose commands
reach the network**. Playlists was pure database work; scrobble exercises the
foundation's HTTP stand (`verify::stand`) for the first time in a subsystem
cycle, following the single precedent `resolve_track_id` set.

## Goal

Bring all 13 scrobble commands under the gate: 26 → 39 gated. Serve their two
external APIs (Last.fm, ListenBrainz) from the recorded stand, pin their
response and argument shapes, and prove three real flows behaviourally — one
of them the offline queue, which is the whole reason scrobble is risky — plus
one through the settings UI.

## Non-Goals

Carried forward from the parent spec, unchanged and still binding: **this does
not guarantee scrobbling works.** The gate proves commands are reachable
against a recorded stand, pins their response and argument shapes, and
exercises three flows. It does not prove correctness against the real Last.fm
or ListenBrainz APIs, under real network failure, or in the production bundle.

Three further non-goals specific to this cycle:

- **The stand is not a faithful Last.fm.** Last.fm's Web API multiplexes every
  method (`auth.getSession`, `track.updateNowPlaying`, `track.scrobble`)
  through one endpoint, distinguished by a `method=` form field, not by URL
  path. The stand routes by path, so all three Last.fm methods receive one
  recorded body. This pins that each command **reaches** the stand and **sends
  an argument shape the client builds correctly** — it does not pin
  per-method response fidelity. That split is exactly the parent spec's:
  a contract pins shape, a scenario proves behaviour.
- **No real secret is ever recorded.** `net_base::resolve` panics under test
  when its override is unset (fail-closed), so the gate can only ever reach
  `127.0.0.1`. Session keys and tokens in the goldens are the stand's fake
  values (`stand-key`, `stand-user`), never a real credential.
- **No cross-path argument test.** Playlists had two hand-spelled frontend
  call paths; scrobble has one (`src/services/ScrobbleService.ts` —
  `src/lib/tauri-ipc.ts` carries no scrobble call). With a single path there
  is nothing to compare, so the playlists cycle's third mechanism is dropped
  here. (The plan confirms `ScrobbleSettings.ts` routes through the service
  rather than invoking directly; if it does not, a cross-path test returns.)

## Current State

Measured 2026-08-31 against `master` at `23cdb04`:

| | Count |
|---|---|
| Scrobble commands declared (`src-tauri/src/scrobble.rs`) | 13 |
| Already gated | 0 |
| Ungated | 13 |
| Requiring genericization | 0 |
| Requiring the HTTP stand | 7 (`lastfm_auth`, `lastfm_now_playing`, `lastfm_scrobble`, `listenbrainz_save_token`, `listenbrainz_now_playing`, `listenbrainz_scrobble`, `scrobble_flush_queue`) |

Every command already takes `AppHandle<R: tauri::Runtime>` and resolves state
through `app.state::<Db>()`, so `mock_app()` reaches them with no signature
work. The foundation's `stand::ensure()` already overrides
`GOAMP_LASTFM_API_URL` and `GOAMP_LISTENBRAINZ_API_URL`; this cycle adds the
recorded routes but does not touch `ensure()`.

## Coverage

### Contracts — seven

Seven commands return a meaningful read response and get a golden response
file:

| Command | Returns | Network |
|---|---|---|
| `lastfm_get_auth_url` | `String` (auth URL with api key) | no |
| `lastfm_auth` | `LastfmSession { key, name }` | yes (stand `/`) |
| `lastfm_get_status` | `Option<String>` (stored session key) | no |
| `listenbrainz_save_token` | `String` (validated username) | yes (stand `/validate-token`) |
| `listenbrainz_get_status` | `Option<String>` (stored username) | no |
| `scrobble_get_status` | `ScrobbleStatus { lastfm, listenbrainz }` | no |
| `scrobble_flush_queue` | `u32` (items flushed) | yes (stand `/` and `/submit-listens`) |

`lastfm_get_auth_url` and both `*_get_status` reads depend on seeded settings
(api key, session key, username); the recorder seeds them so the goldens are
stable and non-empty.

### Writes — six

Six return `Result<(), String>` and carry nothing to pin. They go in
`write_command_cases()`, which records the argument shape only:
`lastfm_now_playing`, `lastfm_scrobble`, `lastfm_save_settings`,
`listenbrainz_logout`, `listenbrainz_now_playing`, `listenbrainz_scrobble`.

Seven contracts plus six writes is the full thirteen. Every command gets an
argument-shape file regardless.

### Argument casing

The same camelCase boundary the playlists cycle documented applies: top-level
command arguments are renamed to camelCase over IPC. Scrobble's arguments are
mostly already single words (`token`, `artist`, `title`, `timestamp`,
`duration`, `api_key`, `secret`). `api_key` is the one that renames —
`lastfm_save_settings(api_key, secret)` records `apiKey` (top-level), not
`api_key`. The recorded goldens are the authority; a payload the backend
rejects is a finding to fix on the payload, never on the command.

### The stand — this cycle's one real obstacle

The stand (`src-tauri/src/verify/stand.rs`) answers recorded bodies by
request-path prefix. This cycle adds three routes to `ROUTES`:

```
"/validate-token"  → {"valid": true, "user_name": "stand-user"}   (ListenBrainz)
"/submit-listens"  → {"status": "ok"}                              (ListenBrainz)
"/"                → {"session": {"key": "stand-key", "name": "stand-user"}}  (Last.fm)
```

**Route order is load-bearing.** `ROUTES` is matched by `starts_with`, and
`"/"` is a prefix of every path. The two ListenBrainz routes must therefore
precede the Last.fm `"/"` catch-all in the array, or they are shadowed and
ListenBrainz commands receive the Last.fm body. This ordering constraint is
recorded in a comment beside the routes.

**Every route must be reachable.** The stand's own invariant (documented in
`stand.rs`) is that a route with no test driving it is unverified. Each of the
three routes is exercised by a contract or scenario that drives the real
command over IPC: `/` by `lastfm_auth`, `/validate-token` by
`listenbrainz_save_token`, `/submit-listens` by the queue-flush scenario.

**The Last.fm shared body must satisfy every Last.fm caller.** `lastfm_auth`
strictly parses `{session:{key,name}}`; `lastfm_now_playing` and
`lastfm_scrobble` return `Result<()>` and check status rather than parsing a
typed body. The recorded `/` body carries the session object so `lastfm_auth`
deserialises, and the write commands tolerate it. The plan verifies this by
running each command against the stand; a parse failure there is a real
finding.

### Golden stability

No new `normalize()` work. Every scrobble response is stable by construction:
the stand serves fixed bodies, and the seeded settings are fixed strings. The
`u32` from `scrobble_flush_queue` is a deterministic count. The volatile-key
pinning the playlists cycle added still applies wherever an `id`/timestamp
appears, but no scrobble golden carries one.

## Scenarios — three

The parent spec budgets two to three per subsystem; this cycle runs three. All
three are database-plus-stand work with no fixtures. Each ships with a
demonstrated falsification in its own commit message.

1. **Offline queue flushes.** Seed a `pending` row in `scrobble_queue` →
   `scrobble_flush_queue` (stand answers `ok`) → the row is deleted and the
   returned count is 1. This is the crown mechanic: a scrobble that failed
   live is queued and later sent. Falsification: skip the
   `DELETE FROM scrobble_queue WHERE id = ?1` after a successful send — the
   row survives, the count and drain assertions go red. (The plan confirms
   `scrobble_queue` exists in the test migration.)
2. **Last.fm auth round-trips.** `lastfm_auth(token)` (stand returns the
   session) → the session key is stored → `lastfm_get_status` returns it.
   Falsification: drop the `set_setting` that stores the key.
3. **ListenBrainz token lifecycle.** `listenbrainz_save_token` (stand
   validates) → `listenbrainz_get_status` returns the username →
   `listenbrainz_logout` → status is `None`. Falsification: make `logout`
   skip the `DELETE FROM settings` so the username persists.

## L2 — one test

`e2e/tests/scrobble.spec.ts`: open the scrobble settings surface
(`src/scrobble/ScrobbleSettings.ts`) and assert it renders the connection
status the shim's golden returns. This is the same class of test the mood-tabs
and playlists L2 tests earn their place as: the settings UI is where the
frontend calls a command the backend may not have, and the failure is
swallowed in a `catch`. The plan pins the exact DOM hooks and the open path
before implementation.

## Boundaries

All 13 commands are covered. Two limits worth stating so they are not mistaken
for coverage:

- **The stand is recorded, not real.** A contract proves the client builds a
  request the stand accepts and parses the recorded reply. It does not prove
  the real Last.fm or ListenBrainz API would answer the same way, nor that the
  client handles their real error bodies. Behaviour against recorded success
  lives in the scenarios; real-API behaviour is out of the gate by
  construction.
- **Last.fm per-method responses are not distinguished.** One `/` body serves
  three methods. A change to how `lastfm_now_playing` parses its response is
  invisible to its contract — it has none; it is a write. Only `lastfm_auth`
  pins a Last.fm body shape.

## Runtime Budget

L1 adds 7 contracts and 3 scenarios to the 26 commands currently gated. The
stand is already started once per process by `ensure()`; these tests add
network round-trips to `127.0.0.1`, which cost microseconds. Expected to stay
well under the parent spec's "low seconds" — the playlists cycle left L1 at
`verify::` 22 tests in 0.06s.

L2 adds one test to today's 18, which run in about 24s. One settings test
costs a couple of seconds — comfortably inside the parent spec's 90s ceiling.

## Definition of Done

- All 13 scrobble commands appear in `GATE_COMMANDS` and in `mock_app()`'s
  handler list, and `every_gate_command_is_reachable` passes.
- Three routes (`/validate-token`, `/submit-listens`, `/`) are added to the
  stand's `ROUTES`, ordered so the ListenBrainz routes precede the Last.fm
  `/` catch-all, each driven by a contract or scenario that proves it
  reachable.
- Seven golden response files exist; all 13 commands have an argument-shape
  file; both are recorded via `make verify-golden` and the index test passes.
- Three scenarios live in `verify/scenarios/scrobble.rs`, each with a
  demonstrated falsification in its commit message.
- `e2e/tests/scrobble.spec.ts` opens the scrobble settings surface and asserts
  the rendered connection status.
- `make check` is green and README's counts read 39 of 108 gated, 69 ungated.
