import { describe, it, expect } from 'vitest'
import { mobileZoom, stackLayout, SKIN_WIDTH } from './mobile-layout'

describe('mobileZoom', () => {
  it('fits the player into a 1080 px phone with whole device pixels', () => {
    // 412 CSS px at 2.625 = 1081 device px: 3 device px per skin pixel.
    const zoom = mobileZoom(412, 2.625)
    expect(zoom * 2.625).toBeCloseTo(3)
    expect(SKIN_WIDTH * zoom).toBeLessThanOrEqual(412)
    // One more whole factor would not fit.
    expect(SKIN_WIDTH * (4 / 2.625)).toBeGreaterThan(412)
  })

  it('uses the largest whole factor at 1x', () => {
    expect(mobileZoom(600, 1)).toBe(2)
    expect(mobileZoom(412, 1)).toBe(1)
  })

  it('never goes below one device pixel per skin pixel', () => {
    expect(mobileZoom(200, 1)).toBe(1)
    expect(mobileZoom(200, 2)).toBe(0.5)
  })

  it('treats a missing device pixel ratio as 1', () => {
    expect(mobileZoom(600, 0)).toBe(2)
  })
})

describe('stackLayout', () => {
  const room = { x: -10, y: 0, width: 314, height: 700 }

  it('stacks main, equalizer and playlist, centred across', () => {
    const { positions } = stackLayout(room, false)
    const x = Math.round(-10 + (314 - 275) / 2)
    expect(positions.main).toEqual({ x, y: 0 })
    expect(positions.equalizer).toEqual({ x, y: 116 })
    expect(positions.playlist).toEqual({ x, y: 232 })
  })

  it('puts the playlist right under a rolled-up equalizer', () => {
    expect(stackLayout(room, true).positions.playlist.y).toBe(116 + 14)
  })

  it('grows the playlist to fill the height that is left', () => {
    const { playlistSize } = stackLayout(room, false)
    // 700 - 116 - 116 = 468 left; 116 + 29 * 12 = 464 fits, 13 steps would not.
    expect(playlistSize).toEqual([0, 12])
    expect(116 + 29 * playlistSize[1]).toBeLessThanOrEqual(468)
  })

  it('keeps at least one playlist step on a short screen', () => {
    expect(stackLayout({ ...room, height: 300 }, false).playlistSize).toEqual([0, 1])
  })
})
