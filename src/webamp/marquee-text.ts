// The skin's bitmap font (TEXT.BMP) has only Latin letters, so Webamp draws
// Cyrillic as blanks in the song title and the time display. Cyrillic is
// drawn here in the same 4x6 grid and the two colors of the skin font:
// letters that look like Latin ones reuse the skin's own glyph, the rest
// are drawn from the masks below. Other scripts fall back to a pixel font.
import '@fontsource/tiny5/latin.css'
import '@fontsource/tiny5/cyrillic.css'

const STYLE_ID = 'goamp-marquee-text'
const GLYPHS_ID = 'goamp-marquee-glyphs'
const MARK = 'goamp-char'
const GEN_ID = 'goamp-gen-glyphs'

/** Cyrillic capitals that look like a Latin letter of the skin font. */
export const SAME_AS_LATIN: Record<string, string> = {
  А: 'a', В: 'b', Е: 'e', Ё: 'e', К: 'k', М: 'm', Н: 'h', О: 'o', Р: 'p', С: 'c', Т: 't', Х: 'x',
}

/** The other capitals: six rows, '#' is ink. Four columns, five for wide letters. */
export const MASKS: Record<string, string[]> = {
  Б: ['####', '#...', '###.', '#..#', '#..#', '###.'],
  Г: ['####', '#...', '#...', '#...', '#...', '#...'],
  Д: ['.###.', '.#.#.', '.#.#.', '.#.#.', '#####', '#...#'],
  Ж: ['#.#.#', '#.#.#', '.###.', '.###.', '#.#.#', '#.#.#'],
  З: ['###.', '...#', '.##.', '...#', '...#', '###.'],
  И: ['#...#', '#..##', '#.#.#', '##..#', '#...#', '#...#'],
  // No room for the breve in six rows: Й is drawn as И, as Ё is drawn as Е
  Й: ['#...#', '#..##', '#.#.#', '##..#', '#...#', '#...#'],
  Л: ['.###', '.#.#', '.#.#', '.#.#', '.#.#', '#..#'],
  П: ['####', '#..#', '#..#', '#..#', '#..#', '#..#'],
  У: ['#..#', '#..#', '#..#', '.###', '...#', '###.'],
  Ф: ['.###.', '#.#.#', '#.#.#', '.###.', '..#..', '..#..'],
  Ц: ['#.#.', '#.#.', '#.#.', '#.#.', '####', '...#'],
  Ч: ['#..#', '#..#', '#..#', '.###', '...#', '...#'],
  Ш: ['#.#.#', '#.#.#', '#.#.#', '#.#.#', '#.#.#', '#####'],
  Щ: ['#.#.#', '#.#.#', '#.#.#', '#.#.#', '#####', '....#'],
  Ъ: ['##..', '.#..', '.##.', '.#.#', '.#.#', '.##.'],
  Ы: ['#...#', '#...#', '###.#', '#.#.#', '#.#.#', '###.#'],
  Ь: ['#...', '#...', '###.', '#..#', '#..#', '###.'],
  Э: ['###.', '...#', '.###', '...#', '...#', '###.'],
  Ю: ['#.##.', '#.#.#', '###.#', '#.#.#', '#.#.#', '#.##.'],
  Я: ['.###', '#..#', '#..#', '.###', '#..#', '#..#'],
}

/** The same capitals for skins with bold title letters: strokes two wide. */
export const BOLD_MASKS: Record<string, string[]> = {
  Б: ['#####.', '##....', '#####.', '##..##', '##..##', '#####.'],
  Г: ['#####', '##...', '##...', '##...', '##...', '##...'],
  Д: ['..#####.', '..##.##.', '..##.##.', '.##..##.', '########', '##....##'],
  Ж: ['##.##.##', '##.##.##', '.######.', '.######.', '##.##.##', '##.##.##'],
  З: ['#####.', '....##', '..###.', '....##', '....##', '#####.'],
  И: ['##...##', '##..###', '##.####', '####.##', '###..##', '##...##'],
  Й: ['##...##', '##..###', '##.####', '####.##', '###..##', '##...##'],
  Л: ['.#####', '.##.##', '.##.##', '.##.##', '.##.##', '##..##'],
  П: ['######', '##..##', '##..##', '##..##', '##..##', '##..##'],
  У: ['##..##', '##..##', '##..##', '.#####', '....##', '#####.'],
  Ф: ['.######.', '##.##.##', '##.##.##', '.######.', '...##...', '...##...'],
  Ц: ['##..##.', '##..##.', '##..##.', '##..##.', '#######', '.....##'],
  Ч: ['##..##', '##..##', '##..##', '.#####', '....##', '....##'],
  Ш: ['##.##.##', '##.##.##', '##.##.##', '##.##.##', '##.##.##', '########'],
  Щ: ['##.##.##.', '##.##.##.', '##.##.##.', '##.##.##.', '#########', '.......##'],
  Ъ: ['###....', '.##....', '.#####.', '.##..##', '.##..##', '.#####.'],
  Ы: ['##....##', '##....##', '####..##', '##.##.##', '##.##.##', '####..##'],
  Ь: ['##....', '##....', '#####.', '##..##', '##..##', '#####.'],
  Э: ['#####.', '....##', '.#####', '....##', '....##', '#####.'],
  Ю: ['##..####.', '##.##..##', '#####..##', '##.##..##', '##.##..##', '##..####.'],
  Я: ['.#####', '##..##', '##..##', '.#####', '.##.##', '##..##'],
}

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
  /* Tiny5: a 5px pixel font (OFL-1.1), for scripts without glyphs here. */
  font: 8px/6px Tiny5, Tahoma, sans-serif;
  -webkit-font-smoothing: none;
  text-transform: uppercase;
  color: var(--goamp-char-color, #00e000);
}`
  document.head.appendChild(style)
}

/** Whether a character code is Cyrillic with a glyph drawn here. */
export function isDrawnCyrillic(code: number): boolean {
  const up = String.fromCharCode(code).toUpperCase()
  return up in SAME_AS_LATIN || up in MASKS
}

/** Whether Webamp has no glyph for this character code and none is drawn here. */
export function needsText(code: number): boolean {
  return code > 255 && !isDrawnCyrillic(code)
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

const PROBE = 'goamp-glyph-probe'

/** The skin's glyph image for a Latin letter, read from Webamp's own CSS. */
function bgOf(root: HTMLElement, latin: string): string {
  const probe = document.createElement('span')
  probe.className = `character character-${latin.charCodeAt(0)} ${PROBE}`
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  root.appendChild(probe)
  const bg = getComputedStyle(probe).backgroundImage
  probe.remove()
  return bg
}

function drawMask(rows: string[], ink: string, paper: string): string {
  const w = rows[0].length + 1
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = rows.length
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, w, rows.length)
  ctx.fillStyle = ink
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') ctx.fillRect(x, y, 1, 1) }))
  return canvas.toDataURL()
}

function rule(ch: string, css: string): string {
  const codes = new Set([ch.charCodeAt(0), ch.toLowerCase().charCodeAt(0)])
  return [...codes].map((c) => `#webamp .character-${c}`).join(', ') + ` { ${css} }`
}

let builtFrom = ''

/** Build the Cyrillic glyphs from the current skin font; again when it changes. */
function updateGlyphs(root: HTMLElement): void {
  const sample = root.querySelector<HTMLElement>(`.character-97:not(.${PROBE}), .character-65:not(.${PROBE})`)
  const sampleBg = sample ? getComputedStyle(sample).backgroundImage : bgOf(root, 'a')
  const src = sampleBg.match(/^url\("?(.*?)"?\)$/)?.[1]
  if (!src || sampleBg === builtFrom) return
  builtFrom = sampleBg
  const img = new Image()
  img.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = img.width || 5
    canvas.height = img.height || 6
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, 0, 0)
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const at = (x: number, y: number) => {
      const p = (y * canvas.width + x) * 4
      return `rgb(${data[p]},${data[p + 1]},${data[p + 2]})`
    }
    // In the skin's "A" the top-left corner is paper and the next pixel is ink.
    const paper = at(0, 0)
    const ink = at(1, 0)
    root.style.setProperty('--goamp-char-color', ink)
    const rules: string[] = []
    for (const [cy, latin] of Object.entries(SAME_AS_LATIN)) {
      rules.push(rule(cy, `background-image: ${bgOf(root, latin)} !important;`))
    }
    for (const [cy, rows] of Object.entries(MASKS)) {
      const url = drawMask(rows, ink, paper)
      rules.push(rule(cy, `background-image: url(${url}) !important; width: ${rows[0].length + 1}px;`))
    }
    let style = document.getElementById(GLYPHS_ID)
    if (!style) {
      style = document.createElement('style')
      style.id = GLYPHS_ID
      document.head.appendChild(style)
    }
    style.textContent = rules.join('\n')
  }
  img.src = src
}

/** Where the ink of a skin's title letters sits in their 7-row cell. */
export interface GenFit {
  top: number
  height: number
}

/** Title letters (GEN.BMP) follow the skin's own: drawn letters sit on the
 *  rows the skin's letters use (`fit`, measured from its "A": some skins draw
 *  six rows under an empty one, others seven from the top). The six-row
 *  drawing grows by repeating one straight run of a stem (the lowest pair of
 *  equal rows), so a slant or a bar keeps its shape, and shrinks by dropping
 *  that row. They are bold the way the skin's are: a half-tone pixel follows
 *  the last stroke of each row. Gaps inside a letter stay open, so the slant
 *  of И does not fill in into Н. Each starts with an empty column, which
 *  keeps it apart from the letter before. Always 7 rows: the cell's height.
 *  `bold` drawings have their full width already and get no half-tone. */
export function genMask(rows: string[], fit: GenFit = { top: 0, height: 7 }, bold = false): string[] {
  const wide = rows.map((r) => {
    if (bold) return '.' + r
    const last = r.lastIndexOf('#')
    return '.' + [...r + '.'].map((c, i) => (c === '#' ? '#' : i === last + 1 && last >= 0 ? '+' : '.')).join('')
  })
  let at = -1
  for (let i = rows.length - 1; i > 0; i--) if (rows[i] === rows[i - 1]) { at = i; break }
  if (at < 0) at = wide.length - 1
  const height = Math.max(1, Math.min(7, fit.height))
  let body = wide
  while (body.length < height) body = [...body.slice(0, at), body[at]!, ...body.slice(at)]
  while (body.length > height) body = [...body.slice(0, at), ...body.slice(at + 1)]
  const blank = '.'.repeat(wide[0]!.length)
  const top = Math.max(0, Math.min(7 - body.length, fit.top))
  const out = [...Array(top).fill(blank), ...body]
  while (out.length < 7) out.push(blank)
  return out
}

/** The rows a glyph image inks (brighter than halfway from paper to ink). */
export function inkFit(d: Uint8ClampedArray, w: number, h: number, paper: number[], ink: number[]): GenFit {
  const span = Math.abs(ink[0]! + ink[1]! + ink[2]! - paper[0]! - paper[1]! - paper[2]!)
  const base = paper[0]! + paper[1]! + paper[2]!
  let top = -1
  let bottom = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4
      if (Math.abs(d[p]! + d[p + 1]! + d[p + 2]! - base) * 2 > span) {
        if (top < 0) top = y
        bottom = y
        break
      }
    }
  }
  return top < 0 || span === 0 ? { top: 0, height: 7 } : { top, height: bottom - top + 1 }
}

/**
 * Whether a skin's title letters are bold, from its "H": two stems, so a
 * typical row holds twice the stem's width in ink. Soft edges count by their
 * brightness. The median row leaves the crossbar and empty rows out.
 */
export function isBoldH(d: Uint8ClampedArray, w: number, h: number, paper: number[], ink: number[]): boolean {
  const base = paper[0]! + paper[1]! + paper[2]!
  const span = ink[0]! + ink[1]! + ink[2]! - base
  if (!span) return false
  const rows: number[] = []
  for (let y = 0; y < h; y++) {
    let sum = 0
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4
      sum += Math.max(0, (d[p]! + d[p + 1]! + d[p + 2]! - base) / span)
    }
    if (sum > 0.5) rows.push(sum)
  }
  rows.sort((a, b) => a - b)
  return (rows[Math.floor((rows.length - 1) / 2)] ?? 0) >= 3
}

/** CSS class for a title letter that GOAMP draws itself. */
export function genClass(code: number): string {
  return `goamp-gen-${code}`
}

function genProbeBg(root: HTMLElement, latin: string): { bg: string; width: string } {
  const host = document.createElement('div')
  host.className = `gen-window selected ${PROBE}`
  host.style.cssText = 'position:absolute;visibility:hidden'
  const letter = document.createElement('div')
  letter.className = `gen-text-letter gen-text-${latin}`
  host.appendChild(letter)
  root.appendChild(host)
  const cs = getComputedStyle(letter)
  const out = { bg: cs.backgroundImage, width: cs.width }
  host.remove()
  return out
}

let genFrom = ''

function updateGenGlyphs(root: HTMLElement): void {
  const sample = genProbeBg(root, 'a')
  const src = sample.bg.match(/^url\("?(.*?)"?\)$/)?.[1]
  if (!src || sample.bg === genFrom) return
  genFrom = sample.bg
  const pixels = (image: HTMLImageElement) => {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')
    if (!ctx || !image.width) return null
    ctx.drawImage(image, 0, 0)
    return { d: ctx.getImageData(0, 0, canvas.width, canvas.height).data, w: canvas.width, h: canvas.height }
  }
  const stems = new Image()
  const img = new Image()
  const draw = () => {
    // Another skin was loaded while this one's letters were being read.
    if (genFrom !== sample.bg) return
    const a = pixels(img)
    if (!a) return
    const { d } = a
    const rgb = (p: number) => [d[p], d[p + 1], d[p + 2]]
    const paper = rgb(0)
    let ink = paper
    for (let p = 0; p < d.length; p += 4) {
      const c = rgb(p)
      if (c[0] + c[1] + c[2] > ink[0] + ink[1] + ink[2]) ink = c
    }
    const half = paper.map((v, i) => Math.round((v + ink[i]) / 2))
    const fit = inkFit(d, a.w, a.h, paper, ink)
    const hPix = pixels(stems)
    const bold = !!hPix && isBoldH(hPix.d, hPix.w, hPix.h, paper, ink)
    const css = (c: number[]) => `rgb(${c.join(',')})`
    const rules: string[] = []
    const both = (ch: string) => [...new Set([ch.charCodeAt(0), ch.toLowerCase().charCodeAt(0)])]
    for (const [cy, latin] of Object.entries(SAME_AS_LATIN)) {
      const { bg, width } = genProbeBg(root, latin)
      for (const c of both(cy)) rules.push(`#webamp .${genClass(c)} { background-image: ${bg}; width: ${width}; height: 7px; }`)
    }
    for (const [cy, rows] of Object.entries(bold ? BOLD_MASKS : MASKS)) {
      const mask = genMask(rows, fit, bold)
      const c2 = document.createElement('canvas')
      c2.width = mask[0].length
      c2.height = mask.length
      const x = c2.getContext('2d')
      if (!x) continue
      x.fillStyle = css(paper)
      x.fillRect(0, 0, c2.width, c2.height)
      mask.forEach((row, y) => [...row].forEach((ch, i) => {
        if (ch === '.') return
        x.fillStyle = css(ch === '#' ? ink : half)
        x.fillRect(i, y, 1, 1)
      }))
      const url = c2.toDataURL()
      for (const c of both(cy)) rules.push(`#webamp .${genClass(c)} { background-image: url(${url}); width: ${c2.width}px; height: 7px; }`)
    }
    let style = document.getElementById(GEN_ID)
    if (!style) {
      style = document.createElement('style')
      style.id = GEN_ID
      document.head.appendChild(style)
    }
    style.textContent = rules.join('\n')
  }
  const stemSrc = genProbeBg(root, 'h').bg.match(/^url\("?(.*?)"?\)$/)?.[1] ?? src
  stems.src = stemSrc
  img.src = src
  // Either image failing leaves the letters as they were, as before.
  Promise.all([img.decode(), stems.decode()]).then(draw, () => {})
}

function mark(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>(`.character:not(.${MARK})`)) {
    const code = Number(/character-(\d+)/.exec(el.className)?.[1])
    if (needsText(code)) el.classList.add(MARK)
  }
}

/** Start drawing Cyrillic and other scripts in the main window. */
export function initMarqueeText(root: HTMLElement): void {
  ensureStyle()
  let queued = false
  const run = () => {
    queued = false
    mark(root)
    updateGlyphs(root)
    updateGenGlyphs(root)
  }
  new MutationObserver((records) => {
    // Our own probes come and go while glyphs are built; ignore them.
    const ours = records.every((r) =>
      [...r.addedNodes, ...r.removedNodes].every((n) => (n as Element).classList?.contains(PROBE)))
    if (ours || queued) return
    queued = true
    requestAnimationFrame(run)
  }).observe(root, { childList: true, subtree: true })
  // A skin's images arrive in style elements, after the change in the windows:
  // without this the letters stayed the previous skin's until the next change.
  // Our own styles land here too; drawing the same skin again does nothing.
  new MutationObserver(() => {
    if (queued) return
    queued = true
    requestAnimationFrame(run)
  }).observe(document.head, { childList: true, subtree: true, characterData: true })
  run()
}
