/**
 * Lyrics window: the words of what is playing, from LRCLIB. With time-synced
 * lyrics the line being sung is lit on the LCD and kept in view; otherwise
 * the plain text is shown. It follows track changes while open.
 *
 * Webamp and the backend come in through `LyricsSource`, so the window can be
 * tested without either.
 */
import { invoke } from '@tauri-apps/api/core'
import type Webamp from 'webamp'
import { retroPanel, setTone, errorText, mountPanel } from '../webamp/retro-ui'
import { wireEscape } from '../lib/ui-utils'
import { escapeHtml } from '../lib/ui-utils'
import { parseLrc, lineAt, type LrcLine } from './lrc'
import { t } from '../i18n'

export interface Lyrics {
  synced: string | null
  plain: string | null
  instrumental: boolean
}

export interface NowPlaying {
  /** Changes whenever the track does. */
  id: string
  artist: string
  title: string
  duration?: number
}

export interface LyricsSource {
  current(): NowPlaying | null
  /** Seconds into the current track. */
  position(): number
  /** Called on every player state change; returns an unsubscribe. */
  subscribe(cb: () => void): () => void
  fetch(track: NowPlaying): Promise<Lyrics>
}

export const LYRICS_ID = 'lyrics-panel'
const TICK_MS = 250

let source: LyricsSource | null = null
let panel: HTMLDivElement | null = null
let body: HTMLDivElement | null = null
let visible = false
let shownId: string | null = null
let lines: LrcLine[] = []
let currentLine = -2
let request = 0
let timer: ReturnType<typeof setInterval> | null = null
let unsubscribe: (() => void) | null = null

/** Connect the window to Webamp and the backend. Called once at start. */
export function initLyrics(webamp: Webamp): void {
  setLyricsSource(webampSource(webamp))
}

export function setLyricsSource(s: LyricsSource): void {
  unsubscribe?.()
  source = s
  unsubscribe = s.subscribe(() => {
    if (visible && source?.current()?.id !== shownId) void load()
  })
}

export function isLyricsOpen(): boolean {
  return visible
}

export function toggleLyricsPanel(): void {
  if (visible) closeLyrics()
  else openLyrics()
}

export function openLyrics(): void {
  if (!panel) createPanel()
  visible = true
  panel!.style.display = 'flex'
  if (source?.current()?.id !== shownId || shownId === null) void load()
  startTicking()
}

export function closeLyrics(): void {
  visible = false
  if (panel) panel.style.display = 'none'
  stopTicking()
}

function createPanel(): void {
  const win = retroPanel({
    id: LYRICS_ID,
    title: t('Lyrics'),
    width: 320,
    onClose: () => closeLyrics(),
    closeId: 'lyrics-close',
    closeLabel: t("Close Lyrics"),
  })
  panel = win.panel
  body = win.body
  body.innerHTML = `
    <div id="lyrics-track" class="gr-meta gr-ellipsis"></div>
    <div id="lyrics-box" class="gr-lyrics" tabindex="0" aria-live="off"></div>
    <div id="lyrics-msg" class="gr-msg" role="status"></div>
    <span class="gr-hint">${t("Lyrics from lrclib.net")}</span>
  `
  mountPanel(panel)
  wireEscape(panel, closeLyrics)
}

function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return body?.querySelector<T>(`#${id}`) ?? null
}

function showMessage(text: string, tone: 'muted' | 'info' | 'error' = 'muted'): void {
  setTone(el('lyrics-msg'), text, tone)
}

async function load(): Promise<void> {
  const box = el('lyrics-box')
  const trackLine = el('lyrics-track')
  if (!source || !box) return
  const track = source.current()
  const mine = ++request
  shownId = track?.id ?? null
  lines = []
  currentLine = -2
  box.innerHTML = ''

  if (!track) {
    if (trackLine) trackLine.textContent = ''
    showMessage(t('Nothing is playing'))
    return
  }
  if (trackLine) trackLine.textContent = track.artist ? `${track.artist} — ${track.title}` : track.title
  showMessage(t('Looking up lyrics'), 'info')

  let lyrics: Lyrics
  try {
    lyrics = await source.fetch(track)
  } catch (e) {
    if (mine === request) showMessage(errorText(e), 'error')
    return
  }
  if (mine !== request) return

  if (lyrics.synced) {
    lines = parseLrc(lyrics.synced)
  }
  if (lines.length > 0) {
    box.innerHTML = lines
      .map((l, i) => `<div class="gr-lyric-line" data-i="${i}">${escapeHtml(l.text) || '&nbsp;'}</div>`)
      .join('')
    showMessage('')
    tick()
  } else if (lyrics.plain) {
    box.innerHTML = `<div class="gr-lyrics-plain">${escapeHtml(lyrics.plain)}</div>`
    showMessage(t('Not synced to the music'), 'muted')
  } else if (lyrics.instrumental) {
    showMessage(t('Instrumental'))
  } else {
    showMessage(t('No lyrics found'))
  }
}

/** Light the line being sung and keep it in the middle of the box. */
export function tick(): void {
  const box = el('lyrics-box')
  if (!source || !box || lines.length === 0) return
  const i = lineAt(lines, source.position())
  if (i === currentLine) return
  box.querySelector('.gr-lyric-line.is-current')?.classList.remove('is-current')
  currentLine = i
  if (i < 0) return
  const line = box.querySelector<HTMLElement>(`.gr-lyric-line[data-i="${i}"]`)
  if (!line) return
  line.classList.add('is-current')
  const top = line.offsetTop - box.clientHeight / 2 + line.offsetHeight / 2
  if (typeof box.scrollTo === 'function') box.scrollTo({ top, behavior: 'smooth' })
  else box.scrollTop = top
}

function startTicking(): void {
  if (timer === null) timer = setInterval(tick, TICK_MS)
}

function stopTicking(): void {
  if (timer !== null) clearInterval(timer)
  timer = null
}

/** Reads the playing track and its position from Webamp's store. */
function webampSource(webamp: Webamp): LyricsSource {
  const store = (webamp as unknown as { store?: { getState(): any; subscribe(cb: () => void): () => void } }).store
  return {
    current() {
      const state = store?.getState()
      const id = state?.playlist?.currentTrack
      const t = id != null ? state?.tracks?.[id] : null
      if (!t || String(t.url ?? '').startsWith('data:')) return null
      const title = String(t.title || t.defaultName || '').trim()
      if (!title) return null
      return {
        id: `${id}:${t.url ?? ''}`,
        artist: String(t.artist ?? '').trim(),
        title,
        duration: typeof t.duration === 'number' ? t.duration : undefined,
      }
    },
    position() {
      return Number(store?.getState()?.media?.timeElapsed ?? 0)
    },
    subscribe(cb) {
      return store?.subscribe(cb) ?? (() => {})
    },
    fetch(track) {
      return invoke<Lyrics>('get_lyrics', {
        artist: track.artist,
        title: track.title,
        duration: track.duration ?? 0,
      })
    },
  }
}

/** Test hook: forget all state between tests. */
export function _resetLyricsForTests(): void {
  closeLyrics()
  unsubscribe?.()
  unsubscribe = null
  source = null
  panel?.remove()
  panel = null
  body = null
  shownId = null
  lines = []
  currentLine = -2
  request = 0
}
