// Stands in for @tauri-apps/* during L2. `invoke` replays the responses L1
// recorded from the real backend; everything else is the smallest behaviour the
// UI needs to run in a browser.
import golden from '../golden/index.json'
import argShapes from '../golden/args/index.json'

const responses = golden as Record<string, unknown>
// Per-command argument shapes L1 recorded from what the real backend command
// actually accepted (src-tauri/src/verify/golden.rs,
// `argument_shapes_match_the_real_backend`). Used to validate the *request*
// side of every invoke() below — golden alone only ever validated the
// response side.
const shapes = argShapes as Record<string, Record<string, unknown>>

export const calls: Array<{ command: string; args?: Record<string, unknown> }> = []
// Every invoke() that this shim rejected, with why. Exposed on `window` so
// specs can assert it stayed empty (or matches a named, reviewed allowlist)
// after a flow runs — a `.catch(() => {})` in production code otherwise
// makes a real IPC failure invisible to the gate.
export const rejections: Array<{ command: string; reason: string }> = []

function reject(command: string, reason: string): never {
  rejections.push({ command, reason })
  throw new Error(reason)
}

/// Validates `args` against the recorded shape for `command`, if one was
/// recorded. The key set must match exactly (no missing keys, no unknown
/// keys) and each value's `typeof` must match the recorded value's `typeof`.
/// This is what catches a renamed/dropped/retyped frontend argument — golden
/// being keyed by command name only meant that class of regression left
/// every L2 test green.
function validateArgs(command: string, args: Record<string, unknown> | undefined): void {
  const shape = shapes[command]
  if (!shape) return // no recorded shape for this command — nothing to check

  const expectedKeys = Object.keys(shape).sort()
  const actualKeys = Object.keys(args ?? {}).sort()

  const missing = expectedKeys.filter((k) => !actualKeys.includes(k))
  const unknown = actualKeys.filter((k) => !expectedKeys.includes(k))
  if (missing.length > 0 || unknown.length > 0) {
    reject(
      command,
      `[e2e] argument mismatch for \`${command}\`: expected keys [${expectedKeys.join(', ')}], ` +
        `received keys [${actualKeys.join(', ')}]` +
        (missing.length > 0 ? ` — missing: [${missing.join(', ')}]` : '') +
        (unknown.length > 0 ? ` — unknown: [${unknown.join(', ')}]` : ''),
    )
  }

  for (const key of expectedKeys) {
    const expectedType = typeof shape[key]
    const actualType = typeof (args as Record<string, unknown>)[key]
    if (expectedType !== actualType) {
      reject(
        command,
        `[e2e] argument type mismatch for \`${command}\`.${key}: expected ${expectedType}, ` +
          `received ${actualType} (value: ${JSON.stringify((args as Record<string, unknown>)[key])})`,
      )
    }
  }
}

// Write-commands the app fires during normal operation (listens, likes, session
// saves, tray/media-session updates, analytics, id resolution). None of these
// have a golden recording because they don't return meaningful read data, but
// throwing on them would surface as the crash overlay for the wrong reason —
// so they resolve to a stable, harmless value instead. Still recorded in
// `calls` so tests can assert on them.
const WRITE_COMMANDS = new Set([
  'record_track_listen',
  'record_track_signal',
  'set_track_like',
  'library_remove_folder',
  'remove_track_like',
  'save_session',
  'remove_track_from_playlist',
  'delete_playlist',
  'rename_track',
  'update_track_source',
  'update_tray_tooltip',
  'set_tray_labels',
  'set_taste_sharing',
  'p2p_share_files',
  'p2p_share_folder',
  'p2p_stop',
  'p2p_not_it',
  'update_media_metadata',
  'update_media_playback',
  'track_event',
  'track_page_view',
  'lastfm_logout',
  'log_append',
  'discord_set_activity',
  'discord_clear',
  'cover_taskbar',
  'log_folder',
  'lan_remote_set_enabled',
  'lan_remote_forget',
  'lan_remote_answer',
  'lan_remote_state',
  'lan_remote_queue',
  'remote_connect',
  'remote_send',
  'remote_close',
  'remote_forget',
  'set_bar_colors',
])

// A spec can start the app in another account state than the golden one
// (for example Last.fm signed out) by setting `window.__E2E_OVERRIDES__`
// in `page.addInitScript`. An override may only change values: its key set
// must equal the golden response's, so it cannot invent a shape the real
// backend never returned.
function override(command: string): { hit: boolean; value?: unknown } {
  const overrides = (globalThis as unknown as { __E2E_OVERRIDES__?: Record<string, unknown> })
    .__E2E_OVERRIDES__
  if (!overrides || !(command in overrides)) return { hit: false }
  const value = overrides[command]
  const golden = responses[command]
  if (golden && typeof golden === 'object' && !Array.isArray(golden)) {
    const want = Object.keys(golden).sort().join(',')
    const got = Object.keys((value ?? {}) as object).sort().join(',')
    if (want !== got) {
      reject(command, `[e2e] override for \`${command}\` has keys [${got}], golden has [${want}]`)
    }
  }
  return { hit: true, value }
}

// Fixture track for the local-playback scenario (Task 8). The dialog shim's
// `open` resolves to this directory, and these two commands are what
// LocalSource.scanDirectory/readMetadata call against it.
const FIXTURE_TRACK = {
  path: '/fixtures/sample.wav',
  artist: 'Fixture',
  title: 'Sample Tone',
  album: 'E2E',
  duration: 10,
  genre: '',
}

const local: Record<string, unknown> = {
  scan_directory: [FIXTURE_TRACK],
  read_metadata: FIXTURE_TRACK,
  // The seeded folder is not on any disk; "nothing changed" has the same shape
  // as the recorded answer to adding a folder.
  library_rescan: responses['library_add_folder'],
  // Writes a file, so it is not recorded.
  m3u_export: { written: 1, skipped: 0 },
}

// Boot-time commands the shim answers with a fixed, harmless stub value
// rather than golden data or a WRITE_COMMANDS null. Neither is a golden
// recording (unlike `feature_flags_list`, `load_session`,
// `p2p_choices`, etc., which now ARE recorded — see below), so a
// response-shape drift here would NOT be caught. Documented so this stays a
// disclosed, reviewed gap rather than an accidental one (cold-start.spec.ts
// asserts `__E2E_REJECTIONS__` is empty, which is what made this list
// necessary in the first place — see that spec's header comment):
//
// - `cursor_position`: `src-tauri/src/commands/window.rs` queries the real
//   OS cursor position; there is no OS window under `MockRuntime`/headless
//   Chromium for L1 to record a meaningful value from, so this can never be
//   a golden recording. `src/webamp/window-drag.ts` polls it ~42x/sec purely
//   to decide click-through and tolerates any coordinate.
const BOOT_STUBS: Record<string, unknown> = {
  cursor_position: [0, 0],
  get_taste_sharing: false,
  // Network of a phone and a computer: a spec overrides what is found.
  lan_remote_status: { enabled: false, name: 'MAIN-PC', address: null, phones: [] },
  remote_known: [],
  remote_find: [],
  // The P2P network needs other people: a spec overrides what they have.
  p2p_find: { offers: [], unreachable: 0, internet: true },
  p2p_shared_list: {
    total: 2, bytes: 14_000_000, nameless: 1,
    tracks: [
      { path: '/downloads/one.mp3', artist: 'Fixture', title: 'One', size: 8_000_000 },
      { path: '/downloads/two.mp3', artist: 'Fixture', title: 'Two', size: 6_000_000 },
    ],
    folders: [{ path: '/fixtures', tracks: 1, shared: false }],
  },
}

/** What was chosen in this page; the backend answers with it from then on. */
let p2pChoices: unknown

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  calls.push({ command, args })
  validateArgs(command, args)
  // A spec or the walk can make a command fail with the backend's own text.
  // The backend rejects with a string, not with an Error.
  const fail = (globalThis as unknown as { __E2E_FAIL__?: Record<string, string> }).__E2E_FAIL__?.[command]
  if (fail) throw fail
  if (command === 'p2p_choices' && p2pChoices) return p2pChoices as T
  const o = override(command)
  if (o.hit) return o.value as T
  if (command === 'p2p_choose') return (p2pChoices = args!.choices) as T
  if (command in local) return local[command] as T
  if (command in responses) return responses[command] as T
  if (command === 'resolve_track_id') return 'e2e-canonical-id' as T
  if (command in BOOT_STUBS) return BOOT_STUBS[command] as T
  if (WRITE_COMMANDS.has(command) || command.startsWith('track_')) return null as T
  // Commands with no golden and not a known write-command are ones the gate
  // does not cover (sidecar, network). Reject the way the real backend would
  // when the sidecar is down, so the UI has to handle it rather than hanging.
  reject(command, `[e2e] no golden for command: ${command}`)
}

export function convertFileSrc(path: string, protocol = 'asset'): string {
  // A video keeps its scheme in the address, as in the app.
  return `/fixtures/${path.split('/').pop()}${protocol === 'asset' ? '' : `?${protocol}`}`
}

const windowCall = (command: string) => async () => void calls.push({ command })
const noopWindow = {
  hide: windowCall('window:hide'),
  minimize: windowCall('window:minimize'),
  setAlwaysOnTop: async () => {},
  setAlwaysOnBottom: async () => {},
  setIgnoreCursorEvents: async () => {},
  outerPosition: async () => ({ x: 0, y: 0 }),
  innerPosition: async () => ({ x: 0, y: 0 }),
  innerSize: async () => ({ width: 275, height: 464 }),
  listen: async () => () => {},
  destroy: () => {},
}

export const getCurrentWindow = () => noopWindow
export const getCurrentWebviewWindow = () => ({ listen: async () => () => {} })
const listeners = new Map<string, Set<(e: { payload: unknown }) => void>>()
export const listen = async (event: string, handler: (e: { payload: unknown }) => void) => {
  if (!listeners.has(event)) listeners.set(event, new Set())
  listeners.get(event)!.add(handler)
  return () => void listeners.get(event)!.delete(handler)
}
/** A spec plays the backend: `window.__E2E_EMIT__('remote', { t: 'code', … })`. */
if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__E2E_EMIT__ = (event: string, payload: unknown) =>
    listeners.get(event)?.forEach((h) => h({ payload }))
}

// Dialog: the folder picker returns the fixture directory, which is what makes
// the local-playback scenario runnable without an OS dialog.
// A spec may set window.__E2E_OPEN_RESULT__ to answer with something else,
// such as many files for the phone's "Open Files".
export const open = async () =>
  (globalThis as unknown as { __E2E_OPEN_RESULT__?: unknown }).__E2E_OPEN_RESULT__ ?? '/fixtures'

// plugin-fs readFile, which the phone's "Open Files" uses for the content
// URIs Android's picker returns: every path reads the fixture track.
export async function readFile(_path: string): Promise<Uint8Array> {
  const res = await fetch('/fixtures/sample.wav')
  return new Uint8Array(await res.arrayBuffer())
}
// The save dialog (playlist export) answers with a path nothing writes to.
export const save = async () => '/fixtures/export.m3u8'
export const openUrl = async () => {}
export const revealItemInDir = async () => {}
export const getVersion = async () => "0.0.0-e2e"
export const check = async () => null
export const relaunch = async () => {}
export const exit = async (_code?: number) => {}

// Android back button (@tauri-apps/api/app). The app listens only while a
// GOAMP window is open in mobile mode; specs press back with
// window.__E2E_BACK__(), which returns false when nothing was listening.
const backHandlers = new Set<(payload: { canGoBack: boolean }) => void>()
export async function onBackButtonPress(handler: (payload: { canGoBack: boolean }) => void) {
  backHandlers.add(handler)
  return { unregister: async () => void backHandlers.delete(handler) }
}
function pressBack(): boolean {
  if (backHandlers.size === 0) return false
  for (const h of [...backHandlers]) h({ canGoBack: false })
  return true
}

// Lets specs assert which commands the UI actually issued, and which of
// those the shim rejected — and lets a spec call `invoke()` directly to
// exercise the shim's argument validation (shim-argument-validation.spec.ts)
// without re-implementing its logic. A raw `page.evaluate(() =>
// import('@tauri-apps/api/core'))` cannot resolve that bare specifier: Vite
// only rewrites imports it statically finds in served source, not ones
// constructed inside an injected `eval`. Exposing the function here is the
// smallest way around that without touching src/.
if (typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__E2E_CALLS__ = calls
  ;(window as unknown as Record<string, unknown>).__E2E_REJECTIONS__ = rejections
  ;(window as unknown as Record<string, unknown>).__E2E_INVOKE__ = invoke
  ;(window as unknown as Record<string, unknown>).__E2E_BACK__ = pressBack
}
