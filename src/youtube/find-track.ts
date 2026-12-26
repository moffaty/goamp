/**
 * Finding a track by its names: the user's own files first, then YouTube, then
 * SoundCloud, where many independent artists put what YouTube does not have.
 */
import { invoke } from '@tauri-apps/api/core'
import type { LibraryPage } from '../services/LibraryService'
import { logError } from '../lib/errors'
import { pickMatch, type Wanted } from './match'
import { extractAudioUrl, searchYoutube, type SearchSource, type YoutubeResult } from './youtube-service'

export interface Found {
  source: 'local' | 'youtube'
  /** A path on disk or a YouTube id, as playlists keep them. */
  source_id: string
  duration: number
  genre: string
}

export interface FindDeps {
  library: (query: string) => Promise<LibraryPage>
  search: (query: string, source: SearchSource) => Promise<YoutubeResult[]>
  /** Downloads a page's sound and answers with the file. */
  download: (url: string) => Promise<string>
}

const real: FindDeps = {
  library: (query) => invoke<LibraryPage>('library_search', { query, limit: 20 }),
  search: (query, source) => searchYoutube(query, 8, source),
  download: extractAudioUrl,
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
  if (failed) throw failed
  return null
}
