/**
 * The line an empty player shows ("Ctrl+Y to search…"). It is a silent track,
 * so it has to leave the queue as soon as there is music in it.
 */

// ponytail: 44-byte silent WAV. An empty url makes webamp's <audio> raise
// MEDIA_ERR_SRC_NOT_SUPPORTED on every cold start; a valid zero-sample source
// keeps the placeholder row without the error.
export const HINT_URL =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

interface Store {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(cb: () => void): () => void
}

export function initHintTrack(webamp: unknown): () => void {
  const store = (webamp as { store?: Store } | null)?.store
  if (!store) return () => {}
  let order: number[] | null = null
  return store.subscribe(() => {
    const now: number[] = store.getState()?.playlist?.trackOrder ?? []
    if (now === order) return
    order = now
    // Webamp adds tracks one by one and then starts one: look after that.
    queueMicrotask(() => {
      const { playlist, tracks } = store.getState()
      const hints = playlist.trackOrder.filter((id: number) => tracks[id]?.url === HINT_URL)
      if (hints.length === 0 || hints.length === playlist.trackOrder.length) return
      const wasCurrent = playlist.currentTrack == null || hints.includes(playlist.currentTrack)
      store.dispatch({ type: 'REMOVE_TRACKS', ids: hints })
      // Load the first real track, so that Play plays it.
      if (wasCurrent) store.dispatch({ type: 'BUFFER_TRACK', id: store.getState().playlist.trackOrder[0] })
    })
  })
}
