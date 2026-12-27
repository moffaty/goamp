import { convertFileSrc } from '@tauri-apps/api/core'
import { localAudioSrc } from '../lib/audio-src'

/**
 * The address a saved track plays from. Playlists hold three kinds of
 * `source_id`: a bare YouTube id (imports), a path on disk, or an address
 * the player already used (`http…`, `asset://`, `goampaudio://`).
 */
export function savedTrackUrl(source: string, sourceId: string): string {
  if (!sourceId || /^(https?|asset|goampaudio):\/\//i.test(sourceId)) return sourceId
  if (source === 'youtube' && /^[\w-]{11}$/.test(sourceId)) return convertFileSrc(sourceId, 'goampaudio')
  return localAudioSrc(sourceId)
}
