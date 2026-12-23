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
  setFinishTrack,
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
    localStorage.clear()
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
    ;(s.state.media as any).timeElapsed = 0.2
    s.state.media.status = 'STOPPED'
    tickSleepTimer()
    expect(s.state.media.volume).toBe(0)
    // Turned off in that moment, the timer gives the volume back.
    setSleepTimer('off')
    expect(s.state.media.volume).toBe(80)
  })

  describe('finishing the track', () => {
    const END = 15 * 60_000
    function running(duration: number | null) {
      const s = fakeStore(80, 1)
      const state = s.state as any
      state.tracks = { 1: { duration }, 2: { duration: 200 } }
      const subs: Array<() => void> = []
      const store = s.webamp.store as any
      store.subscribe = (fn: () => void) => { subs.push(fn); return () => {} }
      // As in Redux: every dispatch calls the subscribers.
      const plain = store.dispatch
      store.dispatch = (a: any) => { plain(a); subs.forEach((fn) => fn()) }
      initSleepTimer(s.webamp)
      setFinishTrack(true)
      setSleepTimer('minutes', 15, 0)
      return { ...s, state, notify: () => subs.forEach((fn) => fn()) }
    }

    it('plays on at full volume when the time is up, then stops with the track', () => {
      const s = running(200)
      tickSleepTimer(END - 1000)
      tickSleepTimer(END)
      expect(s.dispatch).not.toHaveBeenCalled()
      expect(getSleepTimer().mode).toBe('track')
      // Webamp's own order: stopped, the next entry, "playing", then sound.
      s.state.media.timeElapsed = 200
      s.state.media.status = 'STOPPED'
      s.notify()
      s.state.playlist.currentTrack = 2
      s.notify()
      s.state.media.status = 'PLAYING'
      s.notify()
      s.state.media.timeElapsed = 0
      s.notify()
      vi.advanceTimersByTime(1)
      expect(s.dispatch.mock.calls).toEqual([[{ type: 'SET_VOLUME', volume: 0 }]])
      s.state.media.timeElapsed = 0.1
      s.notify()
      vi.advanceTimersByTime(1)
      expect(s.dispatch).toHaveBeenCalledWith({ type: 'STOP' })
      expect(s.state.media.volume).toBe(80)
      expect(getSleepTimer().mode).toBe('off')
    })

    it('stops a single track on repeat when it starts over', () => {
      const s = running(200)
      tickSleepTimer(END)
      for (const at of [50, 10, 199.5]) { s.state.media.timeElapsed = at; s.notify() }
      expect(s.dispatch).not.toHaveBeenCalled()
      s.state.media.timeElapsed = 0
      s.notify()
      s.state.media.timeElapsed = 0.1
      s.notify()
      vi.advanceTimersByTime(1)
      expect(s.dispatch).toHaveBeenCalledWith({ type: 'STOP' })
    })

    it('turns off when the last track ends', () => {
      const s = running(200)
      tickSleepTimer(END)
      s.state.media.status = 'STOPPED'
      s.notify()
      expect(getSleepTimer().mode).toBe('track')
      for (let i = 0; i < 3; i++) tickSleepTimer(END)
      expect(getSleepTimer().mode).toBe('off')
    })

    it('stops radio on time, with a fade', () => {
      const s = running(0)
      tickSleepTimer(END - FADE_MS / 2)
      expect(s.state.media.volume).toBe(40)
      tickSleepTimer(END)
      expect(s.dispatch).toHaveBeenCalledWith({ type: 'PAUSE' })
      expect(s.state.media.volume).toBe(80)
    })
  })

  it('does nothing without a Webamp store', () => {
    expect(() => initSleepTimer({})).not.toThrow()
    setSleepTimer('minutes', 15, 0)
    expect(() => tickSleepTimer(15 * 60_000)).not.toThrow()
  })
})
