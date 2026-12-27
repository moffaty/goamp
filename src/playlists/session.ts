/**
 * Keeps the player's queue between launches. It is saved shortly after every
 * change, not on exit: a crash, a shutdown or the tray's Quit would skip that.
 */
import type Webamp from 'webamp'
import type { PlaylistService } from '../services/PlaylistService'
import type { TrackInput } from '../services/interfaces'
import { logEvent } from '../lib/event-log'
import { videoIdFromUrl } from '../sponsorblock/skip'
import { chapterOfEntry, restoreChapter, type Chapter } from '../youtube/chapters'
import { savedStation, stationUrl } from '../radio/radio-queue'
import { savedTrackUrl } from './track-url'

const INDEX_KEY = 'goamp:session-index'
const AUTOPLAY_QUEUE_KEY = 'goamp:autoplay:queue'
const SAVE_DELAY = 1000

interface Store {
  getState(): any
  dispatch(action: unknown): void
  subscribe(cb: () => void): () => void
}

/** Files opened from memory are gone after a restart, and so are radio streams: see `savedStation`. */
function survivesRestart(url: string): boolean {
  return url !== '' && !/^(blob|data):/i.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url)
}

/** Videos autoplay added: it brings those back itself, but only while it is on. */
function autoplayVideos(): Set<string> {
  try {
    if (JSON.parse(localStorage.getItem('goamp:autoplay') ?? 'null') !== '1') return new Set()
    const saved = JSON.parse(localStorage.getItem(AUTOPLAY_QUEUE_KEY) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.map((s) => String(s?.videoId)) : [])
  } catch {
    return new Set()
  }
}

/** A song of a long video is saved as the video's address and its place in it. */
const PART = /#goamp-part=([\d.]+)-([\d.]+)$/

const partOf = (address: string): Chapter | null => {
  const m = PART.exec(address)
  return m ? { start: Number(m[1]), end: Number(m[2]), title: '' } : null
}

/** Where a track of the player comes from; null when it cannot be played again later. */
export function sourceOf(id: number, url: string): { source: 'radio' | 'youtube' | 'local'; source_id: string } | null {
  const station = savedStation(url)
  if (station) return { source: 'radio', source_id: station }
  if (!survivesRestart(url)) return null
  const part = chapterOfEntry(id)
  return {
    source: videoIdFromUrl(url) ? 'youtube' : 'local',
    source_id: part ? `${url}#goamp-part=${part.start}-${part.end}` : url,
  }
}

/** The queue as it is saved, and the place of the current track in it. */
export function queueOf(state: any, skip = autoplayVideos()): { tracks: TrackInput[]; index: number } {
  const tracks: TrackInput[] = []
  let index = -1
  for (const id of state?.playlist?.trackOrder ?? []) {
    const track = state.tracks?.[id]
    const url = String(track?.url ?? '')
    const from = sourceOf(id, url)
    if (!from || (from.source === 'youtube' && skip.has(videoIdFromUrl(url)!))) continue
    tracks.push({
      title: track.title ?? track.defaultName ?? '',
      artist: track.artist ?? '',
      duration: Number(track.duration) || 0,
      ...from,
    })
    if (id === state.playlist.currentTrack) index = tracks.length - 1
  }
  return { tracks, index }
}

/** Where a saved track plays from; null for a station that cannot be put on air again. */
export function entryUrl(source: string, sourceId: string): string | null {
  return source === 'radio' ? stationUrl(sourceId) : savedTrackUrl(source, sourceId.replace(PART, ''))
}

/** Songs of a long video play their own part of it again. */
export function restoreParts(ids: Array<number | undefined>, saved: Array<{ source_id: string; title: string }>): void {
  saved.forEach((s, i) => {
    const part = partOf(s.source_id)
    const id = ids[i]
    if (part && id != null) restoreChapter(id, { ...part, title: s.title })
  })
}

/** A track of the player the way playlists keep it: a whole video by its id. */
export function asSaved(track: TrackInput): TrackInput {
  if (track.source === 'radio' || PART.test(track.source_id)) return track
  return { ...track, source_id: videoIdFromUrl(track.source_id) ?? track.source_id }
}

let saveNow: () => Promise<void> = async () => {}

/** Saves a change that is still waiting to be saved. */
export function saveSessionNow(): Promise<void> {
  return saveNow()
}

async function restore(webamp: Webamp, store: Store, playlists: PlaylistService): Promise<void> {
  // Sessions saved by 0.1.2 and older also hold the hint of an empty player.
  const index = Number(localStorage.getItem(INDEX_KEY) ?? 0)
  const rows = (await playlists.loadSession()).filter((s) => !/^(blob|data):/i.test(s.source_id))
  const urls = rows.map((s) => entryUrl(s.source, s.source_id))
  const saved = rows.filter((_, i) => urls[i] !== null)
  if (saved.length === 0) return
  store.dispatch({ type: 'REMOVE_ALL_TRACKS' })
  webamp.appendTracks(
    saved.map((s) => ({
      url: urls[rows.indexOf(s)]!,
      duration: s.duration,
      metaData: { artist: s.artist, title: s.title },
    })) as any,
  )
  // Loads the track without playing it, so Play goes on from there.
  const order: number[] = store.getState().playlist.trackOrder
  restoreParts(order, saved)
  store.dispatch({ type: 'BUFFER_TRACK', id: order[saved.indexOf(rows[index]!)] ?? order[0] })
}

/** Brings the last queue back, then keeps saving it. Returns a stop function. */
export async function initSession(webamp: Webamp, playlists: PlaylistService): Promise<() => void> {
  const store = (webamp as unknown as { store?: Store }).store
  if (!store) return () => {}
  let ready = true
  try {
    await restore(webamp, store, playlists)
  } catch (error) {
    // Do not write over a queue that could not be read.
    ready = false
    logEvent('error', 'session.restore', { error })
  }

  const seen = () => {
    const s = store.getState()
    return [s?.playlist?.trackOrder, s?.tracks, s?.playlist?.currentTrack]
  }
  let last = seen()
  let lastJson = JSON.stringify(queueOf(store.getState()).tracks)
  let timer: ReturnType<typeof setTimeout> | null = null

  const save = async () => {
    if (timer) clearTimeout(timer)
    timer = null
    const { tracks, index } = queueOf(store.getState())
    localStorage.setItem(INDEX_KEY, String(Math.max(0, index)))
    const json = JSON.stringify(tracks)
    if (json === lastJson) return
    try {
      await playlists.saveSession(tracks)
      lastJson = json
    } catch (error) {
      logEvent('error', 'session.save', { error })
    }
  }

  const unsubscribe = store.subscribe(() => {
    const now = seen()
    if (now.every((v, i) => v === last[i])) return
    last = now
    ready = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void save(), SAVE_DELAY)
  })
  saveNow = async () => {
    if (ready) await save()
  }
  return () => {
    unsubscribe()
    if (timer) clearTimeout(timer)
    saveNow = async () => {}
  }
}
