/**
 * Long YouTube videos (mixes, live sets, full albums) often list their songs
 * as chapters. When such a video starts playing, its playlist entry is split
 * into one entry per chapter: same file, each with its own start, end and
 * title. Then next/prev, the sleep timer's "after this track", scrobbling
 * and lyrics all work per song.
 *
 * A chapter entry seeks to its start when it begins playing and moves on to
 * the next entry when it reaches its end.
 */

import { invoke } from '@tauri-apps/api/core'
import type Webamp from 'webamp'
import { videoIdFromUrl } from '../sponsorblock/skip'

export interface Chapter {
  start: number
  end: number
  title: string
}

const SETTING = 'goamp:chapters'
/** Shorter videos are songs, not mixes. */
export const MIN_SPLIT_SECONDS = 8 * 60

export function isChaptersEnabled(): boolean {
  return localStorage.getItem(SETTING) !== '0'
}

export function setChaptersEnabled(on: boolean): void {
  localStorage.setItem(SETTING, on ? '1' : '0')
}

const TRACK_NUMBER = /^\s*\d{1,3}\s*[.)\-:]?\s+/

/** True when every chapter starts with a track number, like "01 Song". */
export function allNumbered(chapters: Chapter[]): boolean {
  return chapters.length > 0 && chapters.every((c) => TRACK_NUMBER.test(c.title))
}

/**
 * Artist and title of a chapter. "Artist - Song" is split and, when the
 * chapters are numbered, the track number ("01 ", "3. ") is dropped;
 * otherwise the video's artist is kept.
 */
export function chapterTags(
  chapter: string,
  videoArtist: string,
  numbered = true,
): { artist: string; title: string } {
  const clean = (numbered ? chapter.replace(TRACK_NUMBER, '') : chapter).trim() || chapter.trim()
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(clean)
  if (m) return { artist: m[1]!.trim(), title: m[2]!.trim() }
  return { artist: videoArtist, title: clean }
}

/** Only worth splitting: a long video with at least two chapters. */
export function shouldSplit(duration: number, chapters: Chapter[]): boolean {
  return duration >= MIN_SPLIT_SECONDS && chapters.length >= 2
}

interface Track {
  url?: string
  duration?: number | null
  artist?: string | null
  title?: string | null
  defaultName?: string | null
}

interface Store {
  getState(): any
  dispatch(action: any): void
  subscribe(cb: () => void): () => void
}

let nextId = 2_000_000_000

function setTags(store: Store, id: number, artist: string, title: string) {
  store.dispatch({
    type: 'SET_MEDIA_TAGS',
    id,
    artist,
    title,
    album: null,
    sampleRate: 44000,
    bitrate: 192000,
    numberOfChannels: 2,
  })
}

/** Playlist entry id → the part of the file it plays. */
const chapterOf = new Map<number, Chapter>()

/** Playlist entry id → the video it was split from; one object per split. */
const wholeOf = new Map<number, { artist: string; title: string }>()

/** The video a chapter entry belongs to, as it was named before the split. */
export function wholeVideoOfEntry(id: number): { artist: string; title: string } | undefined {
  return wholeOf.get(id)
}

/** The part of a long video a playlist entry plays, if it is one. */
export function chapterOfEntry(id: number): Chapter | undefined {
  return chapterOf.get(id)
}

/** Watch Webamp's player: split long videos and play chapters. */
export function initChapters(webamp: Webamp): () => void {
  const store = (webamp as unknown as { store?: Store }).store
  if (!store) return () => {}

  chapterOf.clear()
  wholeOf.clear()
  const asked = new Set<string>()
  let current: number | null = null
  let sought = false
  let lastSeek = 0
  /** The new entry's file has started over: positions are its own now. */
  let restarted = false
  let leaving = false

  const split = (id: number, track: Track, chapters: Chapter[]) => {
    const state = store.getState()
    const at = state.playlist.trackOrder.indexOf(id)
    if (at < 0 || chapterOf.has(id)) return
    const videoArtist = String(track.artist ?? '').trim() || 'YouTube'
    const numbered = allNumbered(chapters)
    const whole = { artist: String(track.artist ?? ''), title: String(track.title ?? track.defaultName ?? '') }
    chapters.forEach((ch, i) => {
      const { artist, title } = chapterTags(ch.title, videoArtist, numbered)
      let entry = id
      if (i > 0) {
        entry = nextId++
        store.dispatch({
          type: 'ADD_TRACK_FROM_URL',
          id: entry,
          url: track.url,
          defaultName: `${artist} - ${title}`,
          // The whole file's length: Webamp seeks by a share of it.
          duration: track.duration ?? null,
          atIndex: at + i,
        })
      }
      setTags(store, entry, artist, title)
      chapterOf.set(entry, ch)
      wholeOf.set(entry, whole)
    })
    sought = false
    // The file is already playing from its start: no reload to wait for.
    restarted = true
  }

  return store.subscribe(() => {
    const state = store.getState()
    const id: number | null = state?.playlist?.currentTrack ?? null
    const track: Track | null = id != null ? state?.tracks?.[id] : null
    if (id !== current) {
      current = id
      sought = false
      lastSeek = 0
      restarted = false
      leaving = false
      if (id == null || !track || chapterOf.has(id) || !isChaptersEnabled()) return
      const videoId = videoIdFromUrl(String(track.url ?? ''))
      const key = `${id}:${videoId}`
      if (!videoId || asked.has(key)) return
      asked.add(key)
      invoke<Chapter[]>('get_chapters', { videoId })
        .then((chapters) => {
          const length = Number(track.duration ?? store.getState().media?.length ?? 0)
          if (shouldSplit(length, chapters)) split(id, track, chapters)
        })
        .catch(() => {
          /* no chapters: the video plays whole */
        })
      return
    }

    const ch = id != null ? chapterOf.get(id) : undefined
    if (!ch || state?.media?.status !== 'PLAYING') return
    const pos = Number(state.media.timeElapsed ?? 0)
    // Right after a switch the position is still the previous entry's,
    // often the same file: wait for this one to start over.
    if (!restarted) {
      if (pos >= 1) return
      restarted = true
    }
    // Started from the top of the file: jump to the chapter's start. The
    // file may still be loading, so try again until the jump lands.
    if (!sought) {
      if (ch.start <= 1 || pos >= ch.start - 1) {
        sought = true
      } else if (Date.now() - lastSeek > 500) {
        lastSeek = Date.now()
        webamp.seekForward(ch.start - pos)
      }
      return
    }
    if (!leaving && pos >= ch.end - 0.25) {
      leaving = true
      const order: number[] = state.playlist.trackOrder
      const last = order.indexOf(id!) === order.length - 1 && !state.media.repeat
      if (last) store.dispatch({ type: 'STOP' })
      else webamp.nextTrack()
    }
  })
}
