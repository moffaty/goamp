import { describe, it, expect } from 'vitest'
import { applyPixelSnap, snapZoom } from './pixel-snap'

function fakeWindow(dpr: number) {
  const queries: Array<{ media: string; listeners: Array<() => void> }> = []
  const win = {
    devicePixelRatio: dpr,
    matchMedia(media: string) {
      const q = { media, listeners: [] as Array<() => void> }
      queries.push(q)
      return {
        addEventListener: (_: string, l: () => void) => q.listeners.push(l),
        removeEventListener: (_: string, l: () => void) => {
          q.listeners = q.listeners.filter((x) => x !== l)
        },
      }
    },
  }
  return { win: win as unknown as Window, queries, setDpr: (v: number) => (win.devicePixelRatio = v) }
}

describe('pixel snap', () => {
  it.each([
    [1, 1],
    [1.25, 0.8],
    [1.5, 2 / 1.5],
    [1.75, 2 / 1.75],
    [2, 1],
    [3, 1],
  ])('at a %s display scale one skin pixel covers whole screen pixels', (dpr, zoom) => {
    expect(snapZoom(dpr)).toBeCloseTo(zoom)
    expect(Number.isInteger(Math.round(snapZoom(dpr) * dpr * 1000) / 1000)).toBe(true)
  })

  it('never zooms below one screen pixel per skin pixel', () => {
    expect(snapZoom(0.9)).toBeCloseTo(1 / 0.9)
    expect(snapZoom(0)).toBe(1)
  })

  it('zooms the player and leaves it alone at whole scales', () => {
    const el = document.createElement('div')
    applyPixelSnap(el, fakeWindow(1.25).win)
    expect(el.style.zoom).toBe('0.8')
    const plain = document.createElement('div')
    applyPixelSnap(plain, fakeWindow(2).win)
    expect(plain.style.zoom).toBe('')
  })

  it('follows the display scale when it changes', () => {
    const el = document.createElement('div')
    const { win, queries, setDpr } = fakeWindow(1.25)
    applyPixelSnap(el, win)
    setDpr(1)
    queries.at(-1)!.listeners.forEach((l) => l())
    expect(el.style.zoom).toBe('')
    expect(queries.at(-1)!.media).toBe('(resolution: 1dppx)')
  })
})
