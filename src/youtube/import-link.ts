/**
 * Turns a playlist link into a GOAMP playlist: Spotify, Yandex Music and VK by
 * looking their tracks up on YouTube and SoundCloud, YouTube playlists as they are. Used by
 * search, the Playlists window and the YouTube settings.
 */
import { addTrackToPlaylist, createPlaylist, listPlaylists, youtubeGetPlaylist } from '../lib/tauri-ipc'
import { trackNames } from '../player/track-names'
import { importExternalPlaylist, isExternalPlaylist } from './external-import'
import { showStatus } from '../features/autoplay/autoplay-status'
import { errorText } from '../webamp/retro-ui'
import { t } from '../i18n'

export interface LinkImport {
  /** The new playlist; null when nothing was found. */
  playlistId: string | null
  /** What to tell the user. */
  message: string
}

/** What the running import says now; null when there is none. */
let running: string | null = null
export const importProgress = () => running

/**
 * One import at a time, wherever it was started. It goes on when its window
 * is closed; `shown` tells whether that window can still show the outcome.
 */
export async function importByLink(url: string, onProgress: (text: string) => void, shown: () => boolean = () => true): Promise<LinkImport> {
  if (running !== null) {
    return { playlistId: null, message: t('Another playlist is still being imported. Open this link when it is done') }
  }
  running = ''
  try {
    const r = await run(url, (text) => {
      running = text
      onProgress(text)
    })
    if (!shown()) showStatus(r.message)
    return r
  } catch (e) {
    if (!shown()) showStatus(t('Could not import the playlist: {v}', { v: errorText(e) }))
    throw e
  } finally {
    running = null
  }
}

const isYouTube = (url: string) => /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(url)

async function run(url: string, onProgress: (text: string) => void): Promise<LinkImport> {
  if (!isExternalPlaylist(url) && !isYouTube(url)) {
    return { playlistId: null, message: t('Only YouTube, Spotify, Yandex Music and VK playlists can be saved. Paste this link into Search to play it') }
  }
  onProgress(/\/\/([a-z]+\.)?vk\./i.test(url) ? t('Reading the list in the VK window. If VK asks something, answer it there') : t('Fetching the playlist'))
  if (isExternalPlaylist(url)) {
    const r = await importExternalPlaylist(url, ({ done, total }) =>
      onProgress(t('Finding tracks: {done} of {total}', { done, total })),
    )
    if (r.added === 0) return { playlistId: null, message: t('None of the tracks were found') }
    const missing = r.missing.length
      ? ' ' + t('Not found: {list}', {
          list: r.missing.slice(0, 5).map((m) => `${m.artist} – ${m.title}`).join('; ') + (r.missing.length > 5 ? '…' : ''),
        })
      : ''
    // A new playlist is always last.
    const added = (await listPlaylists()).slice(-1)[0]
    return {
      playlistId: added?.id ?? null,
      message: t('Imported {n} tracks into {name}', { n: r.added, name: r.name }) + missing +
        (r.shown ? '. ' + t('The site shows only the first {n} tracks, there may be more', { n: r.shown }) : '') +
        (r.failed ? '. ' + t('The connection failed for {n} tracks: "Find missing" in the playlist looks again', { n: r.failed }) : ''),
    }
  }

  const tracks = await youtubeGetPlaylist(url)
  if (tracks.length === 0) return { playlistId: null, message: t('This playlist has no tracks') }
  const name = `YouTube (${tracks.length})`
  const playlist = await createPlaylist(name)
  for (const track of tracks) {
    await addTrackToPlaylist(playlist.id, {
      ...trackNames(track.channel, track.title),
      duration: track.duration,
      source: 'youtube',
      source_id: track.id,
      genre: track.genre || '',
    })
  }
  return { playlistId: playlist.id, message: t('Imported {n} tracks into {name}', { n: tracks.length, name }) }
}
