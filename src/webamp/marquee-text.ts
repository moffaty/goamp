// The skin's bitmap font (TEXT.BMP) has only Latin letters, so Webamp draws
// Cyrillic and other scripts as blanks in the song title and the time
// display. Such characters are shown as small text in the font's own color.

import '@fontsource/tiny5/latin.css'
import '@fontsource/tiny5/cyrillic.css'

const STYLE_ID = 'goamp-marquee-text'
const MARK = 'goamp-char'

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
#webamp .character.${MARK} {
  background: none !important;
  text-indent: 0;
  width: auto;
  height: 6px;
  overflow: visible;
  vertical-align: top;
  /* Tiny5: a 5px pixel font, the same size as the skin glyphs (OFL-1.1). */
  font: 8px/6px Tiny5, Tahoma, sans-serif;
  -webkit-font-smoothing: none;
  text-transform: uppercase;
  color: var(--goamp-char-color, #00e000);
}`
  document.head.appendChild(style)
}

/** Whether Webamp has no glyph for this character code. */
export function needsText(code: number): boolean {
  return code > 255
}

/** The text color of a glyph image: its second most common pixel color. */
export function glyphColor(pixels: Uint8ClampedArray): string | null {
  const counts = new Map<string, number>()
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    const key = `${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const pick = sorted[1] ?? sorted[0]
  return pick ? `rgb(${pick[0]})` : null
}

let colorFrom = ''

function updateColor(root: HTMLElement): void {
  const sample = root.querySelector<HTMLElement>('.character-97, .character-65')
  if (!sample) return
  const url = getComputedStyle(sample).backgroundImage
  if (!url || url === colorFrom) return
  colorFrom = url
  const src = url.match(/^url\("?(.*?)"?\)$/)?.[1]
  if (!src) return
  const img = new Image()
  img.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = img.width || 5
    canvas.height = img.height || 6
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, 0, 0)
    const color = glyphColor(ctx.getImageData(0, 0, canvas.width, canvas.height).data)
    if (color) root.style.setProperty('--goamp-char-color', color)
  }
  img.src = src
}

function mark(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>(`.character:not(.${MARK})`)) {
    const code = Number(/character-(\d+)/.exec(el.className)?.[1])
    if (needsText(code)) el.classList.add(MARK)
  }
}

/** Start drawing non-Latin characters in the main window as text. */
export function initMarqueeText(root: HTMLElement): void {
  ensureStyle()
  let queued = false
  const run = () => {
    queued = false
    mark(root)
    updateColor(root)
  }
  new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(run)
  }).observe(root, { childList: true, subtree: true })
  run()
}
