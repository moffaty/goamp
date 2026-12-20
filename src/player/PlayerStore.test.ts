import { describe, it, expect, vi } from 'vitest'
import { PlayerStore } from './PlayerStore'

function makeWebamp(storeState: object) {
  const store = {
    getState: () => storeState,
    dispatch: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
  }
  return {
    store,
    onTrackDidChange: vi.fn(() => vi.fn()),
    nextTrack: vi.fn(),
    previousTrack: vi.fn(),
  } as any
}

describe('PlayerStore', () => {
  it('getStatus returns STOPPED when no state', () => {
    const w = makeWebamp({})
    const s = new PlayerStore(w)
    expect(s.getStatus()).toBe('STOPPED')
  })

  it('getStatus returns PLAYING from media.status', () => {
    const w = makeWebamp({ media: { status: 'PLAYING' } })
    const s = new PlayerStore(w)
    expect(s.getStatus()).toBe('PLAYING')
  })

  it('getTimeElapsed returns 0 when no state', () => {
    const w = makeWebamp({})
    const s = new PlayerStore(w)
    expect(s.getTimeElapsed()).toBe(0)
  })

  it('getTimeElapsed returns value from media.timeElapsed', () => {
    const w = makeWebamp({ media: { timeElapsed: 42 } })
    const s = new PlayerStore(w)
    expect(s.getTimeElapsed()).toBe(42)
  })

  it('dispatch calls store.dispatch', () => {
    const w = makeWebamp({})
    const s = new PlayerStore(w)
    s.dispatch({ type: 'PLAY' })
    expect(w.store.dispatch).toHaveBeenCalledWith({ type: 'PLAY' })
  })

  it('getTracks returns ordered tracks', () => {
    const w = makeWebamp({
      playlist: {
        tracks: { a: { url: '/a.mp3', title: 'A' }, b: { url: '/b.mp3', title: 'B' } },
        trackOrder: ['b', 'a'],
      },
    })
    const s = new PlayerStore(w)
    const tracks = s.getTracks()
    expect(tracks[0].id).toBe('b')
    expect(tracks[1].id).toBe('a')
  })

  it('getCurrentTrackId returns null when no state', () => {
    const w = makeWebamp({})
    const s = new PlayerStore(w)
    expect(s.getCurrentTrackId()).toBeNull()
  })

  it('getCurrentTrackId returns playlist.currentTrack', () => {
    const w = makeWebamp({ playlist: { currentTrack: 'track-7' } })
    const s = new PlayerStore(w)
    expect(s.getCurrentTrackId()).toBe('track-7')
  })

  it('isMilkdropOpen returns true when milkdrop is open', () => {
    const w = makeWebamp({ windows: { genWindows: { milkdrop: { open: true } } } })
    const s = new PlayerStore(w)
    expect(s.isMilkdropOpen()).toBe(true)
  })

  it('isMilkdropOpen returns false when no state', () => {
    const w = makeWebamp({})
    const s = new PlayerStore(w)
    expect(s.isMilkdropOpen()).toBe(false)
  })

  it('onMilkdropChange calls callback when milkdrop state changes', () => {
    let milkdropOpen = false
    let subscriber: (() => void) | null = null
    const mockStore = {
      getState: () => ({ windows: { genWindows: { milkdrop: { open: milkdropOpen } } } }),
      dispatch: vi.fn(),
      subscribe: vi.fn((cb: () => void) => { subscriber = cb; return vi.fn() }),
    }
    const w = { store: mockStore, onTrackDidChange: vi.fn(() => vi.fn()) } as any
    const s = new PlayerStore(w)
    const cb = vi.fn()
    s.onMilkdropChange(cb)

    expect(cb).not.toHaveBeenCalled()

    milkdropOpen = true
    subscriber!()
    expect(cb).toHaveBeenCalledWith(true)
    expect(cb).toHaveBeenCalledTimes(1)

    subscriber!()
    expect(cb).toHaveBeenCalledTimes(1) // no change, no call

    milkdropOpen = false
    subscriber!()
    expect(cb).toHaveBeenCalledWith(false)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('onMilkdropChange returns unsubscribe function', () => {
    const unsubscribe = vi.fn()
    const mockStore = {
      getState: () => ({}),
      dispatch: vi.fn(),
      subscribe: vi.fn(() => unsubscribe),
    }
    const w = { store: mockStore, onTrackDidChange: vi.fn(() => vi.fn()) } as any
    const s = new PlayerStore(w)
    const unsub = s.onMilkdropChange(() => {})
    unsub()
    expect(unsubscribe).toHaveBeenCalled()
  })

  it('getCurrentDuration reads the current track, 0 while unknown', () => {
    expect(new PlayerStore(makeWebamp({})).getCurrentDuration()).toBe(0)
    const w = makeWebamp({ playlist: { currentTrack: 3 }, tracks: { 3: { duration: 201.5 } } })
    expect(new PlayerStore(w).getCurrentDuration()).toBe(201.5)
  })

  it('onDurationChange fires once the length is known', () => {
    const state: any = { playlist: { currentTrack: 1 }, tracks: { 1: {} } }
    const w = makeWebamp(state)
    const cb = vi.fn()
    new PlayerStore(w).onDurationChange(cb)
    const listener = (w.store.subscribe as any).mock.calls[0][0]
    listener()
    expect(cb).not.toHaveBeenCalled()
    state.tracks[1].duration = 180
    listener()
    listener()
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb).toHaveBeenCalledWith(180)
  })

  it('next and previous go through the Webamp API', () => {
    const w = makeWebamp({})
    const s = new PlayerStore(w)
    s.next()
    s.previous()
    expect(w.nextTrack).toHaveBeenCalledTimes(1)
    expect(w.previousTrack).toHaveBeenCalledTimes(1)
    expect(w.store.dispatch).not.toHaveBeenCalled()
  })
})
