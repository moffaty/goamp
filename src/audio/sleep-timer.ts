// Sleep timer: stops playback after a number of minutes, or when the current
// track ends. The last seconds fade the volume knob down, so the music does
// not cut off, and the knob goes back where it was once playback stops.

export type SleepMode = 'off' | 'minutes' | 'track'

/** Minutes offered in the sleep timer window. */
export const SLEEP_CHOICES = [15, 30, 45, 60, 90]
/** How long the volume takes to fade out before stopping. */
export const FADE_MS = 10_000

interface Store {
  getState(): { media: { volume: number; status: string }; playlist: { currentTrack: number | null } }
  dispatch(action: { type: string; [k: string]: unknown }): void
}

let store: Store | null = null
let mode: SleepMode = 'off'
let endsAt = 0
let trackId: number | null = null
let fadeFrom: number | null = null
const listeners = new Set<() => void>()

/** Volume while fading: from `start` down to 0 over the last FADE_MS. */
export function fadedVolume(start: number, msLeft: number, fadeMs = FADE_MS): number {
  if (msLeft >= fadeMs) return start
  return Math.max(0, Math.round((start * Math.max(0, msLeft)) / fadeMs))
}

/** What the timer is doing, for the menu and the window. */
export function getSleepTimer(now = Date.now()): { mode: SleepMode; msLeft: number } {
  return { mode, msLeft: mode === 'minutes' ? Math.max(0, endsAt - now) : 0 }
}

/** Minutes left, rounded up, for labels. */
export function minutesLeft(msLeft: number): number {
  return Math.max(1, Math.ceil(msLeft / 60_000))
}

export function onSleepTimerChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function changed() {
  for (const fn of listeners) fn()
}

function restoreVolume() {
  if (fadeFrom !== null && store) store.dispatch({ type: 'SET_VOLUME', volume: fadeFrom })
  fadeFrom = null
}

/** Starts, changes or cancels the timer. Minutes are used with 'minutes'. */
export function setSleepTimer(next: SleepMode, minutes = 0, now = Date.now()): void {
  restoreVolume()
  mode = next
  endsAt = next === 'minutes' ? now + minutes * 60_000 : 0
  trackId = next === 'track' ? (store?.getState().playlist.currentTrack ?? null) : null
  changed()
}

function stop(type: 'PAUSE' | 'STOP') {
  store?.dispatch({ type })
  restoreVolume()
  mode = 'off'
  changed()
}

/** One step of the timer; runs every second. Exported for tests. */
export function tickSleepTimer(now = Date.now()): void {
  if (!store || mode === 'off') return
  const s = store.getState()
  if (mode === 'track') {
    // The next track has started: stop before it plays on.
    if (s.playlist.currentTrack !== trackId) stop('STOP')
    else if (s.media.status === 'STOPPED') { mode = 'off'; changed() }
    return
  }
  const msLeft = endsAt - now
  if (msLeft <= 0) return stop('PAUSE')
  if (msLeft < FADE_MS && s.media.status === 'PLAYING') {
    if (fadeFrom === null) fadeFrom = s.media.volume
    store.dispatch({ type: 'SET_VOLUME', volume: fadedVolume(fadeFrom, msLeft) })
  }
}

/** Connects the timer to Webamp's store. */
export function initSleepTimer(webamp: unknown, every = 1000): void {
  const s = (webamp as { store?: Store } | null)?.store
  if (!s) return
  store = s
  setInterval(() => tickSleepTimer(), every)
}

/** For tests: forget the store and the timer. */
export function resetSleepTimer(): void {
  store = null
  mode = 'off'
  endsAt = 0
  trackId = null
  fadeFrom = null
  listeners.clear()
}
