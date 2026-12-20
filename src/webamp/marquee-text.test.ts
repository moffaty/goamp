import { describe, it, expect } from 'vitest'
import { needsText, glyphColor } from './marquee-text'
import { titleLetters } from './skin-window'

describe('marquee text', () => {
  it('draws only characters the skin font has no glyph for', () => {
    expect(needsText('A'.charCodeAt(0))).toBe(false)
    expect(needsText('é'.charCodeAt(0))).toBe(false)
    expect(needsText('Ж'.charCodeAt(0))).toBe(true)
  })

  it('takes the glyph color, not the background', () => {
    const px = (r: number, g: number, b: number) => [r, g, b, 255]
    // 3 background pixels, 2 text pixels
    const data = new Uint8ClampedArray([...px(0, 0, 0), ...px(0, 0, 0), ...px(0, 0, 0), ...px(0, 226, 0), ...px(0, 226, 0)])
    expect(glyphColor(data)).toBe('rgb(0,226,0)')
  })
})

describe('window titles', () => {
  it('uses skin letters for Latin titles', () => {
    expect(titleLetters('Search')).toContain('gen-text-s')
  })

  it('writes other scripts as text', () => {
    const html = titleLetters('Настройки')
    expect(html).toContain('НАСТРОЙКИ')
    expect(html).not.toContain('gen-text-letter')
  })
})
