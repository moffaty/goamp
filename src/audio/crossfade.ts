// Crossfade between tracks. Webamp plays through a single <audio> element,
// so the overlap is made with a second one: a few seconds before the end, a
// "tail" element picks up the rest of the current track and fades out, while
// Webamp moves on to the next track and fades in. Both go through Webamp's
// volume node, so the volume knob and the leveler apply to both.

import { getSleepTimer } from './sleep-timer'
import { chapterOfEntry } from '../youtube/chapters'

const STORAGE_KEY = 'goamp:crossfade'
/** Seconds offered in Settings; 0 is off. */
export const CROSSFADE_CHOICES = [0, 2, 4, 6, 8, 10]
/** How far ahead the tail starts, to cover the time it takes to load. */
const LEAD = 0.3

export function getCrossfadeSeconds(storage: Pick<Storage, 'getItem'> = localStorage): number {
  try {
    const n = Number(storage.getItem(STORAGE_KEY))
    return CROSSFADE_CHOICES.includes(n) ? n : 0
  } catch {
    return 0
  }
}

export function setCrossfadeSeconds(secs: number, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, String(secs))
  } catch {
    /* storage blocked: applies until restart */
  }
}

interface PlaylistState {
  playlist: { trackOrder: number[]; currentTrack: number | null }
  media: { status: string; repeat: boolean; shuffle: boolean; volume: number }
  tracks: Record<number, { url?: string }>
}

/** Whether Webamp's next track exists after the current one. */
export function hasNextTrack(s: PlaylistState): boolean {
  const { trackOrder, currentTrack } = s.playlist
  if (currentTrack == null || trackOrder.length < 2) return false
  if (s.media.repeat || s.media.shuffle) return true
  return trackOrder.indexOf(currentTrack) < trackOrder.length - 1
}

/** The next entry is the next song of the same long video: it runs on by itself. */
export function sameVideoNext(s: PlaylistState): boolean {
  const { trackOrder, currentTrack } = s.playlist
  if (currentTrack == null || s.media.shuffle || !chapterOfEntry(currentTrack)) return false
  const next = trackOrder[trackOrder.indexOf(currentTrack) + 1]
  return next != null && s.tracks[next]?.url === s.tracks[currentTrack]?.url
}

/** Whether to start the crossfade now. */
export function shouldStart(o: { secs: number; elapsed: number; duration: number; playing: boolean; hasNext: boolean }): boolean {
  if (o.secs <= 0 || !o.playing || !o.hasNext) return false
  // Streams and very short tracks play to the end as before.
  if (!Number.isFinite(o.duration) || o.duration < o.secs * 2 + 1) return false
  const left = o.duration - o.elapsed
  return left > 0.5 && left <= o.secs
}

interface Graph {
  _context: AudioContext
  _balance: AudioNode
  _gainNode: AudioNode
  timeElapsed(): number
  duration(): number
}

interface WebampLike {
  media?: Partial<Graph>
  store?: { getState(): PlaylistState }
  nextTrack?: () => void
}

/** Starts watching for track ends. Does nothing without Webamp's audio graph. */
export function initCrossfade(webamp: unknown, storage: Pick<Storage, 'getItem'> = localStorage): void {
  const w = webamp as WebampLike | null
  const media = w?.media
  const ctx = media?._context
  const balance = media?._balance
  const volume = media?._gainNode
  const store = w?.store
  if (!ctx || !balance || !volume || !store || !w?.nextTrack || typeof ctx.createGain !== 'function') return

  // Webamp: balance -> volume. Now: balance -> fade -> volume, so the next
  // track can fade in.
  const fadeIn = ctx.createGain()
  balance.disconnect(volume)
  balance.connect(fadeIn)
  fadeIn.connect(volume)

  let handledFor: number | null = null
  let tail: { audio: HTMLAudioElement; source: MediaElementAudioSourceNode; gain: GainNode } | null = null

  const dropTail = () => {
    if (!tail) return
    tail.audio.pause()
    tail.source.disconnect()
    tail.gain.disconnect()
    tail.audio.removeAttribute('src')
    tail = null
  }

  const start = (s: PlaylistState, secs: number) => {
    const id = s.playlist.currentTrack
    const url = id != null ? s.tracks[id]?.url : undefined
    if (!url) return
    // A song inside a long video counts from its own start; the tail plays the file.
    const offset = chapterOfEntry(id!)?.start ?? 0
    const elapsed = media.timeElapsed!() + offset
    const duration = media.duration!() + offset
    const audio = document.createElement('audio')
    audio.crossOrigin = 'anonymous'
    audio.preload = 'auto'
    const source = ctx.createMediaElementSource(audio)
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(gain)
    gain.connect(volume)
    dropTail()
    tail = { audio, source, gain }
    const mine = tail

    // If the tail does not start in time, the track just ends as before.
    const giveUp = setTimeout(() => { if (tail === mine) dropTail() }, 2000)
    audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.min(elapsed + LEAD, duration) }, { once: true })
    audio.addEventListener('playing', () => {
      clearTimeout(giveUp)
      if (tail !== mine) return
      // Next was pressed while the tail was loading: that was the change.
      if (store.getState().playlist.currentTrack !== id) return dropTail()
      const now = ctx.currentTime
      const left = Math.max(0.5, Math.min(secs, duration - audio.currentTime))
      gain.gain.setValueAtTime(1, now)
      gain.gain.linearRampToValueAtTime(0, now + left)
      fadeIn.gain.cancelScheduledValues(now)
      fadeIn.gain.setValueAtTime(0, now)
      fadeIn.gain.linearRampToValueAtTime(1, now + secs)
      w.nextTrack!()
      setTimeout(() => { if (tail === mine) dropTail() }, (left + 0.5) * 1000)
    }, { once: true })
    audio.src = url
    void audio.play().catch(() => { if (tail === mine) dropTail() })
  }

  setInterval(() => {
    const s = store.getState()
    const id = s.playlist.currentTrack
    const playing = s.media.status === 'PLAYING'
    // Paused or stopped: the tail stops too, and the next track is not muted.
    if (!playing && tail) {
      dropTail()
      fadeIn.gain.cancelScheduledValues(ctx.currentTime)
      fadeIn.gain.setValueAtTime(1, ctx.currentTime)
    }
    const secs = getCrossfadeSeconds(storage)
    const elapsed = media.timeElapsed!()
    const duration = media.duration!()
    // Played again from the start (or seeked back): it may fade again.
    if (id === handledFor && duration - elapsed > secs + 1) handledFor = null
    if (id === handledFor) return
    // The sleep timer stops after this track: let it end instead of starting
    // the next one over its last seconds.
    if (getSleepTimer().mode === 'track') return
    const go = shouldStart({
      secs,
      elapsed,
      duration,
      playing,
      hasNext: hasNextTrack(s) && !sameVideoNext(s),
    })
    if (!go) return
    handledFor = id
    start(s, secs)
  }, 200)
}
