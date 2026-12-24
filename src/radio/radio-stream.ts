/**
 * Plays a live radio stream in Webamp's <audio>.
 *
 * Given the stream's address directly, Chromium reads far ahead to look for
 * the end of the file before it makes a sound, and a live stream has none. So
 * the bytes are fetched here and handed over through a MediaSource, which
 * plays as soon as there is something to play. Formats it does not take (Ogg)
 * get the plain address.
 */
import { logError } from '../lib/errors'

/** Sound kept behind the current position; the rest is freed. */
const KEEP_BEHIND = 30
/** Play after a pause goes on live, not from where it stopped. */
const MAX_LAG = 15
const LIVE_EDGE = 2

export interface RadioStream {
  /** What goes into the playlist entry. */
  url: string
  /** The format, when the stream can be opened again from it; else null. */
  type: string | null
}

export interface StreamDeps {
  /** Puts the station on air and answers with its local address. */
  start(): Promise<string>
  /** Nobody listens any more: another track plays, or the entry is gone. */
  onLeft(): void
  /** The station went away for good, or could not be started again. */
  onLost(error: unknown): void
  /** Playing again after another track or a restart. */
  onBack(): void
}

/** The type MediaSource knows the format by, or null when it does not take it. */
export function mseType(contentType: string | null): string | null {
  if (typeof MediaSource === 'undefined') return null
  const type = (contentType ?? '').split(';')[0]!.trim()
  return (type === 'audio/mpeg' || type === 'audio/aac') && MediaSource.isTypeSupported(type) ? type : null
}

async function open(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal })
  if (!response.ok || !response.body) throw new Error((await response.text().catch(() => '')) || `HTTP ${response.status}`)
  return response
}

/** Seconds to jump to so that playback is live, or null when it already is. */
export function liveJump(position: number, buffered: Pick<TimeRanges, 'length' | 'start' | 'end'>): number | null {
  if (buffered.length === 0) return null
  const last = buffered.length - 1
  const end = buffered.end(last)
  if (end - position <= MAX_LAG && position >= buffered.start(0)) return null
  return Math.max(buffered.start(last), end - LIVE_EDGE)
}

/** Connects to a station. Fails when it does not answer, so nothing is queued. */
export async function openRadioStream(deps: StreamDeps): Promise<RadioStream> {
  const abort = new AbortController()
  const address = await deps.start()
  const ready = await open(address, abort.signal)
  const type = mseType(ready.headers.get('Content-Type'))
  if (!type) {
    abort.abort()
    return { url: address, type: null }
  }
  return { url: streamUrl(deps, type, { ready, abort }), type }
}

/** An address for a station from the last launch: it connects once played. */
export function reviveRadioStream(deps: StreamDeps, type: string): string | null {
  return mseType(type) ? streamUrl(deps, type) : null
}

function streamUrl(deps: StreamDeps, type: string, first?: { ready: Response; abort: AbortController }): string {
  let ready = first?.ready ?? null
  let abort = first?.abort ?? new AbortController()
  const source = new MediaSource()
  let audio: HTMLMediaElement | null = null

  const pump = async (response: Response, signal: AbortSignal) => {
    const buffer = source.addSourceBuffer(type)
    // One song after another without gaps, whatever times the frames carry.
    if (buffer.mode !== 'sequence') buffer.mode = 'sequence'
    const settled = () =>
      new Promise<void>((resolve, reject) => {
        buffer.addEventListener('updateend', () => resolve(), { once: true })
        buffer.addEventListener('error', () => reject(new Error('the stream could not be decoded')), { once: true })
      })
    const free = async (behind: number) => {
      const until = (audio?.currentTime ?? 0) - behind
      const { buffered } = buffer
      if (buffered.length === 0 || until <= buffered.start(0) + 1) return false
      const done = settled()
      buffer.remove(0, until)
      await done
      return true
    }
    const reader = response.body!.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (signal.aborted) return
      if (done) throw new Error('the stream ended')
      for (let tries = 0; ; tries++) {
        try {
          const appended = settled()
          appended.catch(() => {})
          buffer.appendBuffer(value as BufferSource)
          await appended
          break
        } catch (e) {
          if (signal.aborted) return
          if ((e as Error)?.name !== 'QuotaExceededError' || tries > 1) throw e
          // Paused for long: what is kept is old, and Play goes on live.
          if (!(await free(1))) {
            const { buffered } = buffer
            const cleared = settled()
            buffer.remove(0, buffered.end(buffered.length - 1))
            await cleared
          }
        }
        if (signal.aborted) return
      }
      if (buffer.buffered.length && (audio?.currentTime ?? 0) - buffer.buffered.start(0) > KEEP_BEHIND * 2) {
        await free(KEEP_BEHIND)
      }
    }
  }

  const goLive = () => {
    const el = audio
    if (!el) return
    const to = liveJump(el.currentTime, el.buffered)
    if (to !== null) el.currentTime = to
  }

  /** A track is loaded without playing at the start: nobody listens yet. */
  const played = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (!audio?.paused) return resolve()
      audio.addEventListener('play', () => resolve(), { once: true, signal })
    })

  let opened = 0
  source.addEventListener('sourceopen', () => {
    const mine = ++opened
    if (mine > 1) abort = new AbortController()
    const { signal } = abort
    void (async () => {
      try {
        // The first time the station already answers. Later the player came
        // back to this entry, and the station has to be put on air again.
        let response = ready
        ready = null
        if (!response) {
          await played(signal)
          if (signal.aborted) return
          response = await open(await deps.start(), signal)
          if (signal.aborted) return
          deps.onBack()
        }
        await pump(response, signal)
      } catch (e) {
        if (signal.aborted) return
        logError(e, 'radio.stream')
        deps.onLost(e)
      }
    })()
  })
  source.addEventListener('sourceclose', () => {
    abort.abort()
    audio?.removeEventListener('play', goLive)
    audio = null
    deps.onLeft()
  })

  const url = URL.createObjectURL(source)
  elements.set(url, (el) => {
    audio?.removeEventListener('play', goLive)
    audio = el
    el.addEventListener('play', goLive)
  })
  return url
}

/** Streams by address, each told which <audio> plays it. */
const elements = new Map<string, (el: HTMLMediaElement) => void>()

/**
 * Tells a stream about the <audio> it plays in. A MediaSource is not told, and
 * Webamp's element is not in the document, so it announces itself.
 */
export function bindRadioElement(el: HTMLMediaElement | null | undefined): void {
  el?.addEventListener('loadstart', () => elements.get(el.src)?.(el))
}
