/**
 * Importing a Spotify or Yandex Music playlist: its track names are read from
 * the link, each track is looked up on YouTube, and the matches become a GOAMP
 * playlist. Tracks with no good match are listed, not guessed.
 */
import { invoke } from '@tauri-apps/api/core'
import { searchYoutube, type YoutubeResult } from './youtube-service'
import { logError } from '../lib/errors'
import { t } from '../i18n'

export interface ImportedTrack {
  artist: string
  title: string
  /** seconds, 0 when unknown */
  duration: number
}

export interface ImportedPlaylist {
  name: string
  service: 'spotify' | 'yandex'
  tracks: ImportedTrack[]
}

/** A link this importer understands (the backend checks it again). */
export function isExternalPlaylist(url: string): boolean {
  return /^https?:\/\/(open\.spotify\.com\/(intl-[a-z-]+\/)?(playlist|album)\/|music\.yandex\.[a-z]+\/(users\/[^/]+\/playlists\/\d+|playlists\/|album\/\d+\/?(\?|$)))/i.test(url.trim())
}

/**
 * The YouTube result for a track: the first of the top results whose length
 * is within 15 s (or 10 %) of the original, or the first one when the length
 * is unknown. Null when none fits: better left out than the wrong song.
 */
export function pickMatch(track: ImportedTrack, results: YoutubeResult[]): YoutubeResult | null {
  if (!track.duration) return results[0] ?? null
  const slack = Math.max(15, track.duration * 0.1)
  return results.find((r) => r.duration > 0 && Math.abs(r.duration - track.duration) <= slack) ?? null
}

export interface ImportProgress {
  done: number
  total: number
}

export interface ImportResult {
  name: string
  added: number
  missing: ImportedTrack[]
}

/** Reads the playlist, finds its tracks on YouTube three at a time, saves the matches. */
export async function importExternalPlaylist(
  url: string,
  onProgress: (p: ImportProgress) => void,
  deps: {
    fetchList?: (url: string) => Promise<ImportedPlaylist>
    search?: (q: string) => Promise<YoutubeResult[]>
    save?: (name: string, tracks: Array<{ track: ImportedTrack; match: YoutubeResult }>) => Promise<void>
  } = {},
): Promise<ImportResult> {
  const fetchList = deps.fetchList ?? ((u) => invoke<ImportedPlaylist>('external_playlist', { url: u }))
  const search = deps.search ?? ((q) => searchYoutube(q, 5))
  const save = deps.save ?? savePlaylist
  const list = await fetchList(url)
  const found: Array<{ track: ImportedTrack; match: YoutubeResult } | null> = new Array(list.tracks.length).fill(null)
  let next = 0
  let done = 0
  onProgress({ done, total: list.tracks.length })
  const worker = async () => {
    while (next < list.tracks.length) {
      const i = next++
      const track = list.tracks[i]!
      try {
        const match = pickMatch(track, await search(`${track.artist} ${track.title}`.trim()))
        if (match) found[i] = { track, match }
      } catch (e) {
        logError(e, 'import.search')
      }
      onProgress({ done: ++done, total: list.tracks.length })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  const matched = found.filter((f): f is { track: ImportedTrack; match: YoutubeResult } => f != null)
  const name = `${list.name} (${list.service === 'spotify' ? 'Spotify' : t('Yandex Music')})`
  if (matched.length) await save(name, matched)
  return { name, added: matched.length, missing: list.tracks.filter((_, i) => !found[i]) }
}

async function savePlaylist(name: string, tracks: Array<{ track: ImportedTrack; match: YoutubeResult }>): Promise<void> {
  const { createPlaylist, addTrackToPlaylist } = await import('../lib/tauri-ipc')
  const playlist = await createPlaylist(name)
  for (const { track, match } of tracks) {
    await addTrackToPlaylist(playlist.id, {
      // The original names: the YouTube title often carries "(Official Video)"
      title: track.title,
      artist: track.artist || match.channel,
      duration: match.duration,
      source: 'youtube',
      source_id: match.id,
      genre: match.genre || '',
    })
  }
}
