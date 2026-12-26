// Keeps Webamp's play state in step with its <audio> element on the phone.
//
// On Android the WebView handles audio focus itself: another player or a
// phone call pauses the element, and the end of a call resumes it
// (openspec android-background-playback, "Headphones and audio focus").
// Webamp never hears of that, as it does not listen to the element's
// `pause`/`play` events, so its buttons, timer and the media notification
// would still say "playing". This watches every media element that starts
// playing and tells the player store when the element was paused or resumed
// by something other than Webamp.

export type Status = 'PLAYING' | 'PAUSED' | 'STOPPED'

export interface MediaSyncOptions {
  getStatus: () => Status
  dispatch: (action: { type: 'PLAY' | 'PAUSE' }) => void
  /** Prototype to hook, `HTMLMediaElement.prototype` by default (tests pass a fake). */
  proto?: { play: (this: HTMLMediaElement) => Promise<void> | void }
  /** How long to wait before deciding a change came from outside. */
  settleMs?: number
}

/** Starts watching. Returns a function that stops it. */
export function syncExternalPauses(opts: MediaSyncOptions): () => void {
  const proto = opts.proto ?? HTMLMediaElement.prototype
  const settleMs = opts.settleMs ?? 300
  const watched = new WeakSet<object>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let active = true

  const later = (fn: () => void) => {
    const t = setTimeout(() => {
      timers.delete(t)
      if (active) fn()
    }, settleMs)
    timers.add(t)
  }

  const watch = (el: HTMLMediaElement) => {
    if (watched.has(el)) return
    watched.add(el)
    el.addEventListener('pause', () => {
      const src = el.src
      // Webamp pausing, stopping or switching tracks changes its own state
      // or the source first; only a pause it did not ask for is left.
      later(() => {
        if (el.paused && !el.ended && el.src === src && opts.getStatus() === 'PLAYING') {
          opts.dispatch({ type: 'PAUSE' })
        }
      })
    })
    el.addEventListener('play', () => {
      later(() => {
        if (!el.paused && opts.getStatus() === 'PAUSED') {
          opts.dispatch({ type: 'PLAY' })
        }
      })
    })
  }

  const original = proto.play
  proto.play = function (this: HTMLMediaElement) {
    if (active) watch(this)
    return original.call(this)
  }

  return () => {
    active = false
    proto.play = original
    timers.forEach(clearTimeout)
    timers.clear()
  }
}
