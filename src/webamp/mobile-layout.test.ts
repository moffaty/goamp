import { describe, it, expect } from 'vitest'
import { mobileZoom, SKIN_WIDTH } from './mobile-layout'

describe('mobileZoom', () => {
  it('fills the width of a phone', () => {
    expect(SKIN_WIDTH * mobileZoom(412, 2.625)).toBeCloseTo(412)
    expect(SKIN_WIDTH * mobileZoom(360, 3)).toBeCloseTo(360)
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
