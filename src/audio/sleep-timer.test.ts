import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  fadedVolume,
  getSleepTimer,
  initSleepTimer,
  minutesLeft,
  resetSleepTimer,
  setSleepTimer,
  tickSleepTimer,
  FADE_MS,
} from './sleep-timer'

function fakeStore(volume = 80, currentTrack: number | null = 1) {
  const state = { media: { volume, status: 'PLAYING' }, playlist: { currentTrack } }
  const dispatch = vi.fn((a: { type: string; volume?: number }) => {
    if (a.type === 'SET_VOLUME') state.media.volume = a.volume!
    if (a.type === 'PAUSE') state.media.status = 'PAUSED'
    if (a.type === 'STOP') state.media.status = 'STOPPED'
  })
  return { state, dispatch, webamp: { store: { getState: () => state, dispatch } } }
}

describe('sleep timer', () => {
  beforeEach(() => {
    resetSleepTimer()
    vi.useFakeTimers()
  })

  it('fades the volume over the last seconds', () => {
    expect(fadedVolume(80, FADE_MS + 1)).toBe(80)
    expect(fadedVolume(80, FADE_MS / 2)).toBe(40)
    expect(fadedVolume(80, 0)).toBe(0)
  })

  it('rounds minutes left up', () => {
    expect(minutesLeft(61_000)).toBe(2)
    expect(minutesLeft(500)).toBe(1)
  })

  it('pauses after the minutes, fading first and putting the volume back', () => {
    const s = fakeStore(80)
    initSleepTimer(s.webamp)
    setSleepTimer('minutes', 15, 0)
    expect(getSleepTimer(60_000)).toEqual({ mode: 'minutes', msLeft: 14 * 60_000 })

    tickSleepTimer(15 * 60_000 - FADE_MS / 2)
    expect(s.state.media.volume).toBe(40)

    tickSleepTimer(15 * 60_000)
    expect(s.dispatch).toHaveBeenCalledWith({ type: 'PAUSE' })
    expect(s.state.media.volume).toBe(80)
    expect(getSleepTimer().mode).toBe('off')
  })

  it('cancelling during the fade puts the volume back', () => {
    const s = fakeStore(60)
    initSleepTimer(s.webamp)
    setSleepTimer('minutes', 15, 0)
    tickSleepTimer(15 * 60_000 - 1000)
    expect(s.state.media.volume).toBeLessThan(60)
    setSleepTimer('off')
    expect(s.state.media.volume).toBe(60)
  })

  it('stops when the next track starts', () => {
    const s = fakeStore(80, 1)
    initSleepTimer(s.webamp)
    setSleepTimer('track')
    tickSleepTimer()
    expect(s.dispatch).not.toHaveBeenCalled()
    s.state.playlist.currentTrack = 2
    tickSleepTimer()
    expect(s.dispatch).toHaveBeenCalledWith({ type: 'STOP' })
    expect(getSleepTimer().mode).toBe('off')
  })

  it('does nothing without a Webamp store', () => {
    expect(() => initSleepTimer({})).not.toThrow()
    setSleepTimer('minutes', 15, 0)
    expect(() => tickSleepTimer(15 * 60_000)).not.toThrow()
  })
})
