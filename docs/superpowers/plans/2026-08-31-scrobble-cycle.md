# Scrobble Cycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring all 13 scrobble commands under the verification gate (26 → 39), serving Last.fm and ListenBrainz from the recorded HTTP stand.

**Architecture:** Add three routes to the foundation's `verify::stand`, gate the 13 commands, record 7 read contracts + 13 argument shapes, prove three flows (offline queue, Last.fm auth, ListenBrainz lifecycle) plus one settings-UI L2 test. No production code changes; no `normalize()` work (stand bodies are fixed); no cross-path test (scrobble has one frontend path).

**Tech Stack:** Rust (Tauri v2, rusqlite, reqwest, serde_json), `MockRuntime` test harness, `std::net` stand, Playwright L2, vitest.

**Spec:** `docs/superpowers/specs/2026-08-31-scrobble-cycle-design.md`

## Global Constraints

- **The gate never reaches the real network.** `net_base::resolve` panics under test when its override is unset; `stand::ensure()` (already overriding `GOAMP_LASTFM_API_URL` and `GOAMP_LISTENBRAINZ_API_URL`) must be called at the top of any test whose command touches the network. No golden ever carries a real credential — only the stand's fake values.
- **Top-level command args are camelCase over IPC.** `lastfm_save_settings(api_key, secret)` records `apiKey`, not `api_key`. All other scrobble args are single words (`token`, `artist`, `title`, `timestamp`, `duration`) and are unchanged. The recorded goldens are the authority; fix a rejected payload on the payload side, never on the command.
- **Route order in `ROUTES` is load-bearing.** `"/"` is a prefix of every path; the two ListenBrainz routes must precede the Last.fm `"/"` catch-all or they are shadowed.
- **No production code is modified.** Only `src-tauri/src/verify/**`, `e2e/**`, `README.md`, and the spec status line change. Scenario falsifications break production code only temporarily and are fully restored before commit.
- **Production behaviour is unchanged to the byte.** This cycle adds tests only.

---

### Task 1: Add the three stand routes

**Files:**
- Modify: `src-tauri/src/verify/stand.rs` (the `ROUTES` constant)

**Interfaces:**
- Consumes: `stand::ensure()` (already overrides the Last.fm and ListenBrainz URLs).
- Produces: routes `/validate-token`, `/submit-listens`, `/` reachable at `127.0.0.1:<port>`; consumed by Tasks 3 and 5.

**Model:** sonnet (novel stand logic; route-ordering hazard).

- [ ] **Step 1: Read the current `ROUTES`**

Read `src-tauri/src/verify/stand.rs`. `ROUTES` currently holds one entry (`/recording`, for `resolve_track_id`). Note the `starts_with` matching and the invariant comment: a route with no test driving it is unverified.

- [ ] **Step 2: Add the three routes, ListenBrainz before the Last.fm catch-all**

Replace the `ROUTES` constant so it reads (keep the existing `/recording` entry; add the three new ones; the Last.fm `"/"` entry MUST be last because it prefix-matches everything):

```rust
const ROUTES: &[(&str, &str)] = &[
    (
        "/recording",
        r#"{"recordings":[{"id":"00000000-0000-0000-0000-000000000000","score":100,"title":"stand-title","artist-credit":[{"name":"stand-artist"}]}]}"#,
    ),
    // ListenBrainz token validation — driven by `listenbrainz_save_token`.
    ("/validate-token", r#"{"valid":true,"user_name":"stand-user"}"#),
    // ListenBrainz listen submission — driven by the queue-flush scenario.
    ("/submit-listens", r#"{"status":"ok"}"#),
    // Last.fm multiplexes every method through one endpoint; after `ensure()`
    // drops the production base to a bare host, every Last.fm call lands on
    // "/". This entry MUST stay last: "/" is a prefix of every path above, so
    // ordering it earlier would shadow the ListenBrainz routes. Driven by
    // `lastfm_auth` (and re-exercised by the queue-flush scenario's lastfm item).
    (
        "/",
        r#"{"session":{"name":"stand-user","key":"stand-key"}}"#,
    ),
];
```

- [ ] **Step 3: Confirm the suite still compiles and the existing stand tests pass**

Run: `cd src-tauri && cargo test verify::stand 2>&1 | tail -15`
Expected: the existing stand tests (`the_stand_serves_recorded_bodies_and_404s_the_rest`, `ensure_points_the_overrides_at_the_stand`) pass. No new test here — reachability of the new routes is proven by Tasks 3 and 5, per the stand's invariant.

- [ ] **Step 4: Commit**

```bash
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle
git add src-tauri/src/verify/stand.rs
git commit -m "test(verify): record the scrobble stand routes

Last.fm and ListenBrainz bodies for the gate's HTTP stand. The Last.fm
'/' catch-all is ordered last because it prefix-matches every path; the
ListenBrainz routes must precede it. Each route is driven by a contract
or scenario in later tasks, per the stand's reachability invariant."
```

---

### Task 2: Gate the thirteen scrobble commands

**Files:**
- Modify: `src-tauri/src/verify/harness.rs` (`GATE_COMMANDS` and `mock_app()`'s `generate_handler!`)

**Interfaces:**
- Consumes: the commands declared in `src-tauri/src/scrobble.rs`.
- Produces: 13 commands reachable in `mock_app()`; `GATE_COMMANDS` grows from 26 to 39. Consumed by Tasks 3, 4, 5.

**Model:** haiku (mechanical; mirrors the playlists gating task).

- [ ] **Step 1: Add the 13 commands to `GATE_COMMANDS`**

In `src-tauri/src/verify/harness.rs`, add these string entries to the `GATE_COMMANDS` array (place them together, after the playlist block):

```rust
    "lastfm_get_auth_url",
    "lastfm_auth",
    "lastfm_now_playing",
    "lastfm_scrobble",
    "lastfm_save_settings",
    "lastfm_get_status",
    "listenbrainz_save_token",
    "listenbrainz_get_status",
    "listenbrainz_logout",
    "listenbrainz_now_playing",
    "listenbrainz_scrobble",
    "scrobble_get_status",
    "scrobble_flush_queue",
```

- [ ] **Step 2: Register the 13 handlers in `mock_app()`**

In the same file, add these to the `tauri::generate_handler![ ... ]` list inside `mock_app()` (after the playlist entries):

```rust
        crate::scrobble::lastfm_get_auth_url,
        crate::scrobble::lastfm_auth,
        crate::scrobble::lastfm_now_playing,
        crate::scrobble::lastfm_scrobble,
        crate::scrobble::lastfm_save_settings,
        crate::scrobble::lastfm_get_status,
        crate::scrobble::listenbrainz_save_token,
        crate::scrobble::listenbrainz_get_status,
        crate::scrobble::listenbrainz_logout,
        crate::scrobble::listenbrainz_now_playing,
        crate::scrobble::listenbrainz_scrobble,
        crate::scrobble::scrobble_get_status,
        crate::scrobble::scrobble_flush_queue,
```

- [ ] **Step 3: Verify reachability**

Run: `cd src-tauri && cargo test verify::harness::tests::every_gate_command_is_reachable 2>&1 | tail -20`
Expected: PASS. If it fails "declared but not registered" (or vice-versa), a name is misspelled in one of the two blocks — cross-check both against `scrobble.rs`.

- [ ] **Step 4: Verify the count is 39**

Run:
```bash
cd src-tauri && python3 -c "
import re
t=open('src/verify/harness.rs').read()
body=t.split('GATE_COMMANDS: &[&str] = &[')[1].split('];')[0]
print(len(re.findall(r'\"([a-z_0-9]+)\"',body)),'gated')
"
```
Expected: `39 gated`.

- [ ] **Step 5: Commit**

```bash
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle
git add src-tauri/src/verify/harness.rs
git commit -m "test(verify): gate the thirteen scrobble commands

All 13 added to GATE_COMMANDS and the mock_app handler; every_gate_command_is_reachable
passes. Count 26 -> 39."
```

---

### Task 3: Seed helper and seven read contracts

**Files:**
- Modify: `src-tauri/src/verify/golden/mod.rs` (add `seed_scrobble_settings`, call it from `seed()` and `argument_shapes_match_the_real_backend`)
- Modify: `src-tauri/src/verify/golden/cases.rs` (`cases()`)

**Interfaces:**
- Consumes: the commands gated in Task 2; the stand routes from Task 1; `crate::db::Db` (`get_setting`/`set_setting`).
- Produces: `seed_scrobble_settings(app)`; seven golden response files under `e2e/golden/`; seven argument-shape files under `e2e/golden/args/`.

**Model:** sonnet (stand-driven contracts; mutating-contract ordering; seed placement).

- [ ] **Step 1: Read the existing seed pattern**

Read `src-tauri/src/verify/golden/mod.rs`. Find `seed_playlist_rows(app)` and the two call sites (`seed()` and `argument_shapes_match_the_real_backend`). `seed_scrobble_settings` mirrors this exactly — same signature shape, called from the same two places.

- [ ] **Step 2: Add `seed_scrobble_settings`**

Add this function beside `seed_playlist_rows` in `mod.rs`. It seeds the settings the read contracts and the Last.fm write commands need (without them, `lastfm_get_status` returns `None`, `scrobble_get_status` reports disconnected, and the Last.fm writes error early with "no api key"/"not authenticated"):

```rust
/// Seeds the settings scrobble reads and Last.fm writes depend on. Called
/// from both `seed()` (for the response goldens) and
/// `argument_shapes_match_the_real_backend` (so the Last.fm write commands
/// reach the stand instead of erroring on a missing key). The values are
/// fixed so the goldens are byte-stable; they are the stand's fake
/// credentials, never real ones.
fn seed_scrobble_settings<R: tauri::Runtime>(app: &tauri::App<R>) {
    let db = app.state::<crate::db::Db>();
    db.set_setting("lastfm_api_key", "stand-api-key");
    db.set_setting("lastfm_secret", "stand-secret");
    db.set_setting("lastfm_session_key", "seed-session-key");
    db.set_setting("listenbrainz_token", "seed-lb-token");
    db.set_setting("listenbrainz_username", "seed-lb-user");
}
```

- [ ] **Step 3: Call it from both sites**

In `seed()`, after the existing `seed_playlist_rows(app)` call, add:

```rust
    seed_scrobble_settings(app);
```

In `argument_shapes_match_the_real_backend`, at the same place the existing playlist seeding happens (after `seed_playlist_rows`), add the same call:

```rust
    seed_scrobble_settings(&app);
```

(Match the receiver form — `app` vs `&app` — to whatever the neighbouring `seed_playlist_rows` call uses at each site.)

- [ ] **Step 4: Add the seven read contracts to `cases()`**

Append to the `cases()` vector in `cases.rs`. **Order matters:** `lastfm_auth` and `listenbrainz_save_token` are mutating contracts (they write the session key / token+username), so they must come **after** the read-only contracts, or the reads see the overwritten values. Add in exactly this order:

```rust
        // --- scrobble (reads first; the two auth commands mutate settings
        // and must come last) ---
        ("lastfm_get_auth_url", serde_json::json!({})),
        ("lastfm_get_status", serde_json::json!({})),
        ("listenbrainz_get_status", serde_json::json!({})),
        ("scrobble_get_status", serde_json::json!({})),
        ("scrobble_flush_queue", serde_json::json!({})),
        // Mutating contracts — write settings, so ordered after the reads.
        ("lastfm_auth", serde_json::json!({ "token": "stand-token" })),
        (
            "listenbrainz_save_token",
            serde_json::json!({ "token": "stand-token" }),
        ),
```

Notes for whoever records these:
- `lastfm_get_auth_url` returns the auth URL with the seeded api key embedded — stable.
- `lastfm_get_status` returns the seeded session key (`"seed-session-key"`) as `Option<String>` — until `lastfm_auth` runs, which overwrites it to `"stand-key"`; that is why `lastfm_get_status` is recorded before `lastfm_auth`.
- `scrobble_flush_queue` sees an empty queue (seed adds no queue rows) and returns `0` — the populated flush is the scenario's job.
- `lastfm_auth` returns `{"name":"stand-user","key":"stand-key"}` (the stand `/` body's session).
- `listenbrainz_save_token` returns `"stand-user"` (the stand `/validate-token` body's user_name).

- [ ] **Step 5: Record and verify**

Run: `cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle && make verify-golden && cd src-tauri && cargo test verify::golden 2>&1 | tail -20`
Expected: all golden tests pass. If `golden_matches_the_real_backend` fails on `lastfm_auth` with a parse error, the stand `/` body does not match `AuthSessionResponse` — re-check Task 1's `/` route. Confirm the seven new response files exist:
```bash
ls e2e/golden/ | grep -E 'lastfm_get_auth_url|lastfm_auth|lastfm_get_status|listenbrainz_get_status|scrobble_get_status|scrobble_flush_queue|listenbrainz_save_token'
```

- [ ] **Step 6: Check formatting and lints, then commit**

```bash
cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings 2>&1 | tail -20
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle
git add src-tauri/src/verify/golden e2e/golden
git commit -m "test(verify): record seven scrobble read contracts

Seeds the Last.fm/ListenBrainz settings the reads and writes need, then
records the seven read responses. The two auth commands mutate settings
so they are ordered after the read-only contracts."
```

---

### Task 4: Record the six write argument shapes

**Files:**
- Modify: `src-tauri/src/verify/golden/cases.rs` (`write_command_cases()`)

**Interfaces:**
- Consumes: the settings seeded by Task 3's `seed_scrobble_settings` (already called from `argument_shapes_match_the_real_backend`).
- Produces: six argument-shape files under `e2e/golden/args/`.

**Model:** haiku (transcription; the seeding it depends on is already in place from Task 3).

- [ ] **Step 1: Add the six write cases**

Append to `write_command_cases()` in `cases.rs`. **Do not add any seeding** — Task 3's `seed_scrobble_settings` already runs inside `argument_shapes_match_the_real_backend`, so the Last.fm writes have their api key, secret, and session. Order the two ListenBrainz-vs-Last.fm writes freely; none destroys another's rows here (the queue is only appended to on failure, and the stand answers success):

```rust
        // --- scrobble writes (Result<(), String>, argument shape only) ---
        (
            "lastfm_now_playing",
            serde_json::json!({ "artist": "Stand Artist", "title": "Stand Title", "duration": 200 }),
        ),
        (
            "lastfm_scrobble",
            serde_json::json!({ "artist": "Stand Artist", "title": "Stand Title", "timestamp": 1700000000, "duration": 200 }),
        ),
        (
            "lastfm_save_settings",
            serde_json::json!({ "apiKey": "stand-api-key", "secret": "stand-secret" }),
        ),
        ("listenbrainz_logout", serde_json::json!({})),
        (
            "listenbrainz_now_playing",
            serde_json::json!({ "artist": "Stand Artist", "title": "Stand Title" }),
        ),
        (
            "listenbrainz_scrobble",
            serde_json::json!({ "artist": "Stand Artist", "title": "Stand Title", "timestamp": 1700000000, "duration": 200 }),
        ),
```

Casing note: `lastfm_save_settings` takes `api_key` as a top-level param, which Tauri renames to `apiKey` over IPC — recorded as `apiKey`. Every other arg is a single word and unchanged.

- [ ] **Step 2: Run the argument-shape test and watch it fail (files not yet recorded)**

Run: `cd src-tauri && cargo test verify::golden::argument_shapes_match_the_real_backend 2>&1 | tail -25`
Expected: FAIL with "missing argument-shape golden for `lastfm_now_playing`" (or whichever comes first). If instead it fails "`<cmd>` rejected its own recorded argument shape", the payload does not match the Rust signature — fix the payload (for example, a Last.fm write erroring "not authenticated" means Task 3's seed did not run at this site; verify `seed_scrobble_settings(&app)` is present in `argument_shapes_match_the_real_backend`).

- [ ] **Step 3: Record and verify**

Run: `cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle && make verify-golden && cd src-tauri && cargo test verify::golden 2>&1 | tail -15`
Expected: all golden tests pass. Confirm the six files:
```bash
ls e2e/golden/args/ | grep -E 'lastfm_now_playing|lastfm_scrobble|lastfm_save_settings|listenbrainz_logout|listenbrainz_now_playing|listenbrainz_scrobble'
```

- [ ] **Step 4: Check formatting, then commit**

```bash
cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings 2>&1 | tail -20
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle
git add src-tauri/src/verify/golden e2e/golden
git commit -m "test(verify): record the six scrobble write argument shapes

These return Result<(), String> and carry nothing to pin but their
arguments. lastfm_save_settings records apiKey (camelCase over IPC); the
Last.fm writes reach the stand because seed_scrobble_settings already
runs in the argument-shape test."
```

---

### Task 5: Three behavioural scenarios

**Files:**
- Create: `src-tauri/src/verify/scenarios/scrobble.rs`
- Modify: `src-tauri/src/verify/scenarios/mod.rs` (add `mod scrobble;`)

**Interfaces:**
- Consumes: `crate::verify::harness::{invoke, mock_app}`; the stand routes from Task 1; the commands from Task 2.
- Produces: nothing later tasks depend on.

**Model:** sonnet (falsifications break real production code and must be restored; failure-mode judgment).

- [ ] **Step 1: Create the scenarios file**

Create `src-tauri/src/verify/scenarios/scrobble.rs`. These drive real commands over IPC against the stand. `mock_app()` seeds nothing scrobble-specific by default, so each scenario seeds exactly what it needs via the settings/queue tables directly.

```rust
use crate::verify::harness::{invoke, mock_app};

/// A scrobble that failed live is queued, and a later flush sends it and
/// clears the queue. This is the whole reason scrobble is risky: the send
/// happens in the background, and a queue that never drains loses history
/// silently. Seeds one item per service so both stand routes ("/" for
/// Last.fm, "/submit-listens" for ListenBrainz) are exercised.
#[test]
fn a_queued_scrobble_flushes_and_clears() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();

    {
        let db = app.state::<crate::db::Db>();
        // The flush needs credentials per service: flush_lastfm_item reads the
        // api key + secret + session, flush_lb_item reads the token. Without
        // them the flush skips those items and the count is wrong. Set these
        // BEFORE locking the connection below — set_setting takes its own lock.
        db.set_setting("lastfm_api_key", "stand-api-key");
        db.set_setting("lastfm_secret", "stand-secret");
        db.set_setting("lastfm_session_key", "stand-session");
        db.set_setting("listenbrainz_token", "stand-lb-token");

        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        conn.execute(
            "INSERT INTO scrobble_queue (artist, track, timestamp, duration, service, status)
             VALUES ('A', 'One', 1700000000, 200, 'lastfm', 'pending')",
            [],
        )
        .expect("seeding a lastfm queue item must succeed");
        conn.execute(
            "INSERT INTO scrobble_queue (artist, track, timestamp, duration, service, status)
             VALUES ('B', 'Two', 1700000001, 200, 'listenbrainz', 'pending')",
            [],
        )
        .expect("seeding a listenbrainz queue item must succeed");
    }

    let flushed = invoke(&webview, "scrobble_flush_queue", serde_json::json!({}))
        .expect("flushing the queue must succeed");
    assert_eq!(
        flushed.as_u64(),
        Some(2),
        "both queued items must flush, got {flushed:?}"
    );

    let status = invoke(&webview, "scrobble_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert_eq!(
        status["queue_count"].as_u64(),
        Some(0),
        "the queue must be empty after a successful flush, got {status:?}"
    );
}

/// Authenticating with Last.fm stores the session key, and the status read
/// reflects it. The stand returns a fixed session; the round trip proves the
/// key is persisted, not just returned.
#[test]
fn lastfm_auth_stores_the_session_key() {
    crate::verify::stand::ensure();
    let (app, webview) = mock_app();

    {
        let db = app.state::<crate::db::Db>();
        db.set_setting("lastfm_api_key", "stand-api-key");
        db.set_setting("lastfm_secret", "stand-secret");
    }

    let session = invoke(
        &webview,
        "lastfm_auth",
        serde_json::json!({ "token": "stand-token" }),
    )
    .expect("authenticating must succeed");
    assert_eq!(
        session["key"], "stand-key",
        "auth must return the stand session key, got {session:?}"
    );

    let status = invoke(&webview, "lastfm_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert_eq!(
        status.as_str(),
        Some("stand-key"),
        "the stored session key must come back from status, got {status:?}"
    );
}

/// Saving a ListenBrainz token validates it and stores the username; logging
/// out clears it. A logout that leaves the username behind would leave the UI
/// claiming a connection that no longer exists.
#[test]
fn listenbrainz_token_saves_then_logs_out() {
    crate::verify::stand::ensure();
    let (_app, webview) = mock_app();

    let username = invoke(
        &webview,
        "listenbrainz_save_token",
        serde_json::json!({ "token": "stand-token" }),
    )
    .expect("saving the token must succeed");
    assert_eq!(
        username.as_str(),
        Some("stand-user"),
        "save must return the validated username, got {username:?}"
    );

    let status = invoke(&webview, "listenbrainz_get_status", serde_json::json!({}))
        .expect("reading status must succeed");
    assert_eq!(
        status.as_str(),
        Some("stand-user"),
        "the stored username must come back from status, got {status:?}"
    );

    invoke(&webview, "listenbrainz_logout", serde_json::json!({}))
        .expect("logging out must succeed");

    let after = invoke(&webview, "listenbrainz_get_status", serde_json::json!({}))
        .expect("reading status after logout must succeed");
    assert!(
        after.is_null(),
        "logout must clear the username, got {after:?}"
    );
}
```

- [ ] **Step 2: Declare the module**

In `src-tauri/src/verify/scenarios/mod.rs`, add below the existing `mod playlists;`:

```rust
mod scrobble;
```

- [ ] **Step 3: Run the scenarios**

Run: `cd src-tauri && cargo test verify::scenarios::scrobble 2>&1 | tail -25`
Expected: 3 tests PASS. If one fails on first run, read it before changing anything — a scenario failing here may have found a real defect, which is the point.

- [ ] **Step 4: Demonstrate each scenario can fail**

One at a time, break a single line of production code in `src-tauri/src/scrobble.rs`, run only the matching scenario, confirm RED, restore, confirm GREEN. Choose breaks that make the *assertion* fail, not one that errors before the assertion:

- `a_queued_scrobble_flushes_and_clears` — in `scrobble_flush_queue`, change the success branch so it does not delete: replace `conn.execute("DELETE FROM scrobble_queue WHERE id = ?1", [id]);` with a no-op comment (or delete `WHERE id = 'never'`). The items survive, `queue_count` stays 2 → red.
- `lastfm_auth_stores_the_session_key` — in `lastfm_auth`, remove the `db.set_setting(LASTFM_SESSION_SETTING, &parsed.session.key);` line. `lastfm_get_status` then returns the pre-seeded/None value → red.
- `listenbrainz_token_saves_then_logs_out` — in `listenbrainz_logout`, change the `DELETE FROM settings WHERE key LIKE 'listenbrainz_%'` to `WHERE key = 'never'`. The username persists → the `is_null()` assertion goes red.

Record each break and its red output verbatim for the commit message. After all three, run `git diff src-tauri/src/scrobble.rs` and confirm it is **empty**.

- [ ] **Step 5: Check formatting and lints, then commit**

```bash
cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings 2>&1 | tail -20
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle
git add src-tauri/src/verify/scenarios
git commit -m "test(verify): three scrobble scenarios

Offline queue flush clearing the queue, Last.fm auth persisting the
session key, and the ListenBrainz token save/logout lifecycle. All three
drive the stand.

Falsifications, each demonstrated and restored: [record the three breaks
and their red output here]"
```

---

### Task 6: One L2 test for the scrobble settings panel

**Files:**
- Create: `e2e/tests/scrobble.spec.ts`

**Interfaces:**
- Consumes: the goldens from Tasks 3 and 4, served by `e2e/shim/tauri.ts`; the `network-lockdown` fixture; the settings panel in `src/scrobble/ScrobbleSettings.ts`.
- Produces: nothing later tasks depend on.

**Model:** haiku (values are pinned below; verbatim transcription).

Pinned facts (confirmed against source at plan time):
- Menu item label is `Scrobbling` (`src/webamp/goamp-menu.ts:239`), calls `toggleScrobbleSettings()`, opens from `#goamp-context-menu` — the same path `panels.spec.ts` and the playlists L2 use.
- On open, `refreshAllStatus()` (`ScrobbleSettings.ts:199`) sets `#lastfm-status-badge` to `Connected` when `lastfm_get_status` returns a truthy session key. The shim serves the recorded `lastfm_get_status` golden (`"seed-session-key"`, recorded before `lastfm_auth` overwrites it), which is truthy — so the badge reads `Connected` deterministically.
- Panel hooks already exist: `#scrobble-settings-overlay`, `#lastfm-status-badge`, `#lb-status-badge`, `#scrobble-queue-text`, `#scrobble-flush-btn`.

- [ ] **Step 1: Write the test**

Create `e2e/tests/scrobble.spec.ts`:

```typescript
// Opt into structural network lockdown, same as the other specs.
import { test, expect } from '../fixtures/network-lockdown'

// The scrobble settings panel opens from GOAMP's own context menu and shows
// the account status the backend returns. This is the layer where the
// frontend calls a command the backend may not have: ScrobbleSettings wraps
// its status reads in try/catch, so a missing command fails silently on
// screen — the same swallow the mood-tabs defect hid behind.
test('the scrobble settings panel opens and shows account status', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  await page.locator('#main-window').click({ button: 'right' })
  const contextMenu = page.locator('#goamp-context-menu')
  await expect(contextMenu).toBeVisible()
  await contextMenu.getByText('Scrobbling', { exact: true }).click()

  const overlay = page.locator('#scrobble-settings-overlay')
  await expect(overlay).toBeVisible()

  // refreshAllStatus() runs on open and renders the shim-served status into
  // the badges. The Last.fm status golden is truthy, so the badge reads
  // "Connected". Asserting on the recorded status the panel actually invoked.
  await expect(page.locator('#lastfm-status-badge')).toHaveText('Connected')

  await page.screenshot({ path: 'e2e/artifacts/scrobble-settings.png', fullPage: true })
})
```

- [ ] **Step 2: Run the new spec**

Run: `cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle && pnpm exec playwright test e2e/tests/scrobble.spec.ts 2>&1 | tail -30`
Expected: 1 test passes. If the panel invokes a status command the shim rejects (unknown command / unrecorded), that is a genuine finding of the mood-tabs class — report it precisely, do not weaken the assertion. If `#scrobble-settings-overlay` is not visible, the menu label or open path differs — re-check the pinned facts above.

- [ ] **Step 3: Run the whole L2 suite**

Run: `cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle && pnpm exec playwright test 2>&1 | tail -15`
Expected: 19 passed (today's 18 plus this one). A previously-passing spec breaking here is a finding: report it, do not adjust it.

- [ ] **Step 4: Commit**

```bash
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle
git add e2e/tests/scrobble.spec.ts
git commit -m "test(e2e): scrobble settings panel opens and shows status

The settings UI is where the frontend calls a status command the backend
may not have, and ScrobbleSettings swallows the failure in a catch. This
opens the panel through the real context-menu path and asserts the
rendered account status."
```

---

### Task 7: Update the counts and close the cycle

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-08-31-scrobble-cycle-design.md` (status line)

**Interfaces:**
- Consumes: `GATE_COMMANDS` as grown by Task 2.
- Produces: nothing. This closes the cycle.

**Model:** haiku (mechanical count edits) — or executed inline by the controller.

- [ ] **Step 1: Verify the count**

Run:
```bash
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle/src-tauri && python3 -c "
import re
t=open('src/verify/harness.rs').read()
body=t.split('GATE_COMMANDS: &[&str] = &[')[1].split('];')[0]
print(len(re.findall(r'\"([a-z_0-9]+)\"',body)),'gated')
"
```
Expected: `39`. If it differs, stop and report — Task 2 did not land as written.

- [ ] **Step 2: Update the README's two count sites**

`README.md` currently says "It runs 26 of the app's 108 Tauri commands" and "**82 of the app's 108 Tauri commands** rest only on the static registration guard". Change 26 → 39 and 82 → 69.

- [ ] **Step 3: Update the ungated-subsystems sentence**

The same bullet lists uncovered subsystems. Scrobble runs in the background and is not currently named there by a carve-out — after this cycle it is fully gated, so ensure no "scrobbling"/"scrobble" entry remains in that list. Check the rest of the sentence against the current `GATE_COMMANDS` by where each command is declared, not by name-matching.

- [ ] **Step 4: Mark the spec complete**

In `docs/superpowers/specs/2026-08-31-scrobble-cycle-design.md`, change `**Status:** approved 2026-08-31` to `**Status:** approved 2026-08-31 · complete`.

- [ ] **Step 5: Run the whole gate**

```bash
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle && make check > /tmp/scrobble-check.log 2>&1; echo "EXIT=$?"
grep -E 'test result: ok|passed \(' /tmp/scrobble-check.log | tail -6
```
**Run it without a pipe into `tail`** — `make check | tail` reports the pipe's exit status, not make's. Expected: `EXIT=0`.

- [ ] **Step 6: Record the L1 runtime**

Run: `cd src-tauri && cargo test verify:: 2>&1 | grep -E 'test result|finished in'`
Note the figure in the commit message — it is the baseline the next cycle (radio) is measured against.

- [ ] **Step 7: Commit**

```bash
cd /home/moffaty/.config/superpowers/worktrees/goamp/scrobble-cycle
git add README.md docs/superpowers/specs/2026-08-31-scrobble-cycle-design.md
git commit -m "docs: scrobble cycle complete, gate covers 39 of 108

All 13 scrobble commands are gated. The first cycle to drive the HTTP
stand.

L1 runtime after this cycle: [record the figure]."
```

---

## Notes for the executor

- **Model policy (memory `goamp-gate-model-policy`):** Tasks 1, 3, 5 → sonnet (stand logic, network contracts, falsifications). Tasks 2, 4, 6, 7 → haiku (mechanical/transcription; Task 6's UI values are pinned in the plan).
- **Worktree:** create `feature/scrobble-cycle` off master (`23cdb04` or later) via `superpowers:using-git-worktrees` before Task 1. Base for each task is the prior task's commit.
- **Sidecar stubs:** a fresh worktree may lack `src-tauri/binaries/` stubs; they are gitignored build artifacts — create empty stubs to compile if needed, do not commit them.
- **Reachability invariant:** every stand route added in Task 1 is proven reachable by Task 3 (`/`, `/validate-token`) and Task 5 (`/submit-listens`). Do not add a route no test drives.
