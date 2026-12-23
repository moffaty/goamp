// Sleep timer: stops playback after a number of minutes, or when the current
// track ends. The last seconds fade the volume knob down, so the music does
// not cut off, and the knob goes back where it was once playback stops.
// A setting lets the track that plays when the minutes run out finish first.

export type SleepMode = 'off' | 'minutes' | 'track'

/** Minutes offered in the sleep timer window. */
export const SLEEP_CHOICES = [15, 30, 45, 60, 90]
/** How long the volume takes to fade out before stopping. */
export const FADE_MS = 10_000

const FINISH_KEY = 'goamp:sleep-finish-track'

/** Whether the minutes running out lets the current track play to its end. */
export function getFinishTrack(storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  try { return storage.getItem(FINISH_KEY) === '1' } catch { return false }
}

export function setFinishTrack(on: boolean, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try { storage.setItem(FINISH_KEY, on ? '1' : '0') } catch { /* storage blocked */ }
  changed()
}

interface State {
  media: { volume: number; status: string; timeElapsed?: number }
  playlist: { currentTrack: number | null }
  tracks?: Record<number, { duration?: number | null } | undefined>
}

interface Store {
  getState(): State
  dispatch(action: { type: string; [k: string]: unknown }): void
  subscribe?(fn: () => void): () => void
}

let store: Store | null = null
let mode: SleepMode = 'off'
let endsAt = 0
let trackId: number | null = null
/** Last position seen while waiting for the track's end. */
let lastElapsed = 0
/** The awaited track is over; stop as soon as the next one sounds. */
let ended = false
let endedAt = 0
/** Ticks in a row that found the player stopped. */
let idleTicks = 0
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
  lastElapsed = 0
  ended = false
  idleTicks = 0
  changed()
}

function stop(type: 'PAUSE' | 'STOP') {
  // Off first: the store calls back into the timer on every dispatch.
  mode = 'off'
  store?.dispatch({ type })
  restoreVolume()
  changed()
}

/** The current track's length; 0 for a radio stream, which has no end. */
function trackLength(s: State): number {
  const id = s.playlist.currentTrack
  const d = Number(id == null ? 0 : s.tracks?.[id]?.duration)
  return Number.isFinite(d) && d > 0 ? d : 0
}

/** The same entry began again: repeat with a single track in the playlist. */
function startedOver(s: State): boolean {
  const now = s.media.timeElapsed ?? 0
  const before = lastElapsed
  lastElapsed = now
  const length = trackLength(s)
  return length > 4 && before > length - 2 && now < 2
}

/** One step of the timer; runs every second and on player changes. Exported for tests. */
export function tickSleepTimer(now = Date.now(), settled = true): void {
  if (!store || mode === 'off') return
  const s = store.getState()
  if (mode === 'track') {
    const position = s.media.timeElapsed ?? 0
    if (!ended && (s.playlist.currentTrack !== trackId || startedOver(s))) {
      ended = true
      endedAt = position
      // The next track has to start before it can be stopped: keep it silent.
      if (fadeFrom === null) fadeFrom = s.media.volume
      store.dispatch({ type: 'SET_VOLUME', volume: 0 })
    }
    if (ended) {
      // Webamp loads and starts a track in several steps, and a stop between
      // them is lost. Once the position moves, the sound is really on.
      const sounding = s.media.status === 'PLAYING' && position > 0 && position !== endedAt
      if (sounding && settled) stop('STOP')
      else if (sounding) setTimeout(() => tickSleepTimer(), 0)
      return
    }
    // Webamp is also "stopped" for a moment between tracks: it is the end of
    // the playlist only when it lasts.
    if (s.media.status !== 'STOPPED') idleTicks = 0
    else if (settled && ++idleTicks > 2) { mode = 'off'; changed() }
    return
  }
  const msLeft = endsAt - now
  if (getFinishTrack() && s.media.status === 'PLAYING' && trackLength(s) > 0) {
    // Switched on during the fade: the track goes on at full volume.
    restoreVolume()
    if (msLeft <= 0) setSleepTimer('track')
    return
  }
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
  // Waiting for a track's end: react at once, or the next one is heard.
  s.subscribe?.(() => { if (mode === 'track') tickSleepTimer(Date.now(), false) })
}

/** For tests: forget the store and the timer. */
export function resetSleepTimer(): void {
  store = null
  mode = 'off'
  endsAt = 0
  trackId = null
  lastElapsed = 0
  ended = false
  idleTicks = 0
  fadeFrom = null
  listeners.clear()
}
