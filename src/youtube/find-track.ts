/**
 * Finding a track by its names: the user's own files first, then YouTube, then
 * SoundCloud, where many independent artists put what YouTube does not have.
 * What none of them has may be at other GOAMP users.
 */
import { invoke } from '@tauri-apps/api/core'
import type { LibraryPage } from '../services/LibraryService'
import { logError } from '../lib/errors'
import { pickMatch, type Wanted } from './match'
import { offerFor, type Offer } from '../p2p/network'
import { extractAudioUrl, searchYoutube, type SearchSource, type YoutubeResult } from './youtube-service'

export interface Found {
  source: 'local' | 'youtube' | 'network'
  /** A path on disk or a YouTube id, as playlists keep them. Empty for the
   *  network: nothing is downloaded from there before the user agrees. */
  source_id: string
  duration: number
  genre: string
  /** What other GOAMP users have, when nobody else does. */
  offer?: Offer
}

export interface FindDeps {
  library: (query: string) => Promise<LibraryPage>
  search: (query: string, source: SearchSource) => Promise<YoutubeResult[]>
  /** Downloads a page's sound and answers with the file. */
  download: (url: string) => Promise<string>
  /** Other GOAMP users; null too when the user did not allow to ask them. */
  network: (want: Wanted) => Promise<Offer | null>
}

const real: FindDeps = {
  library: (query) => invoke<LibraryPage>('library_search', { query, limit: 20 }),
  search: (query, source) => searchYoutube(query, 8, source),
  download: extractAudioUrl,
  network: offerFor,
}

/** Null when no source has it; throws when none could be asked. */
export async function findTrack(want: Wanted, deps: FindDeps = real): Promise<Found | null> {
  const query = `${want.artist} ${want.title}`.trim()

  try {
    const files = (await deps.library(query)).tracks
    const match = pickMatch(
      want,
      files.map((f) => ({
        id: f.path, title: f.title ?? '', channel: f.artist ?? '', duration: f.duration ?? 0,
        genre: f.genre ?? '', thumbnail: '', source: 'local', webpage_url: '',
      })),
    )
    if (match) return { source: 'local', source_id: match.id, duration: match.duration, genre: match.genre }
  } catch (e) {
    logError(e, 'import.library')
  }

  // Asked together with the services: it needs some seconds.
  const network = deps.network(want).catch((e) => {
    logError(e, 'import.network')
    return null
  })
  let failed: unknown = null
  try {
    const match = pickMatch(want, await deps.search(query, 'youtube'))
    if (match) return { source: 'youtube', source_id: match.id, duration: match.duration, genre: match.genre || '' }
  } catch (e) {
    failed = e
  }

  try {
    const match = pickMatch(want, await deps.search(query, 'soundcloud'))
    if (match) return { source: 'local', source_id: await deps.download(match.webpage_url), duration: match.duration, genre: match.genre || '' }
  } catch (e) {
    logError(e, 'import.soundcloud')
  }
  const offer = await network
  if (offer) return { source: 'network', source_id: '', duration: offer.duration || want.duration, genre: '', offer }
  if (failed) throw failed
  return null
}
