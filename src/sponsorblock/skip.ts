/**
 * Skips the parts of YouTube tracks that SponsorBlock users marked: the
 * talking and skits around the song in a music video, sponsor reads,
 * self-promotion and "subscribe" reminders. The backend looks the segments
 * up (`get_skip_segments`); this module watches the position and jumps over
 * a segment once per play, so seeking back into it plays it.
 */

import { t } from '../i18n'
import { invoke } from '@tauri-apps/api/core'
import type Webamp from 'webamp'
import { showStatus } from '../features/autoplay/autoplay-status'

export interface SkipSegment {
  start: number
  end: number
  category: string
}

const SETTING = 'goamp:sponsorblock'
/** Don't bother with the last half second of a segment. */
const TAIL = 0.5

const LABELS: Record<string, string> = {
  music_offtopic: 'non-music part',
  sponsor: 'sponsor',
  selfpromo: 'self-promotion',
  interaction: 'subscribe reminder',
}

export function isSkipEnabled(): boolean {
  return localStorage.getItem(SETTING) !== '0'
}

export function setSkipEnabled(on: boolean): void {
  localStorage.setItem(SETTING, on ? '1' : '0')
}

/**
 * The YouTube video id in a track URL: the last path part of a
 * `goampaudio` stream URL, or the `<id>.<ext>` name of a downloaded file.
 */
export function videoIdFromUrl(url: string): string | null {
  let path = url.split(/[?#]/)[0] ?? ''
  try {
    path = decodeURIComponent(path)
  } catch {
    /* keep it as is */
  }
  const last = path.replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? ''
  const name = url.includes('goampaudio') ? last : last.replace(/\.(opus|m4a|webm|mp3|ogg|aac)$/i, '')
  return /^[A-Za-z0-9_-]{11}$/.test(name) ? name : null
}

/** Index of the segment to jump over at `pos`, or -1. */
export function segmentAt(segments: SkipSegment[], pos: number, done: Set<number>): number {
  return segments.findIndex((s, i) => !done.has(i) && pos >= s.start && pos < s.end - TAIL)
}

interface WebampStore {
  getState(): any
  subscribe(cb: () => void): () => void
}

/** Watch Webamp's player and skip marked segments. Called once at start. */
export function initSponsorBlock(webamp: Webamp): () => void {
  const store = (webamp as unknown as { store?: WebampStore }).store
  if (!store) return () => {}

  let key = ''
  let segments: SkipSegment[] = []
  let done = new Set<number>()

  return store.subscribe(() => {
    const state = store.getState()
    const id = state?.playlist?.currentTrack
    const track = id != null ? state?.tracks?.[id] : null
    const url = String(track?.url ?? '')
    const nextKey = `${id}:${url}`
    if (nextKey !== key) {
      key = nextKey
      segments = []
      done = new Set()
      const videoId = isSkipEnabled() ? videoIdFromUrl(url) : null
      if (videoId) {
        invoke<SkipSegment[]>('get_skip_segments', { videoId })
          .then((segs) => {
            if (key === nextKey) segments = segs
          })
          .catch(() => {
            /* no segments: play the whole track */
          })
      }
      return
    }

    if (segments.length === 0 || state?.media?.status !== 'PLAYING') return
    const pos = Number(state.media.timeElapsed ?? 0)
    const i = segmentAt(segments, pos, done)
    if (i < 0) return
    done.add(i)
    const seg = segments[i]!
    const length = Number(state.media.length ?? track?.duration ?? 0)
    const target = length > 0 ? Math.min(seg.end, length - 0.25) : seg.end
    if (target > pos) webamp.seekForward(target - pos)
    const label = LABELS[seg.category]
    showStatus(t("Skipped: {v}", { v: label ? t(label) : seg.category }))
  })
}
