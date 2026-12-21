/**
 * "Listening to …" in the user's Discord profile. Off until the user turns it
 * on in Settings: what someone listens to is theirs to share.
 *
 * Follows Webamp's store like the system media panel: a playing track is
 * shown with its elapsed/remaining bar, a pause or stop clears it.
 */
import { invoke } from '@tauri-apps/api/core'
import type Webamp from 'webamp'
import { nowPlayingOf, isSeek } from './system-media'
import { logEvent } from '../lib/event-log'

const SETTING = 'goamp:discord'

export function isDiscordEnabled(): boolean {
  return localStorage.getItem(SETTING) === '1'
}

let refresh: (() => void) | null = null

/** Discord calls run one after another: a clear sent right after a set must
 *  not overtake it on the backend (each runs on its own blocking thread),
 *  or a paused track would stay in the profile. */
let queue: Promise<unknown> = Promise.resolve()
function send(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
  const run = queue.then(() => invoke(cmd, args))
  queue = run.catch(() => {})
  return run
}

export function setDiscordEnabled(on: boolean): void {
  localStorage.setItem(SETTING, on ? '1' : '0')
  if (refresh) refresh()
  else if (!on) send('discord_clear').catch(() => {})
}

export async function discordAvailable(): Promise<boolean> {
  return invoke<boolean>('discord_available').catch(() => false)
}

interface Store {
  getState(): any
  subscribe(cb: () => void): () => void
}

/** When the track started and when it ends, in Unix ms, for Discord's bar. */
export function times(now: number, posSecs: number, durationSecs: number | null): { startedMs: number; endsMs: number | null } {
  const startedMs = Math.round(now - posSecs * 1000)
  return { startedMs, endsMs: durationSecs ? Math.round(startedMs + durationSecs * 1000) : null }
}

export function initDiscordPresence(webamp: Webamp): () => void {
  const store = (webamp as unknown as { store?: Store }).store
  if (!store) return () => {}
  let last = ''
  let warned = false
  let lastPos = 0
  let lastAt = Date.now()

  const update = () => {
    const state = store.getState()
    const playing = state?.media?.status === 'PLAYING'
    const id = state?.playlist?.currentTrack
    const info = playing && isDiscordEnabled() ? nowPlayingOf(id != null ? state?.tracks?.[id] : null) : null
    // Discord draws the bar itself: send again only on a new track or a seek
    // (it accepts a few updates per 20 seconds)
    const pos = Number(state?.media?.timeElapsed ?? 0)
    const now = Date.now()
    const seeked = playing && isSeek(lastPos, pos, now - lastAt)
    lastPos = pos
    lastAt = now
    const key = info ? `${id}|${info.title}|${info.artist}` : ''
    if (key === last && !seeked) return
    last = key
    if (!info) {
      send('discord_clear').catch(() => {})
      return
    }
    const { startedMs, endsMs } = times(Date.now(), Number(state.media.timeElapsed ?? 0), info.durationSecs)
    send('discord_set_activity', { title: info.title, artist: info.artist, coverUrl: info.coverUrl, startedMs, endsMs })
      .then(() => { warned = false })
      .catch((e) => {
        // Discord closed or not installed: say so once, try again with the next change
        if (!warned) logEvent('warn', 'discord.set_activity', { error: e })
        warned = true
      })
  }
  refresh = () => { last = '#'; update() }
  const unsub = store.subscribe(update)
  return () => { unsub(); refresh = null }
}
