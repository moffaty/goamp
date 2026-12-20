import { describe, it, expect, vi } from 'vitest'
import { initLeveler, isLevelerEnabled, setLevelerEnabled } from './leveler'

function node() {
  return { connect: vi.fn(), disconnect: vi.fn() }
}

function fakeMedia() {
  const destination = { name: 'speakers' }
  const param = () => ({ value: 0 })
  const comp = { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }
  const makeup = { ...node(), gain: { value: 1 } }
  const gainNode = node()
  const ctx = {
    destination,
    createDynamicsCompressor: vi.fn(() => comp),
    createGain: vi.fn(() => makeup),
  }
  return { webamp: { media: { _context: ctx, _gainNode: gainNode } }, comp, makeup, gainNode, destination }
}

function mem(init: Record<string, string> = {}) {
  const data: Record<string, string> = { ...init }
  return {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v
    },
  }
}

describe('leveler', () => {
  it('is on by default and remembers off', () => {
    const s = mem()
    expect(isLevelerEnabled(s)).toBe(true)
    setLevelerEnabled(false, s)
    expect(isLevelerEnabled(s)).toBe(false)
  })

  it('routes the volume node through the compressor when on', () => {
    const m = fakeMedia()
    initLeveler(m.webamp, mem())
    expect(m.comp.connect).toHaveBeenCalledWith(m.makeup)
    expect(m.makeup.connect).toHaveBeenCalledWith(m.destination)
    expect(m.gainNode.disconnect).toHaveBeenCalled()
    expect(m.gainNode.connect).toHaveBeenLastCalledWith(m.comp)
    expect(m.makeup.gain.value).toBe(2)
  })

  it('goes straight to the speakers when off, and switches live', () => {
    const m = fakeMedia()
    const s = mem({ 'goamp:leveler': '0' })
    initLeveler(m.webamp, s)
    expect(m.gainNode.connect).toHaveBeenLastCalledWith(m.destination)
    setLevelerEnabled(true, s)
    expect(m.gainNode.connect).toHaveBeenLastCalledWith(m.comp)
  })

  it('does nothing without a Webamp audio graph', () => {
    expect(() => initLeveler({}, mem())).not.toThrow()
    expect(() => initLeveler(null, mem())).not.toThrow()
  })
})
