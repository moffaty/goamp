/**
 * Keeps the system's media panel in step with the player: the Windows volume
 * overlay and lock screen, the Linux media applet, the macOS Now Playing
 * widget. They show the title, artist, cover and a seek bar, and their
 * buttons (and the media keys) control GOAMP.
 *
 * Webamp's store is the one source: whatever starts, pauses or seeks a track
 * (its own buttons, media keys, the sleep timer, chapters) is picked up here.
 */
import { invoke } from '@tauri-apps/api/core'
import type Webamp from 'webamp'
import { videoIdFromUrl } from '../sponsorblock/skip'

interface Store {
  getState(): any
  subscribe(cb: () => void): () => void
}

export interface NowPlaying {
  title: string
  artist: string
  album: string | null
  coverUrl: string | null
  durationSecs: number | null
}

/** The cover the system can show: YouTube's thumbnail for a YouTube track. */
export function coverFor(url: string): string | null {
  const id = videoIdFromUrl(url)
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null
}

/** What the system panel shows for a playlist entry. */
export function nowPlayingOf(track: any): NowPlaying | null {
  if (!track) return null
  const url = String(track.url ?? '')
  const name = String(track.defaultName ?? '').trim()
  let title = String(track.title ?? '').trim() || name || url.split('/').pop() || 'GOAMP'
  let artist = String(track.artist ?? '').trim()
  // Untagged entries are often named "Artist - Title"
  const m = !artist ? /^(.+?)\s+[-–—]\s+(.+)$/.exec(title) : null
  if (m) [artist, title] = [m[1]!.trim(), m[2]!.trim()]
  const duration = Number(track.duration)
  return {
    title: title.slice(0, 200),
    artist: artist.slice(0, 200),
    album: String(track.album ?? '').trim() || null,
    coverUrl: coverFor(url),
    durationSecs: Number.isFinite(duration) && duration > 0 ? duration : null,
  }
}

/** A jump in position bigger than normal playback: someone seeked. */
export function isSeek(prev: number, now: number, elapsedMs: number): boolean {
  return Math.abs(now - prev - elapsedMs / 1000) > 2
}

export function initSystemMedia(webamp: Webamp): () => void {
  const store = (webamp as unknown as { store?: Store }).store
  if (!store) return () => {}
  let lastMeta = ''
  let lastStatus = ''
  let lastPos = 0
  let lastAt = Date.now()

  const send = (cmd: string, args: Record<string, unknown>) => {
    invoke(cmd, args).catch(() => {
      /* no media panel on this system (or in the browser) */
    })
  }

  return store.subscribe(() => {
    const state = store.getState()
    const id = state?.playlist?.currentTrack
    const info = nowPlayingOf(id != null ? state?.tracks?.[id] : null)
    if (info) {
      const key = JSON.stringify(info)
      if (key !== lastMeta) {
        lastMeta = key
        send('update_media_metadata', {
          title: info.title,
          artist: info.artist,
          album: info.album,
          coverUrl: info.coverUrl,
          durationSecs: info.durationSecs,
        })
      }
    }
    const status: string = state?.media?.status ?? 'STOPPED'
    const pos = Number(state?.media?.timeElapsed ?? 0)
    const now = Date.now()
    const seeked = status === 'PLAYING' && isSeek(lastPos, pos, now - lastAt)
    if (status !== lastStatus || seeked) {
      lastStatus = status
      send('update_media_playback', { playing: status === 'PLAYING', positionSecs: pos })
    }
    lastPos = pos
    lastAt = now
  })
}

/** The system's seek bar was moved: go there. */
export function seekTo(webamp: Webamp, seconds: number): void {
  const store = (webamp as unknown as { store?: Store }).store
  const pos = Number(store?.getState()?.media?.timeElapsed ?? 0)
  if (Number.isFinite(seconds) && seconds >= 0) webamp.seekForward(seconds - pos)
}
