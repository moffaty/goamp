import { rememberSkin } from '../skins/skin-museum'
import { open } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import { track, trackError } from '../lib/analytics'
import { toWebampTracks } from './tracks'
import { settings } from '../services/index'
import type Webamp from 'webamp'
import { isMobile } from '../lib/platform'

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
  const selected = await open({ directory: true, multiple: false, title: 'Select music folder' })
  if (!selected) return
  const path = typeof selected === 'string' ? selected : selected[0]
  if (!path) return
  try {
    const tracks = await settings.scanDirectory(path)
    if (tracks.length === 0) return
    webamp.setTracksToPlay(toWebampTracks(tracks))
    track('folder_opened', { track_count: tracks.length })
  } catch (e) { trackError(e, { action: 'open_folder' }) }
}

export async function openFiles(webamp: Webamp): Promise<void> {
  const selected = await open({
    multiple: true, title: 'Select audio files',
    filters: [{ name: 'Audio', extensions: AUDIO_EXTENSIONS }],
  })
  if (!selected) return
  const paths = Array.isArray(selected) ? selected : [selected]
  if (isMobile()) {
    try { await openFilesOnPhone(webamp, paths) }
    catch (e) { trackError(e, { action: 'open_files' }) }
    return
  }
  try {
    const metas = await Promise.all(paths.map((p) => settings.readMetadata(p)))
    webamp.setTracksToPlay(toWebampTracks(metas))
    track('files_opened', { track_count: metas.length })
  } catch (e) { trackError(e, { action: 'open_files' }) }
}

export async function loadSkin(webamp: Webamp): Promise<void> {
  const selected = await open({
    multiple: false, title: 'Select Winamp skin (.wsz)',
    filters: [{ name: 'Winamp Skin', extensions: ['wsz', 'zip'] }],
  })
  if (!selected) return
  const path = typeof selected === 'string' ? selected : selected[0]
  if (!path) return
  try {
    const url = isMobile() ? await blobUrl(path, 'application/zip') : convertFileSrc(path)
    webamp.setSkinFromUrl(url)
    // A file on disk can be loaded again at the next start; a phone's blob URL cannot.
    if (!isMobile()) rememberSkin({ url, name: path.split(/[\\/]/).pop()?.replace(/\.(wsz|zip)$/i, '') ?? '' })
    track('skin_loaded')
  }
  catch (e) { trackError(e, { action: 'load_skin' }) }
}
