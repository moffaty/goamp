/**
 * Says why a track did not play. Webamp takes an unplayable track for a
 * finished one and goes on to the next without a word. Its <audio> is not in
 * the document, so its errors do not reach the window's handlers either.
 */
import type Webamp from 'webamp'
import { showStatus } from '../features/autoplay/autoplay-status'
import { errorReason } from '../lib/errors'
import { logEvent } from '../lib/event-log'
import { isMobile } from '../lib/platform'
import { openNetworkSearch } from '../p2p/NetworkPanel'
import { savedStation } from '../radio/radio-queue'
import { t } from '../i18n'

const ABORTED = 1
const DECODE = 3
const ONLINE = /goampaudio|^https?:\/\/(?!asset\.localhost)/i
/** Loading an online track again after a hiccup. */
const RETRIES = 2
const RETRY_DELAY = 1000
/** A track that failed this long ago gets its retries anew. */
const RETRY_MEMORY = 60_000
/** So many online tracks in a row that do not load: the rest would not either. */
const GIVE_UP_AFTER = 3

/** What to tell the listener; null when there is nothing to tell. */
export function playbackError(code: number | undefined, url: string, name: string): string | null {
  if (code === undefined || code === ABORTED || !url || url.startsWith('data:')) return null
  const online = ONLINE.test(url)
  const why = code === DECODE
    ? t('the sound is damaged')
    : online
      ? t('the sound did not load. Check the internet and try again')
      : t('the file is missing, damaged, or in a format GOAMP cannot play')
  return t('Could not play {name}: {v}', { name, v: why })
}

/**
 * Why GOAMP's own stream gave no sound, in words. The <audio> knows only that
 * it failed; the stream answers with yt-dlp's reason.
 */
export async function streamReason(url: string): Promise<string | null> {
  if (!/goampaudio/i.test(url)) return null
  try {
    const res = await fetch(url, { headers: { Range: 'bytes=0-0' } })
    return res.ok ? null : errorReason(await res.text())
  } catch {
    return null
  }
}

export function initPlaybackErrors(webamp: Webamp): void {
  const w = webamp as any
  const audio: HTMLMediaElement | undefined = w.media?._source?._audio
  if (!audio) return
  let retried = { id: null as unknown, times: 0, at: 0 }
  let failed = 0
  audio.addEventListener('playing', () => { failed = 0 })
  audio.addEventListener(
    'error',
    (event) => {
      // Read before Webamp moves on to the next track: capture runs first.
      const state = w.store?.getState()
      const id = state?.playlist?.currentTrack
      const track = state?.tracks?.[id]
      const url = String(track?.url ?? audio.src)
      const name = [track?.artist, track?.title || track?.defaultName].filter(Boolean).join(' - ') || t('this track')
      const code = audio.error?.code
      const text = playbackError(code, url, name)
      if (!text) return
      logEvent('error', 'media_load', { message: `MediaError ${code}: ${audio.error?.message ?? ''}` })
      const online = ONLINE.test(url)

      if (online && code !== DECODE) {
        if (retried.id !== id || Date.now() - retried.at > RETRY_MEMORY) retried = { id, times: 0, at: 0 }
        if (retried.times < RETRIES) {
          retried = { id, times: retried.times + 1, at: Date.now() }
          // Webamp must not hear of it: it would go on to the next track.
          event.stopImmediatePropagation()
          const at = audio.currentTime
          setTimeout(() => {
            const now = w.store?.getState()
            // Another track was picked meanwhile, and it loads by itself.
            if (now?.playlist?.currentTrack !== id || !audio.error) return
            if (at > 0) audio.addEventListener('loadedmetadata', () => { audio.currentTime = at }, { once: true })
            audio.load()
            if (now.media?.status === 'PLAYING') audio.play().catch(() => {})
          }, RETRY_DELAY)
          return
        }
      }

      // Other users may have what its site has no more.
      const song = { artist: String(track?.artist ?? ''), title: String(track?.title ?? ''), duration: Number(track?.duration) || 0 }
      const search = online && !savedStation(url) && !isMobile() && song.artist && song.title
        ? { label: t('Search the network'), run: () => openNetworkSearch(song) }
        : undefined
      void streamReason(online ? url : '').then((why) =>
        showStatus(why ? `${t('Could not play {name}', { name })}. ${why}` : text, false, search))
      if (!online) return
      failed++
      if (failed < GIVE_UP_AFTER) return
      failed = 0
      event.stopImmediatePropagation()
      w.store?.dispatch({ type: 'STOP' })
    },
    { capture: true },
  )
}
