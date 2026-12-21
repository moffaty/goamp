import { describe, it, expect } from 'vitest'
import { contrast, readable } from './contrast'

describe('contrast', () => {
  it('measures black on white as the highest contrast', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0)
    expect(contrast('#FFF', '#FFF')).toBeCloseTo(1, 5)
  })

  it('keeps text that already reads', () => {
    expect(readable('#00FF00', '#000000')).toBe('#00FF00')
  })

  it('lightens text on a dark background of the same hue until it reads', () => {
    const fg = readable('#00C4C4', '#1C9AB4')
    expect(contrast(fg, '#1C9AB4')).toBeGreaterThanOrEqual(4.5)
  })

  it('darkens text on a light background', () => {
    const fg = readable('#DDDDDD', '#FFFFFF')
    expect(contrast(fg, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
  })

  it('leaves colors it cannot parse alone', () => {
    expect(readable('red', '#000000')).toBe('red')
  })
})
