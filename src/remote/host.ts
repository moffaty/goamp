/**
 * The computer's side of the phone remote: asks about new phones, does what an
 * allowed phone wants, and tells it what plays (src-tauri/src/lan_remote).
 */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type Webamp from 'webamp'
import { isMobile } from '../lib/platform'
import { seekTo } from '../media/system-media'
import { askYes } from '../webamp/ask'
import { showStatus } from '../features/autoplay/autoplay-status'
import { t } from '../i18n'

type Cmd = { c: string; v?: number }

interface Store {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(cb: () => void): () => void
}

/** The phone gets at most this much of a long queue, around what plays. */
const QUEUE = 500

const nameOf = (x: any) => ({
  title: String(x?.title || x?.defaultName || t('Unknown Track')).slice(0, 200),
  artist: String(x?.artist ?? '').slice(0, 200),
})

export function snapshot(state: any) {
  const id: number | null = state.playlist.currentTrack ?? null
  const x = id === null ? null : state.tracks[id]
  const m = state.media
  return {
    ...(x ? nameOf(x) : { title: '', artist: '' }),
    length: Number.isFinite(x?.duration) && x.duration > 0 ? x.duration : 0,
    position: Math.max(0, Number(m.timeElapsed) || 0),
    playing: m.status === 'PLAYING',
    volume: Math.round(Math.min(100, Math.max(0, m.volume))),
    shuffle: !!m.shuffle,
    repeat: !!m.repeat,
    current: id,
  }
}

export function queueSnapshot(state: any): { id: number; title: string }[] {
  const { trackOrder, currentTrack } = state.playlist
  const from = Math.max(0, Math.min(trackOrder.indexOf(currentTrack) - 50, trackOrder.length - QUEUE))
  return trackOrder.slice(from, from + QUEUE).map((id: number) => {
    const { title, artist } = nameOf(state.tracks[id])
    return { id, title: artist ? `${artist} - ${title}` : title }
  })
}

export function runCommand(webamp: Webamp, cmd: Cmd): void {
  const store = (webamp as unknown as { store: Store }).store
  const playing = store.getState().media.status === 'PLAYING'
  switch (cmd.c) {
    // Webamp's own pause() plays when nothing plays.
    case 'play': if (!playing) webamp.play(); break
    case 'pause': if (playing) webamp.pause(); break
    case 'next': webamp.nextTrack(); break
    case 'prev': webamp.previousTrack(); break
    case 'shuffle': store.dispatch({ type: 'TOGGLE_SHUFFLE' }); break
    case 'repeat': store.dispatch({ type: 'TOGGLE_REPEAT' }); break
    case 'seek': seekTo(webamp, cmd.v!); break
    case 'volume': store.dispatch({ type: 'SET_VOLUME', volume: cmd.v }); break
    // Only what is in the queue now.
    case 'item': if (store.getState().playlist.trackOrder.includes(cmd.v)) store.dispatch({ type: 'PLAY_TRACK', id: cmd.v })
  }
}

export function initRemoteHost(webamp: Webamp): void {
  const store = (webamp as unknown as { store?: Store }).store
  if (isMobile() || !store) return
  let phones = 0
  let timer = 0
  let sent: { state: string; order: unknown; tracks: unknown } = { state: '', order: null, tracks: null }

  const push = () => {
    timer = 0
    if (!phones) return
    const s = store.getState()
    const playing = snapshot(s)
    const text = JSON.stringify(playing)
    if (text !== sent.state) void invoke('lan_remote_state', { playing }).catch(() => {})
    if (s.playlist.trackOrder !== sent.order || s.tracks !== sent.tracks) void invoke('lan_remote_queue', { items: queueSnapshot(s) }).catch(() => {})
    sent = { state: text, order: s.playlist.trackOrder, tracks: s.tracks }
  }
  store.subscribe(() => { if (phones && !timer) timer = window.setTimeout(push, 200) })

  void listen<string[]>('lan-remote-connected', ({ payload }) => {
    if (payload.length > phones) showStatus(t('{name} controls this player', { name: payload[payload.length - 1]! }))
    phones = payload.length
    sent = { state: '', order: null, tracks: null }
    push()
  })
  void listen<Cmd>('lan-remote-cmd', ({ payload }) => runCommand(webamp, payload))

  let asking = 0
  void listen<{ id: number; name: string; code: string }>('lan-remote-ask', async ({ payload: { id, name, code } }) => {
    asking = id
    const answer = askYes(t('{name} wants to control this player and see what plays', { name }), t('Allow'), {
      title: t('Control from a phone'),
      code: `${code.slice(0, 3)} ${code.slice(3)}`,
      note: t('Allow it only if the phone shows the same number'),
      no: t('Do not allow'),
    })
    // It comes unasked: a key pressed at that moment must not allow anything.
    document.querySelector<HTMLElement>('dialog.goamp-ask button[type="button"]')?.focus()
    const allow = await answer
    if (asking === id) asking = 0
    void invoke('lan_remote_answer', { id, allow }).catch(() => {})
  })
  // The phone has gone or the time is over.
  void listen<number>('lan-remote-ask-over', ({ payload }) => {
    if (asking === payload) document.querySelector('dialog.goamp-ask')?.dispatchEvent(new Event('cancel', { cancelable: true }))
  })
}
