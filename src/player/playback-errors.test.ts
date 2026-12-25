import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }))

import { initPlaybackErrors, playbackError } from './playback-errors'
import { isLiveStream } from './live'

describe('playbackError', () => {
  it('names the track and the likely reason', () => {
    expect(playbackError(4, 'http://asset.localhost/C%3A%5Ca.mp3', 'A - B')).toMatch(/A - B: the file is missing/)
    expect(playbackError(2, 'http://goampaudio.localhost/abc', 'A - B')).toMatch(/Check the internet/)
    expect(playbackError(3, 'asset://localhost/a.mp3', 'A - B')).toMatch(/damaged$/)
  })

  it('says nothing for an aborted load or the hint', () => {
    expect(playbackError(1, 'http://x/', 'A')).toBeNull()
    expect(playbackError(4, 'data:audio/wav;base64,x', 'A')).toBeNull()
    expect(playbackError(undefined, 'http://x/', 'A')).toBeNull()
  })
})

describe('isLiveStream', () => {
  it('tells radio from files, also files opened from memory', () => {
    expect(isLiveStream('blob:http://tauri.localhost/1', 0)).toBe(true)
    expect(isLiveStream('http://127.0.0.1:5000/stream', undefined)).toBe(true)
    expect(isLiveStream('blob:http://tauri.localhost/1', 200)).toBe(false)
    expect(isLiveStream('http://asset.localhost/a.mp3', 0)).toBe(false)
  })
})

describe('a track that does not load', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function player(url: string) {
    const state = { playlist: { currentTrack: 0 }, tracks: Object.fromEntries([0, 1, 2, 3].map((i) => [i, { url, title: `t${i}` }])), media: { status: 'PLAYING' } }
    const audio: any = Object.assign(new EventTarget(), { currentTime: 42, error: null, src: url, load: vi.fn(() => { audio.error = null }), play: vi.fn(async () => {}) })
    const dispatch = vi.fn()
    // Webamp takes an error for the end of the track.
    const next = vi.fn(() => { state.playlist.currentTrack++ })
    audio.addEventListener('error', next)
    initPlaybackErrors({ store: { getState: () => state, dispatch }, media: { _source: { _audio: audio } } } as any)
    const fail = () => { audio.error = { code: 2, message: '' }; audio.dispatchEvent(new Event('error')); vi.advanceTimersByTime(1000) }
    return { audio, dispatch, next, fail }
  }

  it('is loaded again from the same place instead of being skipped', () => {
    const p = player('http://goampaudio.localhost/abc')
    p.fail()
    expect(p.next).not.toHaveBeenCalled()
    expect(p.audio.load).toHaveBeenCalledTimes(1)
    expect(p.audio.play).toHaveBeenCalledTimes(1)
    p.audio.currentTime = 0
    p.audio.dispatchEvent(new Event('loadedmetadata'))
    expect(p.audio.currentTime).toBe(42)
  })

  it('is skipped after the retries, and the third one in a row stops the player', () => {
    const p = player('http://goampaudio.localhost/abc')
    for (let i = 0; i < 6; i++) p.fail()
    expect(p.next).toHaveBeenCalledTimes(2)
    expect(p.dispatch).not.toHaveBeenCalled()
    for (let i = 0; i < 3; i++) p.fail()
    expect(p.next).toHaveBeenCalledTimes(2)
    expect(p.dispatch).toHaveBeenCalledWith({ type: 'STOP' })
  })

  it('on the disk is skipped at once', () => {
    const p = player('http://asset.localhost/a.mp3')
    for (let i = 0; i < 3; i++) p.fail()
    expect(p.next).toHaveBeenCalledTimes(3)
    expect(p.audio.load).not.toHaveBeenCalled()
    expect(p.dispatch).not.toHaveBeenCalled()
  })
})
