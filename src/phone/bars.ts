/**
 * The system bars around the app: behind the clock the skin's header goes on,
 * with plates under the clock and the icons, whose color Android limits to
 * black or white; behind the gestures the color of the tabs.
 */
import { invoke } from '@tauri-apps/api/core'
import { headScale } from '../webamp/mobile-layout'

type Rgb = [number, number, number]

const hex = (c: Rgb) => `#${c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`

/** `rgb(…)` or `#rrggbb`; null for anything else. */
export function parseColor(css: string): Rgb | null {
  const h = /^#([0-9a-f]{6})$/i.exec(css.trim())
  if (h) return [0, 2, 4].map((i) => parseInt(h[1]!.slice(i, i + 2), 16)) as Rgb
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(css.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** The header's corner and its tile side by side (25x20 each), as a base64 PNG, one per skin. */
const strips = new Map<string, Promise<string | null>>()

const picture = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image()
  img.onload = () => resolve(img)
  img.onerror = reject
  img.src = url
})

function stripOf(corner: string, tile: string): Promise<string | null> {
  const key = corner + tile
  let strip = strips.get(key)
  if (!strip) {
    strips.clear()
    strip = Promise.all([picture(corner), picture(tile)]).then((images) => {
      const c = document.createElement('canvas')
      c.width = 50
      c.height = 20
      const g = c.getContext('2d')!
      images.forEach((img, i) => g.drawImage(img, i * 25, 0))
      return c.toDataURL('image/png').split(',')[1] ?? null
    }).catch(() => null)
    strips.set(key, strip)
  }
  return strip
}

/** From the page, as the skin Webamp comes with is only in its styles. */
const background = (e: Element | null) => (e && /url\("?(.+?)"?\)/.exec(getComputedStyle(e).backgroundImage)?.[1]) || null

let last = ''
let turn = 0

/** `plain`: what is on screen has no header drawn by the skin. */
export async function paintBars(tabs: HTMLElement, head: HTMLElement, plain: boolean): Promise<void> {
  const mine = ++turn
  const face = parseColor(getComputedStyle(tabs).backgroundColor)
  const bottom = face ? hex(face) : '#000000'
  const corner = background(head.querySelector('.playlist-top-left'))
  const tile = background(head.querySelector('.playlist-top-left-fill'))
  const strip = plain || !corner || !tile ? null : await stripOf(corner, tile)
  const line = parseColor(getComputedStyle(head.querySelector('.goamp-phone-title')!).borderTopColor)
  const bars = { top: bottom, bottom, strip, scale: headScale(devicePixelRatio), edge: line ? hex(line) : bottom }
  const now = JSON.stringify(bars)
  if (mine !== turn || last === now) return
  last = now
  // Only Android has this command; without it the bars stay black.
  void invoke('set_bar_colors', bars).catch(() => {})
}
