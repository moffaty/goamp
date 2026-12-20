/**
 * GOAMP windows drawn by the current Winamp skin, like Webamp's own Milkdrop
 * window: the "gen" frame from GEN.BMP, the skin's title letters and the
 * colors of its playlist (PLEDIT.TXT). They live in the layer Webamp puts its
 * windows in, so they scale with the player, snap to its windows the way
 * Webamp windows snap to each other, and open in free space beside them.
 */
import type Webamp from 'webamp'

/** Webamp's own snap distance (snapUtils.ts), in skin pixels. */
export const SNAP_DISTANCE = 15

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

const near = (a: number, b: number) => Math.abs(a - b) < SNAP_DISTANCE
const overlapX = (a: Box, b: Box) =>
  a.x <= b.x + b.width + SNAP_DISTANCE && b.x <= a.x + a.width + SNAP_DISTANCE
const overlapY = (a: Box, b: Box) =>
  a.y <= b.y + b.height + SNAP_DISTANCE && b.y <= a.y + a.height + SNAP_DISTANCE

/** Where `a` snaps to `b`, per axis (undefined = no snap), as Webamp does. */
export function snapTo(a: Box, b: Box): { x?: number; y?: number } {
  let x: number | undefined
  let y: number | undefined
  if (overlapY(a, b)) {
    if (near(a.x, b.x + b.width)) x = b.x + b.width
    else if (near(a.x + a.width, b.x)) x = b.x - a.width
    else if (near(a.x, b.x)) x = b.x
    else if (near(a.x + a.width, b.x + b.width)) x = b.x + b.width - a.width
  }
  if (overlapX(a, b)) {
    if (near(a.y, b.y + b.height)) y = b.y + b.height
    else if (near(a.y + a.height, b.y)) y = b.y - a.height
    else if (near(a.y, b.y)) y = b.y
    else if (near(a.y + a.height, b.y + b.height)) y = b.y + b.height - a.height
  }
  return { x, y }
}

/** `a` moved to the closest snap against any of `others`, each axis apart. */
export function snapToAny(a: Box, others: Box[]): { x: number; y: number } {
  let best = { x: a.x, y: a.y }
  let dx = Infinity
  let dy = Infinity
  for (const b of others) {
    const s = snapTo(a, b)
    if (s.x !== undefined && Math.abs(s.x - a.x) < dx) {
      dx = Math.abs(s.x - a.x)
      best = { ...best, x: s.x }
    }
    if (s.y !== undefined && Math.abs(s.y - a.y) < dy) {
      dy = Math.abs(s.y - a.y)
      best = { ...best, y: s.y }
    }
  }
  return best
}

/** True if two boxes share some area (touching edges do not count). */
export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * A spot for a window of `size` beside one of `taken`, inside `room`. Tries
 * each taken window in order: its right, below it, its left, above it. The
 * first spot that covers nothing wins; if every spot covers something, the
 * one that covers least, where covering the first taken window (the main
 * window) weighs most. Null when nothing is taken.
 */
export function freeSpot(
  size: { width: number; height: number },
  taken: Box[],
  room: Box,
): { x: number; y: number } | null {
  // A window taller than the room scrolls, so it only needs its visible part.
  const h = Math.min(size.height, room.height)
  const clamp = (v: number, lo: number, span: number) => Math.max(lo, Math.min(v, lo + span))
  let best: { x: number; y: number } | null = null
  let bestCover = Infinity
  for (const t of taken) {
    for (const s of [
      { x: t.x + t.width, y: t.y },
      { x: t.x, y: t.y + t.height },
      { x: t.x - size.width, y: t.y },
      { x: t.x, y: t.y - h },
    ]) {
      const spot = {
        x: clamp(s.x, room.x, Math.max(0, room.width - size.width)),
        y: clamp(s.y, room.y, Math.max(0, room.height - h)),
      }
      const box = { ...spot, width: size.width, height: h }
      // Covering the main window (the first taken box) is the worst choice.
      const cover = taken.reduce((sum, o, i) => sum + overlapArea(box, o) * (i === 0 ? 1000 : 1), 0)
      if (cover === 0) return spot
      if (cover < bestCover) {
        bestCover = cover
        best = spot
      }
    }
  }
  return best
}

/** The container Webamp positions its windows in, or null before it renders. */
export function webampLayer(): HTMLElement | null {
  const win = document.querySelector<HTMLElement>('#webamp .window')
  return win?.parentElement?.parentElement ?? null
}

function translateOf(el: HTMLElement): { x: number; y: number } {
  const m = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px\s*\)/.exec(el.style.transform)
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 }
}

/**
 * Boxes of every visible window in the layer, Webamp's and GOAMP's, in skin
 * pixels. `except` (a wrapper) is left out. Webamp windows come first.
 */
export function windowBoxes(except?: Element): Box[] {
  const layer = webampLayer()
  if (!layer) return []
  const boxes: Array<Box & { ours: boolean }> = []
  for (const wrapper of Array.from(layer.children) as HTMLElement[]) {
    if (wrapper === except || wrapper.style.position !== 'absolute') continue
    // Webamp nests some windows (the playlist) a level deeper.
    const win = wrapper.querySelector<HTMLElement>('.window, .gr-skin')
    if (!win || win.offsetWidth === 0 || win.offsetHeight === 0) continue
    const { x, y } = translateOf(wrapper)
    boxes.push({
      x,
      y,
      width: win.offsetWidth,
      height: win.offsetHeight,
      ours: wrapper.dataset.goampSkin !== undefined,
    })
  }
  return boxes
    .sort((a, b) => Number(a.ours) - Number(b.ours))
    .map(({ x, y, width, height }) => ({ x, y, width, height }))
}

/** The zoom pixel snapping puts on #webamp (1 when there is none). */
export function layerZoom(): number {
  const el = document.getElementById('webamp')
  const z = el ? Number(getComputedStyle(el).zoom) : 1
  return Number.isFinite(z) && z > 0 ? z : 1
}

/**
 * The visible part of the page, in the layer's skin pixels. The root
 * element's client size, not innerWidth: a phone browser widens innerWidth to
 * fit anything wider than the screen, such as a window before it is placed.
 */
export function layerRoom(layer: HTMLElement): Box {
  const zoom = layerZoom()
  const r = layer.getBoundingClientRect()
  const page = document.documentElement
  return {
    x: -r.left / zoom,
    y: -r.top / zoom,
    width: (page.clientWidth || window.innerWidth) / zoom,
    height: (page.clientHeight || window.innerHeight) / zoom,
  }
}

/** The skin's playlist colors and font, with Webamp's defaults. */
export interface SkinStyle {
  normal: string
  current: string
  normalbg: string
  selectedbg: string
  font: string
}

const DEFAULT_STYLE: SkinStyle = {
  normal: '#00FF00',
  current: '#FFFFFF',
  normalbg: '#000000',
  selectedbg: '#0000FF',
  font: 'Arial',
}

type Store = { getState(): any; subscribe(cb: () => void): () => void }
let skinSource: Webamp | null = null

const storeOf = (w: Webamp | null) => (w as unknown as { store?: Store } | null)?.store

/** The current skin's playlist style. */
export function skinStyle(): SkinStyle {
  return { ...DEFAULT_STYLE, ...(storeOf(skinSource)?.getState()?.display?.skinPlaylistStyle ?? {}) }
}

/** Puts the skin's colors on a GOAMP skin window as CSS variables. */
export function applySkinColors(win: HTMLElement): void {
  const s = skinStyle()
  win.style.setProperty('--skin-text', s.normal)
  win.style.setProperty('--skin-current', s.current)
  win.style.setProperty('--skin-bg', s.normalbg)
  win.style.setProperty('--skin-selected', s.selectedbg)
  win.style.setProperty('--gr-font', `${JSON.stringify(s.font)}, Arial, sans-serif`)
}

/**
 * Lets skin windows read the skin from `webamp` and repaints them when the
 * skin changes.
 */
export function registerSkinSource(webamp: Webamp): void {
  skinSource = webamp
  const store = storeOf(webamp)
  if (!store) return
  let last = store.getState()?.display?.skinPlaylistStyle
  store.subscribe(() => {
    const now = store.getState()?.display?.skinPlaylistStyle
    if (now === last) return
    last = now
    document.querySelectorAll<HTMLElement>('.gr-skin').forEach(applySkinColors)
  })
}

/** The skin's title font has letters and a space; anything else is skipped. */
export function titleLetters(title: string): string {
  return [...title.toLowerCase()]
    .filter((c) => /[a-z ]/.test(c))
    .map((c) => `<div class="gen-text-letter gen-text-${c === ' ' ? 'space' : c}"></div>`)
    .join('')
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** The markup of a gen frame; the content goes into `.goamp-skin-body`. */
export function skinFrameHtml(opts: {
  id: string
  title: string
  width: number
  closeId?: string
  closeLabel: string
}): string {
  return `<div id="${attr(opts.id)}" class="gen-window selected goamp-skin-window gr-skin" style="display:none;width:${opts.width}px" role="dialog" aria-label="${attr(opts.title)}">
  <div class="gen-top">
    <div class="gen-top-left"></div>
    <div class="gen-top-left-fill"></div>
    <div class="gen-top-left-end"></div>
    <div class="gen-top-title" aria-hidden="true">${titleLetters(opts.title)}</div>
    <div class="gen-top-right-end"></div>
    <div class="gen-top-right-fill"></div>
    <div class="gen-top-right"><button class="gen-close"${opts.closeId ? ` id="${attr(opts.closeId)}"` : ''} aria-label="${attr(opts.closeLabel)}"></button></div>
  </div>
  <div class="gen-middle">
    <div class="gen-middle-left"><div class="gen-middle-left-bottom"></div></div>
    <div class="gen-middle-center"><div class="goamp-skin-body"></div></div>
    <div class="gen-middle-right"><div class="gen-middle-right-bottom"></div></div>
  </div>
  <div class="gen-bottom">
    <div class="gen-bottom-left"></div>
    <div class="gen-bottom-right"></div>
  </div>
</div>`
}

/** True if `el` is a GOAMP window drawn by the skin. */
export function isSkinWindow(el: Element | null | undefined): boolean {
  return !!el && el.classList.contains('gr-skin')
}

const STYLE_ID = 'goamp-skin-window-styles'

/**
 * The frame comes from Webamp's skin CSS. This maps the shared panel classes
 * (retro-ui.ts) onto the skin's playlist colors, so every panel follows the
 * skin without styles of its own.
 */
export function ensureSkinStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
#webamp .goamp-skin-window {
  height: auto;
  min-width: 150px;
  image-rendering: pixelated;
  --gr-face: var(--skin-bg);
  --gr-deep: color-mix(in srgb, var(--skin-bg) 70%, black);
  --gr-raised: color-mix(in srgb, var(--skin-bg) 86%, var(--skin-text));
  --gr-hover: color-mix(in srgb, var(--skin-bg) 76%, var(--skin-text));
  --gr-hi: color-mix(in srgb, var(--skin-bg) 55%, var(--skin-text));
  --gr-lo: color-mix(in srgb, var(--skin-bg) 50%, black);
  --gr-text: var(--skin-text);
  --gr-text-2: color-mix(in srgb, var(--skin-text) 78%, var(--skin-bg));
  --gr-text-3: color-mix(in srgb, var(--skin-text) 58%, var(--skin-bg));
  --gr-lcd-bg: color-mix(in srgb, var(--skin-bg) 80%, black);
  --gr-lcd: var(--skin-current);
  --gr-lcd-dim: color-mix(in srgb, var(--skin-current) 45%, var(--skin-bg));
  --gr-error: var(--skin-current);
}
#webamp .goamp-skin-window .gen-middle { min-height: 0; }
#webamp .goamp-skin-window .gen-middle-left, #webamp .goamp-skin-window .gen-middle-right { flex: none; }
#webamp .goamp-skin-window .gen-middle-center { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
#webamp .goamp-skin-window .gen-close { border: none; padding: 0; background-color: transparent; cursor: pointer; }
#webamp .goamp-skin-window .gen-close:focus-visible { outline: 1px dotted var(--skin-current); }
#webamp .goamp-skin-body, #webamp .goamp-skin-body * { box-sizing: border-box; }
#webamp .goamp-skin-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--gr-face);
  color: var(--gr-text);
  font-family: var(--gr-font);
  font-size: 11px;
  line-height: 14px;
  cursor: default;
  image-rendering: auto;
}
#webamp .goamp-skin-body input, #webamp .goamp-skin-body textarea { user-select: text; }
`
  document.head.appendChild(style)
}
