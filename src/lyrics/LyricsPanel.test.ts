// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import {
  setLyricsSource,
  toggleLyricsPanel,
  isLyricsOpen,
  tick,
  _resetLyricsForTests,
  LYRICS_ID,
  type Lyrics,
  type LyricsSource,
  type NowPlaying,
} from './LyricsPanel'

const flush = () => new Promise((r) => setTimeout(r, 0))
const $ = (id: string) => document.getElementById(id)!

function fakeSource(initial: NowPlaying | null, answer: (t: NowPlaying) => Promise<Lyrics>) {
  let track = initial
  let time = 0
  const listeners = new Set<() => void>()
  const fetch = vi.fn(answer)
  const src: LyricsSource = {
    current: () => track,
    position: () => time,
    subscribe(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    fetch,
  }
  return {
    src,
    fetch,
    play(t: NowPlaying | null) {
      track = t
      listeners.forEach((cb) => cb())
    },
    seek(s: number) {
      time = s
    },
  }
}

const TEARDROP: NowPlaying = { id: '1', artist: 'Massive Attack', title: 'Teardrop', duration: 330 }
const SYNCED: Lyrics = { synced: '[00:10.00]first\n[00:20.00]second\n[00:30.00]third', plain: 'x', instrumental: false }

describe('LyricsPanel', () => {
  beforeEach(() => _resetLyricsForTests())
  afterEach(() => _resetLyricsForTests())

  it('toggles open and closed', async () => {
    const f = fakeSource(null, async () => SYNCED)
    setLyricsSource(f.src)
    toggleLyricsPanel()
    expect(isLyricsOpen()).toBe(true)
    expect($(LYRICS_ID).style.display).toBe('flex')
    await flush()
    expect($('lyrics-msg').textContent).toBe('Nothing is playing')
    expect(f.fetch).not.toHaveBeenCalled()
    toggleLyricsPanel()
    expect(isLyricsOpen()).toBe(false)
    expect($(LYRICS_ID).style.display).toBe('none')
  })

  it('shows synced lines and lights the one being sung', async () => {
    const f = fakeSource(TEARDROP, async () => SYNCED)
    setLyricsSource(f.src)
    toggleLyricsPanel()
    await flush()
    expect(f.fetch).toHaveBeenCalledWith(TEARDROP)
    expect($('lyrics-track').textContent).toBe('Massive Attack — Teardrop')
    const lines = document.querySelectorAll('.gr-lyric-line')
    expect([...lines].map((l) => l.textContent)).toEqual(['first', 'second', 'third'])
    expect(document.querySelector('.is-current')).toBeNull()

    f.seek(21)
    tick()
    expect(document.querySelector('.is-current')?.textContent).toBe('second')
    f.seek(35)
    tick()
    expect(document.querySelectorAll('.is-current')).toHaveLength(1)
    expect(document.querySelector('.is-current')?.textContent).toBe('third')
  })

  it('falls back to plain text, instrumental and not found', async () => {
    const answers: Lyrics[] = [
      { synced: null, plain: 'just words', instrumental: false },
      { synced: null, plain: null, instrumental: true },
      { synced: null, plain: null, instrumental: false },
    ]
    const f = fakeSource(TEARDROP, async () => answers.shift()!)
    setLyricsSource(f.src)
    toggleLyricsPanel()
    await flush()
    expect(document.querySelector('.gr-lyrics-plain')?.textContent).toBe('just words')

    f.play({ ...TEARDROP, id: '2' })
    await flush()
    expect($('lyrics-msg').textContent).toBe('Instrumental')

    f.play({ ...TEARDROP, id: '3' })
    await flush()
    expect($('lyrics-msg').textContent).toBe('No lyrics found')
  })

  it('follows track changes only while open, and ignores stale answers', async () => {
    let resolveFirst!: (l: Lyrics) => void
    const f = fakeSource(TEARDROP, (t) =>
      t.id === '1' ? new Promise<Lyrics>((r) => (resolveFirst = r)) : Promise.resolve(SYNCED),
    )
    setLyricsSource(f.src)
    toggleLyricsPanel()
    // The track changes before the first answer arrives.
    f.play({ id: '2', artist: 'B', title: 'Other' })
    await flush()
    resolveFirst({ synced: null, plain: 'stale', instrumental: false })
    await flush()
    expect(document.querySelector('.gr-lyrics-plain')).toBeNull()
    expect(document.querySelectorAll('.gr-lyric-line')).toHaveLength(3)

    toggleLyricsPanel()
    f.play({ id: '4', artist: 'C', title: 'Closed' })
    await flush()
    expect(f.fetch).toHaveBeenCalledTimes(2)
  })

  it('reports a backend error', async () => {
    const f = fakeSource(TEARDROP, async () => {
      throw new Error('LRCLIB: HTTP 503')
    })
    setLyricsSource(f.src)
    toggleLyricsPanel()
    await flush()
    // Shown in plain words; the original text goes to the event log
    expect($('lyrics-msg').textContent).toBe('The server is not working right now')
  })

  it('escapes lyric text', async () => {
    const f = fakeSource(TEARDROP, async () => ({ synced: '[00:01.00]<b>bold</b>', plain: null, instrumental: false }))
    setLyricsSource(f.src)
    toggleLyricsPanel()
    await flush()
    expect(document.querySelector('.gr-lyric-line b')).toBeNull()
    expect(document.querySelector('.gr-lyric-line')?.textContent).toBe('<b>bold</b>')
  })
})
