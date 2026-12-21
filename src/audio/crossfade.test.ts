import { describe, it, expect, vi } from 'vitest'
import { getCrossfadeSeconds, setCrossfadeSeconds, hasNextTrack, shouldStart, initCrossfade } from './crossfade'

function mem(init: Record<string, string> = {}) {
  const data: Record<string, string> = { ...init }
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v } }
}

const state = (order: number[], current: number | null, repeat = false, shuffle = false) => ({
  playlist: { trackOrder: order, currentTrack: current },
  media: { status: 'PLAYING', repeat, shuffle, volume: 75 },
  tracks: {},
})

describe('crossfade', () => {
  it('is off by default, remembers a choice and ignores odd values', () => {
    const s = mem()
    expect(getCrossfadeSeconds(s)).toBe(0)
    setCrossfadeSeconds(4, s)
    expect(getCrossfadeSeconds(s)).toBe(4)
    expect(getCrossfadeSeconds(mem({ 'goamp:crossfade': '7' }))).toBe(0)
  })

  it('knows when there is a next track', () => {
    expect(hasNextTrack(state([1, 2, 3], 2))).toBe(true)
    expect(hasNextTrack(state([1, 2, 3], 3))).toBe(false)
    expect(hasNextTrack(state([1, 2, 3], 3, true))).toBe(true)
    expect(hasNextTrack(state([1, 2], 2, false, true))).toBe(true)
    expect(hasNextTrack(state([1], 1, true))).toBe(false)
    expect(hasNextTrack(state([], null))).toBe(false)
  })

  it('starts only in the last seconds of a long enough track', () => {
    const base = { secs: 4, duration: 200, playing: true, hasNext: true }
    expect(shouldStart({ ...base, elapsed: 150 })).toBe(false)
    expect(shouldStart({ ...base, elapsed: 197 })).toBe(true)
    expect(shouldStart({ ...base, elapsed: 199.8 })).toBe(false)
    expect(shouldStart({ ...base, elapsed: 197, secs: 0 })).toBe(false)
    expect(shouldStart({ ...base, elapsed: 197, playing: false })).toBe(false)
    expect(shouldStart({ ...base, elapsed: 197, hasNext: false })).toBe(false)
    expect(shouldStart({ ...base, elapsed: 5, duration: 8 })).toBe(false)
    expect(shouldStart({ ...base, elapsed: 5, duration: Infinity })).toBe(false)
  })

  it('puts a fade node between balance and volume', () => {
    const node = () => ({ connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } })
    const balance = node()
    const volume = node()
    const fade = node()
    const webamp = {
      media: { _context: { createGain: () => fade }, _balance: balance, _gainNode: volume, timeElapsed: () => 0, duration: () => 0 },
      store: { getState: () => state([1], 1) },
      nextTrack: vi.fn(),
    }
    vi.useFakeTimers()
    initCrossfade(webamp, mem())
    vi.useRealTimers()
    expect(balance.disconnect).toHaveBeenCalledWith(volume)
    expect(balance.connect).toHaveBeenCalledWith(fade)
    expect(fade.connect).toHaveBeenCalledWith(volume)
  })

  it('does nothing without a Webamp audio graph', () => {
    expect(() => initCrossfade({}, mem())).not.toThrow()
    expect(() => initCrossfade(null, mem())).not.toThrow()
  })
})
