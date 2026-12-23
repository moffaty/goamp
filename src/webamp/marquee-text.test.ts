import { describe, it, expect } from 'vitest'
import { needsText, isDrawnCyrillic, glyphColor, genMask, genClass, inkFit, isBoldH, BOLD_MASKS, MASKS, SAME_AS_LATIN } from './marquee-text'
import { titleLetters } from './skin-window'

describe('Cyrillic glyphs', () => {
  it('covers the whole Russian alphabet, capitals and small letters', () => {
    for (const ch of 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя') {
      expect(isDrawnCyrillic(ch.charCodeAt(0)), ch).toBe(true)
    }
  })

  it('draws every mask in six rows of one width', () => {
    for (const [ch, rows] of Object.entries(MASKS)) {
      expect(rows, ch).toHaveLength(6)
      expect(new Set(rows.map((r) => r.length)).size, ch).toBe(1)
      expect(ch in SAME_AS_LATIN, ch).toBe(false)
    }
  })

  it('leaves Latin to the skin and other scripts to text', () => {
    expect(needsText('A'.charCodeAt(0))).toBe(false)
    expect(needsText('Ж'.charCodeAt(0))).toBe(false)
    expect(needsText('ש'.charCodeAt(0))).toBe(true)
  })

  it('takes the glyph color, not the background', () => {
    const px = (r: number, g: number, b: number) => [r, g, b, 255]
    const data = new Uint8ClampedArray([...px(0, 0, 0), ...px(0, 0, 0), ...px(0, 0, 0), ...px(0, 226, 0), ...px(0, 226, 0)])
    expect(glyphColor(data)).toBe('rgb(0,226,0)')
  })

  it('makes title letters a row taller with a half-tone after the last stroke', () => {
    expect(genMask(['#..#'], { top: 0, height: 2 }).slice(0, 3)).toEqual(['.#..#+', '.#..#+', '......'])
  })

  it('makes every drawn title letter seven rows tall, as the skin letters are', () => {
    for (const [ch, rows] of Object.entries(MASKS)) expect(genMask(rows), ch).toHaveLength(7)
    // И grows at its straight stems, not in the slant
    const i = genMask(MASKS['И'])
    expect(i.slice(-3)).toEqual(['.#...#+', '.#...#+', '.#...#+'])
  })

  it('draws Й as И, the way Ё is drawn as Е', () => {
    expect(MASKS['Й']).toEqual(MASKS['И'])
  })

  it('keeps the slant of И open so it does not read as Н', () => {
    expect(genMask(['#.##', '##.#'], { top: 0, height: 3 }).slice(0, 3)).toEqual(['.#.##+', '.##.#+', '.##.#+'])
  })
})

describe('window titles', () => {
  it('uses skin letters for Latin titles', () => {
    expect(titleLetters('Search')).toContain('gen-text-s')
  })

  it('draws Cyrillic titles letter by letter', () => {
    const html = titleLetters('Настройки')
    expect(html).toContain(genClass('н'.charCodeAt(0)))
    expect(html.match(/gen-text-letter/g)).toHaveLength(9)
  })

  it('writes other scripts as text', () => {
    expect(titleLetters('הגדרות')).toContain('goamp-title-text')
  })

  it('puts drawn title letters on the rows the skin uses', () => {
    // A skin whose letters are six rows under an empty one (the base skin)
    const m = genMask(MASKS['Д']!, { top: 1, height: 6 })
    expect(m).toHaveLength(7)
    expect(m[0]).toMatch(/^\.+$/)
    expect(m[1]).toContain('#')
    // and one with seven rows from the top
    expect(genMask(MASKS['Д']!, { top: 0, height: 7 })[0]).toContain('#')
  })

  it('measures where a skin letter is inked', () => {
    const w = 2, h = 7
    const d = new Uint8ClampedArray(w * h * 4)
    for (let y = 1; y < 7; y++) d.set([255, 255, 255, 255], (y * w) * 4)
    expect(inkFit(d, w, h, [0, 0, 0], [255, 255, 255])).toEqual({ top: 1, height: 6 })
    // nothing inked: the full cell
    expect(inkFit(new Uint8ClampedArray(w * h * 4), w, h, [0, 0, 0], [255, 255, 255])).toEqual({ top: 0, height: 7 })
  })
})

describe('bold title letters', () => {
  const pix = (rows: string[]) => {
    const w = rows[0]!.length
    const d = new Uint8ClampedArray(w * rows.length * 4)
    rows.forEach((r, y) => [...r].forEach((c, x) => d.fill(c === '#' ? 255 : c === '+' ? 128 : 0, (y * w + x) * 4, (y * w + x) * 4 + 3)))
    return [d, w, rows.length, [0, 0, 0], [255, 255, 255]] as const
  }

  it('are chosen for a skin whose H has thick stems', () => {
    expect(isBoldH(...pix(['......', '+#+.##', '+#+.##', '+#####', '+#+.##', '+#+.##', '+#+.##']))).toBe(true)
    expect(isBoldH(...pix(['#..#', '#..#', '####', '#..#', '#..#', '#..#']))).toBe(false)
    expect(isBoldH(...pix(['....', '....']))).toBe(false)
  })

  it('cover the same letters, six even rows each, all different but Й', () => {
    expect(Object.keys(BOLD_MASKS)).toEqual(Object.keys(MASKS))
    for (const [ch, rows] of Object.entries(BOLD_MASKS)) {
      expect(rows, ch).toHaveLength(6)
      expect(new Set(rows.map((r) => r.length)).size, ch).toBe(1)
      expect(genMask(rows, { top: 1, height: 6 }, true).join(''), ch).not.toContain('+')
    }
    expect(new Set(Object.values(BOLD_MASKS).map((r) => r.join())).size).toBe(Object.keys(MASKS).length - 1)
  })
})
