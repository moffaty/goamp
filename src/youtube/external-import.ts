/**
 * Importing a Spotify, Yandex Music or VK playlist: its track names are read
 * from the link, each track is looked up (see find-track.ts), and the list
 * becomes a GOAMP playlist. Tracks nobody has are kept in it without a source,
 * so they can be looked for again.
 */
import { invoke } from '@tauri-apps/api/core'
import { findTrack, type Found } from './find-track'
import type { Wanted } from './match'
import type { Offer } from '../p2p/network'
import { logError } from '../lib/errors'
import { t } from '../i18n'

export type ImportedTrack = Wanted

export interface ImportedPlaylist {
  name: string
  service: 'spotify' | 'yandex' | 'vk'
  tracks: ImportedTrack[]
  /** The service showed only the beginning, or may have. */
  partial: boolean
}

/** The `source` of a playlist track that was not found anywhere yet. */
export const MISSING = 'missing'

const LINKS = [
  /^https?:\/\/open\.spotify\.com\/(intl-[a-z-]+\/)?(playlist|album)\//i,
  /^https?:\/\/music\.yandex\.[a-z]+\/(users\/[^/]+\/playlists\/\d+|playlists\/|album\/\d+\/?(\?|$))/i,
  /^https?:\/\/(www\.|m\.)?vk\.(ru|com)\/(music\/(playlist|album)\/-?\d+_\d+|.*audio_playlist-?\d+_\d+)/i,
]

/** A link this importer understands (the backend checks it again). */
export function isExternalPlaylist(url: string): boolean {
  return LINKS.some((link) => link.test(url.trim()))
}

export interface ImportProgress {
  done: number
  total: number
}

export interface ImportResult {
  name: string
  added: number
  /** Kept in the playlist without a source until the user agrees to get them. */
  offers: { track: ImportedTrack; offer: Offer }[]
  missing: ImportedTrack[]
  /** Tracks the service showed, when that may not be all of them; otherwise 0. */
  shown: number
  /** Of the missing: how many could not be looked up at all. */
  failed: number
}

type Entry = { track: ImportedTrack; found: Found | null }

/** Looks tracks up three at a time. Throws when nothing was found because nothing could be asked. */
export async function findAll(
  tracks: Wanted[],
  onProgress: (p: ImportProgress) => void,
  find: (track: Wanted) => Promise<Found | null> = findTrack,
  onFound: (index: number, found: Found) => Promise<void> = async () => {},
  /** Counts lookups that failed, as apart from songs that are not there. */
  stats = { failed: 0 },
): Promise<Array<Found | null>> {
  const found: Array<Found | null> = new Array(tracks.length).fill(null)
  let next = 0
  let done = 0
  let failed: unknown = null
  onProgress({ done, total: tracks.length })
  const worker = async () => {
    while (next < tracks.length) {
      const i = next++
      try {
        const match = await find(tracks[i]!)
        if (match) {
          await onFound(i, match)
          found[i] = match
        }
      } catch (e) {
        failed = e
        stats.failed++
        logError(e, 'import.search')
      }
      onProgress({ done: ++done, total: tracks.length })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  if (failed && !found.some(Boolean)) throw failed
  return found
}

/** Reads the playlist, finds its tracks and saves them all in their order. */
export async function importExternalPlaylist(
  url: string,
  onProgress: (p: ImportProgress) => void,
  deps: {
    fetchList?: (url: string) => Promise<ImportedPlaylist>
    find?: (track: Wanted) => Promise<Found | null>
    save?: (name: string, tracks: Entry[]) => Promise<void>
  } = {},
): Promise<ImportResult> {
  const fetchList = deps.fetchList ?? ((u) => invoke<ImportedPlaylist>('external_playlist', { url: u }))
  const save = deps.save ?? savePlaylist
  const list = await fetchList(url)
  const stats = { failed: 0 }
  const found = await findAll(list.tracks, onProgress, deps.find, undefined, stats)
  const offers = list.tracks.flatMap((track, i) => (found[i]?.offer ? [{ track, offer: found[i].offer }] : []))
  const added = found.filter(Boolean).length - offers.length
  const service = { spotify: 'Spotify', yandex: t('Yandex Music'), vk: 'VK' }[list.service]
  const name = `${list.name} (${service})`
  if (added || offers.length) await save(name, list.tracks.map((track, i) => ({ track, found: found[i] ?? null })))
  return { name, added, offers, missing: list.tracks.filter((_, i) => !found[i]), shown: list.partial ? list.tracks.length : 0, failed: stats.failed }
}

async function savePlaylist(name: string, tracks: Entry[]): Promise<void> {
  const { createPlaylist, addTrackToPlaylist } = await import('../lib/tauri-ipc')
  const playlist = await createPlaylist(name)
  for (const { track, found } of tracks) {
    await addTrackToPlaylist(playlist.id, {
      // The original names: a YouTube title often carries "(Official Video)"
      title: track.title,
      artist: track.artist,
      duration: found?.duration ?? track.duration,
      source: found && !found.offer ? found.source : MISSING,
      source_id: found?.source_id ?? '',
      genre: found?.genre ?? '',
    })
  }
}
