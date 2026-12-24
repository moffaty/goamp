import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { cyrillicPartner, draws, skinFontStack, applyPlaylistFont, storeMonoFont, type Measure } from './skin-font'

/** A fake font: which scripts it has and how wide its narrow, wide and other letters are. */
interface Face { latin: boolean; cyrillic: boolean; narrow: number; wide: number; other: number }

const FACES: Record<string, Face> = {
  monospace: { latin: true, cyrillic: true, narrow: 10, wide: 10, other: 10 },
  serif: { latin: true, cyrillic: true, narrow: 4, wide: 14, other: 8 },
  // Handwriting with no Cyrillic, like MV Boli
  Hand: { latin: true, cyrillic: false, narrow: 5, wide: 13, other: 9 },
  // Close to Hand in width
  "Comic Sans MS": { latin: true, cyrillic: true, narrow: 5, wide: 12, other: 9 },
  // Far from Hand
  "Courier New": { latin: true, cyrillic: true, narrow: 10, wide: 10, other: 10 },
  Arial: { latin: true, cyrillic: true, narrow: 3, wide: 15, other: 7 },
}

const cyr = (c: string) => /[\u0400-\u04ff]/.test(c)

/** Draws each letter with the first font in the list that has it. */
const measure: Measure = (family, text) => {
  const fonts = family.split(',').map((f) => f.trim().replace(/^"|"$/g, ''))
  let width = 0
  for (const ch of text) {
    const face = fonts.map((f) => FACES[f]).find((f) => f && (cyr(ch) ? f.cyrillic : f.latin))!
    width += ch === 'i' ? face.narrow : ch === 'M' ? face.wide : face.other
  }
  return width
}

describe('skin font', () => {
  beforeEach(() => storeMonoFont(false))
  afterEach(() => { document.getElementById('goamp-skin-font')?.remove(); localStorage.clear() })

  it('tells whether a font draws a script itself', () => {
    expect(draws('Hand', 'abc', measure)).toBe(true)
    expect(draws('Hand', 'Жщ', measure)).toBe(false)
    expect(draws('Missing', 'abc', measure)).toBe(false)
  })

  it('pairs a font with no Cyrillic with the closest font that has it', () => {
    expect(cyrillicPartner('Hand', measure, ['Courier New', 'Arial', 'Comic Sans MS'])).toBe('Comic Sans MS')
  })

  it('needs no partner for a font with Cyrillic or one that is not installed', () => {
    expect(cyrillicPartner('Arial', measure, ['Courier New'])).toBeNull()
    expect(cyrillicPartner('Missing', measure, ['Courier New'])).toBeNull()
  })

  it('puts the partner right after the skin font', () => {
    expect(skinFontStack('Hand', measure)).toBe('"Hand", "Comic Sans MS", "Arial", sans-serif')
    expect(skinFontStack('Arial', measure)).toBe('"Arial", sans-serif')
  })

  it('adds the partner to the playlist only when the skin font needs one', () => {
    applyPlaylistFont('Arial', measure)
    expect(document.getElementById('goamp-skin-font')).toBeNull()
    applyPlaylistFont('Hand', measure)
    expect(document.getElementById('goamp-skin-font')?.textContent).toContain('#playlist-window')
  })

  it('gives way to the monospaced font by default, in the playlist too', () => {
    localStorage.clear()
    expect(skinFontStack('Arial', measure)).toMatch(/^'Lucida Console'.*monospace$/)
    applyPlaylistFont('Arial', measure)
    expect(document.getElementById('goamp-skin-font')?.textContent).toContain('Lucida Console')
    storeMonoFont(false)
    applyPlaylistFont('Arial', measure)
    expect(document.getElementById('goamp-skin-font')).toBeNull()
    expect(skinFontStack('Arial', measure)).toBe('"Arial", sans-serif')
  })
})
