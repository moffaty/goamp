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
import { chapterOfEntry } from '../youtube/chapters'

export interface SkipSegment {
  start: number
  end: number
  category: string
}

const SETTING = 'goamp:sponsorblock'
/** Don't bother with the last half second of a segment. */
const TAIL = 0.5
/** A jump into a file that is still loading is lost: repeat it this often… */
const RETRY_MS = 500
/** …and for this long. */
const GIVE_UP_MS = 15_000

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
 * `goampaudio` stream URL, or the `<id>.<ext>` name of a file in a cache
 * folder. Elsewhere it is a file of the user's own, like Everlasting.mp3.
 */
export function videoIdFromUrl(url: string): string | null {
  let path = url.split(/[?#]/)[0] ?? ''
  try {
    path = decodeURIComponent(path)
  } catch {
    /* keep it as is */
  }
  if (!url.includes('goampaudio') && !/[/\\][^/\\]*cache[^/\\]*[/\\]/i.test(path)) return null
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
  const { store, media } = webamp as unknown as {
    store?: WebampStore
    media?: { timeElapsed(): number; seekToTime(seconds: number): void }
  }
  if (!store || !media) return () => {}

  let key = ''
  let segments: SkipSegment[] = []
  let done = new Set<number>()
  let jump: { segment: SkipSegment; to: number; since: number; tried: number } | null = null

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
      jump = null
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
    // Segments count from the start of the video, the player from the start of
    // the song when the video is split into songs.
    const offset = chapterOfEntry(id)?.start ?? 0
    // Ask the player itself: the store moves to the new place on every seek,
    // even when the file was still loading and the seek was lost.
    const elapsed = media.timeElapsed()
    // Not started yet, or a song still on the way to its place in the video.
    if (!(elapsed > 0)) return
    const pos = elapsed + offset
    const now = Date.now()
    if (!jump) {
      const i = segmentAt(segments, pos, done)
      if (i < 0) return
      done.add(i)
      const segment = segments[i]!
      const length = Number(track?.duration ?? state.media.length ?? 0)
      const to = length > 0 ? Math.min(segment.end, offset + length - 0.25) : segment.end
      if (to <= pos) return
      jump = { segment, to, since: now, tried: 0 }
    }
    if (pos >= jump.to - 1 || now - jump.since > GIVE_UP_MS) {
      const landed = pos >= jump.to - 1
      const { category } = jump.segment
      jump = null
      const label = LABELS[category]
      if (landed) showStatus(t("Skipped: {v}", { v: label ? t(label) : category }))
      return
    }
    if (now - jump.tried < RETRY_MS) return
    jump.tried = now
    media.seekToTime(jump.to - offset)
  })
}
