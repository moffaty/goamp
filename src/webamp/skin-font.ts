/**
 * Skins name a playlist font that was chosen for English text. When that font
 * has no Cyrillic, the browser draws each Russian letter with whatever font it
 * falls back to, so one title mixes two faces. This finds the installed font
 * with Cyrillic whose Latin letters are closest in size and width to the
 * skin's, and puts it right after the skin's font: Latin stays in the skin's
 * font, Cyrillic gets the closest match instead of a random fallback.
 */

/** Width of `text` drawn in the CSS font-family list `family`. */
export type Measure = (family: string, text: string) => number

const LATIN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
const CYRILLIC = 'ЖЩЮЯБДФЫжщюябдфы'
/** Generic families that differ from each other, so a font cannot match both by chance. */
const GENERICS = ['monospace', 'serif']
/** Widths that tell typefaces apart: narrow, wide, lower case, capitals, digits. */
const PROBES = ['iiiiiiiiii', 'MMMMMMMMMM', 'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789']

/** Common fonts that have Cyrillic, on Windows, macOS and Linux. */
export const CYRILLIC_FONTS = [
  'Arial', 'Tahoma', 'Verdana', 'Trebuchet MS', 'Segoe UI', 'Microsoft Sans Serif', 'Lucida Sans Unicode',
  'Calibri', 'Candara', 'Corbel', 'Franklin Gothic Medium', 'Comic Sans MS', 'Impact',
  'Segoe Print', 'Segoe Script', 'Ink Free', 'Gabriola', 'Bahnschrift',
  'Courier New', 'Lucida Console', 'Consolas',
  'Times New Roman', 'Georgia', 'Palatino Linotype', 'Cambria', 'Constantia',
  'Helvetica Neue', 'Geneva', 'Menlo', 'Monaco',
  'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif', 'Liberation Sans', 'Liberation Mono', 'Liberation Serif',
  'Noto Sans', 'Noto Serif', 'Ubuntu', 'PT Sans', 'PT Serif',
]

const quote = (font: string) => JSON.stringify(font)
const familyList = (fonts: (string | null)[]) =>
  [...new Set(fonts.filter((f): f is string => !!f))].map(quote).join(', ') + ', sans-serif'

/** Whether `font` draws `text` itself, rather than leaving it to a fallback. */
export function draws(font: string, text: string, measure: Measure): boolean {
  return GENERICS.some((g) => measure(`${quote(font)}, ${g}`, text) !== measure(g, text))
}

/**
 * The installed font with Cyrillic that looks most like `font`, or null when
 * `font` has Cyrillic of its own or is not installed (then the browser's own
 * fallback draws both scripts alike).
 */
export function cyrillicPartner(font: string, measure: Measure, candidates = CYRILLIC_FONTS): string | null {
  if (!draws(font, LATIN, measure) || draws(font, CYRILLIC, measure)) return null
  const shape = (f: string) => PROBES.map((p) => measure(`${quote(f)}, monospace`, p))
  const target = shape(font)
  let best: string | null = null
  let bestScore = Infinity
  for (const c of candidates) {
    if (c === font || !draws(c, CYRILLIC, measure)) continue
    const s = shape(c)
    const score = s.reduce((sum, w, i) => sum + Math.abs(Math.log(w / target[i])), 0)
    if (score < bestScore) {
      best = c
      bestScore = score
    }
  }
  return best
}

let canvasMeasure: Measure | null | undefined

function browserMeasure(): Measure | null {
  if (canvasMeasure !== undefined) return canvasMeasure
  canvasMeasure = null
  try {
    const ctx = document.createElement('canvas').getContext('2d')
    if (ctx) {
      canvasMeasure = (family, text) => {
        ctx.font = `32px ${family}`
        return ctx.measureText(text).width
      }
    }
  } catch {
    /* no canvas: keep the skin's font as is */
  }
  return canvasMeasure
}

const MONO_KEY = 'goamp:mono-font'
/** The face of the message line; each of these fonts has Cyrillic. */
const MONO_STACK = "'Lucida Console', Consolas, Menlo, 'DejaVu Sans Mono', monospace"

/** Terminal look, unless the user prefers the skin's font. */
export function isMonoFont(): boolean {
  return localStorage.getItem(MONO_KEY) !== '0'
}

/** Windows on screen follow through `setMonoFont()` in skin-window.ts. */
export function storeMonoFont(on: boolean): void {
  localStorage.setItem(MONO_KEY, on ? '1' : '0')
}

const stacks = new Map<string, string>()

/** The CSS font-family for the skin's font, with a Cyrillic partner when it needs one. */
export function skinFontStack(font: string, measure: Measure | null = browserMeasure()): string {
  if (isMonoFont()) return MONO_STACK
  const cached = stacks.get(font)
  if (cached) return cached
  const partner = measure ? cyrillicPartner(font, measure) : null
  const stack = familyList([font, partner, 'Arial'])
  if (measure) stacks.set(font, stack)
  return stack
}

const STYLE_ID = 'goamp-skin-font'

/**
 * Webamp writes the skin's font straight onto the playlist window; this adds
 * the Cyrillic partner there too. Nothing is added when the font needs none.
 */
export function applyPlaylistFont(font: string, measure: Measure | null = browserMeasure()): void {
  const stack = skinFontStack(font, measure)
  const plain = familyList([font, 'Arial'])
  let style = document.getElementById(STYLE_ID)
  if (stack === plain) {
    style?.remove()
    return
  }
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.appendChild(style)
  }
  style.textContent = `#webamp #playlist-window { font-family: ${stack} !important; }`
}
