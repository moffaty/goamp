/**
 * The system bars around the app (clock above, gestures below) in the colors
 * of what is next to them, so the player reaches the edges of the screen.
 */
import { invoke } from '@tauri-apps/api/core'

type Rgb = [number, number, number]

const hex = (c: Rgb) => `#${c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`

/** `rgb(…)` or `#rrggbb`; null for anything else. */
export function parseColor(css: string): Rgb | null {
  const h = /^#([0-9a-f]{6})$/i.exec(css.trim())
  if (h) return [0, 2, 4].map((i) => parseInt(h[1]!.slice(i, i + 2), 16)) as Rgb
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(css.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** The color of the header's upper edge, one per skin. */
const tops = new Map<string, Promise<string | null>>()

function topOf(image: string): Promise<string | null> {
  let top = tops.get(image)
  if (!top) {
    tops.clear()
    top = new Promise((resolve) => {
      const img = new Image()
      img.onerror = () => resolve(null)
      img.onload = () => {
        try {
          const c = document.createElement('canvas')
          c.width = img.width
          c.height = 1
          const g = c.getContext('2d')!
          g.drawImage(img, 0, 0)
          const d = g.getImageData(0, 0, img.width, 1).data
          const sum: Rgb = [0, 0, 0]
          for (let i = 0; i < d.length; i += 4) for (const k of [0, 1, 2] as const) sum[k] += d[i + k]!
          resolve(hex(sum.map((n) => n / img.width) as Rgb))
        } catch {
          resolve(null)
        }
      }
      img.src = image
    })
    tops.set(image, top)
  }
  return top
}

let last = ''
let turn = 0

/** `plain`: what is on screen has no header drawn by the skin. */
export async function paintBars(tabs: HTMLElement, head: HTMLElement, plain: boolean): Promise<void> {
  const mine = ++turn
  const face = parseColor(getComputedStyle(tabs).backgroundColor)
  const bottom = face ? hex(face) : '#000000'
  // From the page, as the skin Webamp comes with is only in its styles.
  const image = /url\("?(.+?)"?\)/.exec(getComputedStyle(head.querySelector('.playlist-top-left-fill')!).backgroundImage)?.[1]
  const top = plain || !image ? bottom : ((await topOf(image)) ?? bottom)
  if (mine !== turn || last === top + bottom) return
  last = top + bottom
  // Only Android has this command; without it the bars stay black.
  void invoke('set_bar_colors', { top, bottom }).catch(() => {})
}
