import { describe, it, expect } from 'vitest'
import { headScale, mobileZoom, playerTop, SKIN_WIDTH } from './mobile-layout'

describe('the header', () => {
  it('has whole device pixels and is about a finger high', () => {
    for (const dpr of [1, 1.5, 2, 2.625, 3, 3.5]) {
      const k = headScale(dpr)
      expect(Number.isInteger(k)).toBe(true)
      expect((20 * k) / dpr).toBeGreaterThan(26)
      expect((20 * k) / dpr).toBeLessThanOrEqual(42)
    }
  })

  it('has the player right under it', () => {
    expect(playerTop(4 / 2.625, 2.625)).toBe(25) // 100 device pixels, 4 per skin pixel
  })
})

describe('mobileZoom', () => {
  it('fills the width of a phone', () => {
    expect(SKIN_WIDTH * mobileZoom(406.67, 3)).toBeCloseTo(406.67)
  })

  it('keeps skin pixels even when only the frame is lost, or little space is left', () => {
    expect(mobileZoom(360, 3) * 3).toBeCloseTo(4) // 1080: 20 pixels of the frame are off the screen
    expect(mobileZoom(373.33, 3) * 3).toBeCloseTo(4) // 1120: 10 pixels stay free on each side
    expect(mobileZoom(406.67, 3) * 3).toBeCloseTo(1220 / 275) // neither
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
