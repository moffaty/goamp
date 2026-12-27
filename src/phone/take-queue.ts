/**
 * Taking the computer's queue over to the phone: what comes from the internet
 * plays here as it is, songs that are files on the computer are looked up.
 */
import type { QueueItem } from '../remote/host'
import { entryUrl, restoreParts } from '../playlists/session'
import { seekTo } from '../media/system-media'
import type { Found } from '../youtube/find-track'
import type { Wanted } from '../youtube/match'

interface Store {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(cb: () => void): () => void
}

export interface Taken {
  /** The computer's number of the entry. */
  id: number
  url: string
  duration: number
  metaData: { artist: string; title: string }
  source_id: string
}

export const onComputerOnly = (x: QueueItem) => !x.source

/** What to look a file up by. Files without tags are often named "Artist - Title.mp3". */
export function wantedOf(x: QueueItem): Wanted {
  const name = x.name.replace(/\.(mp3|flac|ogg|opus|m4a|aac|wav|wma|webm)$/i, '')
  const m = x.artist ? null : /^(?:\d+[.\s]+)?(.+?)\s+[-–—]\s+(.+)$/.exec(name)
  return { artist: x.artist || (m?.[1] ?? ''), title: m?.[2] ?? name, duration: x.length }
}

/** The phone's queue in the computer's order, without what was not found. */
export function takeTracks(items: QueueItem[], found: Map<number, Found>): Taken[] {
  const out: Taken[] = []
  for (const x of items) {
    const f = found.get(x.id)
    const source = x.source || f?.source
    const source_id = x.source ? x.source_id : f?.source_id
    const url = source && source_id ? entryUrl(source, source_id) : null
    if (!url) continue
    out.push({ id: x.id, url, duration: x.length || f?.duration || 0, metaData: { artist: x.artist, title: x.name }, source_id: source_id! })
  }
  return out
}

/** Whether the phone has a queue of its own that would be lost. */
export function hasOwnQueue(webamp: unknown): boolean {
  const s = (webamp as { store?: Store }).store?.getState()
  return !!s?.playlist.trackOrder.some((id: number) => !/^data:/.test(String(s.tracks[id]?.url ?? '')))
}

/** Replaces the phone's queue and plays on from the same place. */
export function playTaken(webamp: any, tracks: Taken[], current: number | null, position: number, play: boolean): void {
  const store: Store = webamp.store
  store.dispatch({ type: 'REMOVE_ALL_TRACKS' })
  webamp.appendTracks(tracks.map(({ url, duration, metaData }) => ({ url, duration: duration || undefined, metaData })))
  const order: number[] = store.getState().playlist.trackOrder
  restoreParts(order, tracks.map((x) => ({ source_id: x.source_id, title: x.metaData.title })))
  const at = tracks.findIndex((x) => x.id === current)
  const id = order[Math.max(0, at)]
  if (id === undefined) return
  store.dispatch({ type: play ? 'PLAY_TRACK' : 'BUFFER_TRACK', id })
  // A few seconds are not worth a jump, and a station has no place to go to.
  if (at < 0 || !play || position < 3 || !(tracks[at]!.duration > position)) return
  const over = setTimeout(() => stop(), 30_000)
  const stop = store.subscribe(() => {
    const s = store.getState()
    if (s.playlist.currentTrack !== id) { clearTimeout(over); stop() }
    // Webamp says PLAYING before there is sound, and a jump then is lost.
    else if (s.media.status === 'PLAYING' && s.media.timeElapsed > 0) { clearTimeout(over); stop(); seekTo(webamp, position) }
  })
}
