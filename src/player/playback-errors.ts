/**
 * Says why a track did not play. Webamp takes an unplayable track for a
 * finished one and goes on to the next without a word. Its <audio> is not in
 * the document, so its errors do not reach the window's handlers either.
 */
import type Webamp from 'webamp'
import { showStatus } from '../features/autoplay/autoplay-status'
import { logEvent } from '../lib/event-log'
import { t } from '../i18n'

const ABORTED = 1
const DECODE = 3

/** What to tell the listener; null when there is nothing to tell. */
export function playbackError(code: number | undefined, url: string, name: string): string | null {
  if (code === undefined || code === ABORTED || !url || url.startsWith('data:')) return null
  const online = /goampaudio|^https?:\/\/(?!asset\.localhost)/i.test(url)
  const why = code === DECODE
    ? t('the sound is damaged')
    : online
      ? t('the sound did not load. Check the internet and try again')
      : t('the file is missing, damaged, or in a format GOAMP cannot play')
  return t('Could not play {name}: {v}', { name, v: why })
}

export function initPlaybackErrors(webamp: Webamp): void {
  const w = webamp as any
  const audio: HTMLMediaElement | undefined = w.media?._source?._audio
  audio?.addEventListener(
    'error',
    () => {
      // Read before Webamp moves on to the next track: capture runs first.
      const state = w.store?.getState()
      const track = state?.tracks?.[state?.playlist?.currentTrack]
      const url = String(track?.url ?? audio.src)
      const name = [track?.artist, track?.title || track?.defaultName].filter(Boolean).join(' - ') || t('this track')
      const text = playbackError(audio.error?.code, url, name)
      if (!text) return
      logEvent('error', 'media_load', { message: `MediaError ${audio.error?.code}: ${audio.error?.message ?? ''}` })
      showStatus(text)
    },
    { capture: true },
  )
}
