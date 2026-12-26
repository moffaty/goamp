// "Play next": puts a track right after the one playing. Webamp's public API
// only appends, so this dispatches the same actions its appendTracks does,
// with the insert position set.

export interface NextTrack {
  url: string
  duration?: number
  metaData: { artist?: string; title?: string }
}

interface WebampStore {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
}

/** Ids far above Webamp's own counter (which starts at 0), so they never clash. */
let nextId = 1_000_000_000

/** Index right after the current track, or the end when nothing is current. */
export function playNextIndex(order: number[], current: number | null | undefined): number {
  const i = current == null ? -1 : order.indexOf(current)
  return i < 0 ? order.length : i + 1
}

const storeOf = (webamp: unknown) => (webamp as { store?: WebampStore } | null)?.store

/** Inserts `track` after the current one. Returns false without a Webamp store. */
export function playNext(webamp: unknown, track: NextTrack): boolean {
  return insertNext(storeOf(webamp), track) !== null
}

/** Inserts `track` after the current one and plays it; the rest of the playlist stays. */
export function playNow(webamp: unknown, track: NextTrack): boolean {
  const store = storeOf(webamp)
  const id = insertNext(store, track)
  if (!store || id === null) return false
  store.dispatch({ type: 'PLAY_TRACK', id })
  return true
}

function insertNext(store: WebampStore | undefined, track: NextTrack): number | null {
  if (!store) return null
  const playlist = store.getState()?.playlist
  const atIndex = playNextIndex(playlist?.trackOrder ?? [], playlist?.currentTrack)
  const id = nextId++
  const { artist, title } = track.metaData
  store.dispatch({ type: 'ADD_TRACK_FROM_URL', url: track.url, duration: track.duration, defaultName: title, id, atIndex })
  if (track.duration != null) store.dispatch({ type: 'SET_MEDIA_DURATION', duration: track.duration, id })
  store.dispatch({
    type: 'SET_MEDIA_TAGS',
    id,
    artist,
    title,
    // Placeholders, as Webamp's own appendTracks sets them.
    sampleRate: 44000,
    bitrate: 192000,
    numberOfChannels: 2,
  })
  return id
}

/** Replaces the queue with `tracks` and plays the one at `index`. `onAdded` gets the entries before one starts. */
export function playFrom(webamp: unknown, tracks: NextTrack[], index: number, onAdded?: (ids: number[]) => void): boolean {
  const store = storeOf(webamp)
  if (!store || !tracks[index]) return false
  store.dispatch({ type: 'REMOVE_ALL_TRACKS' })
  ;(webamp as { appendTracks(t: NextTrack[]): void }).appendTracks(tracks)
  const ids: number[] = store.getState().playlist.trackOrder
  onAdded?.(ids)
  store.dispatch({ type: 'PLAY_TRACK', id: ids[index] })
  return true
}
