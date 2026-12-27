import { skinName } from '../skins/skin-museum'
import { open } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import { track, trackError } from '../lib/analytics'
import { toWebampTracks } from './tracks'
import { settings } from '../services/index'
import { errorReason } from '../lib/errors'
import { hideAutoplayStatus, showStatus } from '../features/autoplay/autoplay-status'
import { t } from '../i18n'
import type Webamp from 'webamp'
import { isMobile } from '../lib/platform'

/** Says on screen what could not be done; the log gets the original error. */
function failed(e: unknown, action: string, what: string): void {
  trackError(e, { action })
  showStatus(`${what}. ${errorReason(e)}`)
}

const AUDIO_EXTENSIONS = ['mp3', 'flac', 'ogg', 'wav', 'opus', 'm4a', 'aac']

/**
 * A readable name for a file the Android picker returned as a content URI,
 * whose last segment is often "primary:Music/Artist - Title.mp3" or just
 * "audio:1234".
 */
export function titleFromUri(uri: string): string {
  const last = decodeURIComponent(uri.split('/').pop() ?? uri)
  const name = last.split(/[:/]/).pop() || last
  return name.replace(/\.[a-z0-9]{2,4}$/i, '') || 'Unknown Track'
}

/**
 * Android: the picker returns content URIs that neither the Rust side nor
 * the asset protocol can open, so the file is read through the fs plugin
 * and played from a blob URL. Tags and duration come from Webamp itself.
 */
async function blobUrl(uri: string, type: string): Promise<string> {
  const { readFile } = await import('@tauri-apps/plugin-fs')
  const bytes = await readFile(uri)
  return URL.createObjectURL(new Blob([bytes], { type }))
}

async function openFilesOnPhone(webamp: Webamp, paths: string[]): Promise<void> {
  const tracks = await Promise.all(
    paths.map(async (uri) => ({
      metaData: { artist: '', title: titleFromUri(uri) },
      url: await blobUrl(uri, 'audio/*'),
    })),
  )
  webamp.setTracksToPlay(tracks as any)
  track('files_opened', { track_count: tracks.length })
}

export async function openFolder(webamp: Webamp): Promise<void> {
  const selected = await open({ directory: true, multiple: false, title: t('Choose a music folder') })
  if (!selected) return
  const path = typeof selected === 'string' ? selected : selected[0]
  if (!path) return
  showStatus(t('Reading the folder'))
  try {
    const tracks = await settings.scanDirectory(path)
    if (tracks.length === 0) {
      showStatus(t('No music in this folder'))
      return
    }
    hideAutoplayStatus()
    webamp.setTracksToPlay(toWebampTracks(tracks))
    track('folder_opened', { track_count: tracks.length })
  } catch (e) { failed(e, 'open_folder', t('Could not open the folder')) }
}

export async function openFiles(webamp: Webamp): Promise<void> {
  const selected = await open({
    multiple: true, title: t('Choose audio files'),
    filters: [{ name: t('Audio'), extensions: AUDIO_EXTENSIONS }],
  })
  if (!selected) return
  const paths = Array.isArray(selected) ? selected : [selected]
  if (isMobile()) {
    try { await openFilesOnPhone(webamp, paths) }
    catch (e) { failed(e, 'open_files', t('Could not open the files')) }
    return
  }
  try {
    const metas = await Promise.all(paths.map((p) => settings.readMetadata(p)))
    webamp.setTracksToPlay(toWebampTracks(metas))
    track('files_opened', { track_count: metas.length })
  } catch (e) { failed(e, 'open_files', t('Could not open the files')) }
}

export async function loadSkin(): Promise<void> {
  const selected = await open({
    multiple: false, title: t('Choose a Winamp skin (.wsz)'),
    // Android knows no type for .wsz and would show such files greyed out.
    ...(isMobile() ? {} : { filters: [{ name: t('Winamp skin'), extensions: ['wsz', 'zip'] }] }),
  })
  if (!selected) return
  const path = typeof selected === 'string' ? selected : selected[0]
  if (!path) return
  try {
    const { applySkin } = await import('../skins/SkinsPanel')
    let done: boolean
    if (isMobile()) {
      const { readFile } = await import('@tauri-apps/plugin-fs')
      const bytes = await readFile(path)
      // Not an address: only the kept copy of the file can be loaded again.
      done = await applySkin({ url: `file:${path}`, name: skinName(titleFromUri(path)) }, new Uint8Array(bytes).buffer)
    } else {
      done = await applySkin({ url: convertFileSrc(path), name: skinName(path.split(/[\\/]/).pop() ?? '') })
    }
    if (done) track('skin_loaded')
  }
  catch (e) { failed(e, 'load_skin', t('Could not load the skin')) }
}
