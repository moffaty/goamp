import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { getPresetSeconds, initPresetSwitch, setPresetSeconds, setPresetSwitch } from './preset-switch'

function makeStore() {
  const listeners: (() => void)[] = []
  const s = { index: 3, open: true, cycling: true }
  const tell = () => listeners.forEach((l) => l())
  return {
    s, tell,
    subscribe: (cb: () => void) => { listeners.push(cb); return () => {} },
    isMilkdropOpen: () => s.open,
    getMilkdropPresets: () => Array.from({ length: 20 }, (_, i) => `p${i}`),
    getMilkdropPresetIndex: () => s.index,
    selectMilkdropPreset: vi.fn((i: number) => { s.index = i; tell() }),
    isWebampCycling: () => s.cycling,
    stopWebampCycling: () => { s.cycling = false; tell() },
  }
}

describe('automatic preset switch', () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers() })
  afterEach(() => { setPresetSwitch(false); vi.useRealTimers() })

  it('changes at the chosen interval, in place of the timer of Webamp', () => {
    const store = makeStore()
    initPresetSwitch(store as any)
    expect(store.s.cycling).toBe(false)
    vi.advanceTimersByTime(15_000)
    expect(store.selectMilkdropPreset).toHaveBeenCalledTimes(1)
    setPresetSeconds(60)
    vi.advanceTimersByTime(59_000)
    expect(store.selectMilkdropPreset).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1_000)
    expect(store.selectMilkdropPreset).toHaveBeenCalledTimes(2)
  })

  it('counts anew after a pick, and stops when off or closed', () => {
    const store = makeStore()
    initPresetSwitch(store as any)
    vi.advanceTimersByTime(10_000)
    store.s.index = 7
    store.tell()
    vi.advanceTimersByTime(10_000)
    expect(store.selectMilkdropPreset).not.toHaveBeenCalled()
    store.s.open = false
    store.tell()
    vi.advanceTimersByTime(60_000)
    store.s.open = true
    setPresetSwitch(false)
    vi.advanceTimersByTime(60_000)
    expect(store.selectMilkdropPreset).not.toHaveBeenCalled()
  })

  it('falls back to 15 seconds for a value it does not offer', () => {
    localStorage.setItem('goamp:preset-switch-seconds', '3')
    expect(getPresetSeconds()).toBe(15)
  })
})
