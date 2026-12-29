/**
 * One look for every GOAMP panel: a draggable retro Winamp window (see
 * retro.ts) and a small set of classes for what goes inside it.
 *
 * Direction (unslop by Damir Sokolovsky, @heydamir, CC BY 4.0):
 * - Chrome is a quiet navy-grey face with 2px bevels, like a 1999 Winamp skin.
 * - The LCD readout (green mono on black) is the one bright element. It is only
 *   for live content: what is playing, a status, a chart. Never for chrome.
 * - Pixel icons from retro.ts replace emoji and text glyphs.
 * - Square corners, a 4px grid, one interface face and one mono face.
 */
import { onBackButtonPress } from '@tauri-apps/api/app'
import { retroWindow } from './retro'
import { errorReason, rawMessage, logError } from '../lib/errors'
import { t } from '../i18n'
import { isMobile } from '../lib/platform'
import { MINI_HEIGHT, TABS_HEIGHT } from '../phone/styles'
import { WindowStack, bindBackGesture } from './window-stack'
import {
  applySkinColors,
  ensureSkinStyles,
  freeSpot,
  growInPlace,
  isSkinWindow,
  layerRoom,
  layerZoom,
  overlaps,
  skinFrameHtml,
  snapToAny,
  FOLLOW_EVENT,
  type Side,
  webampLayer,
  windowBoxes,
} from './skin-window'

const STYLE_ID = 'goamp-retro-ui'

const CSS = `
:root {
  --gr-face: #232438;
  --gr-deep: #15162a;
  --gr-raised: #2d2e4c;
  --gr-hover: #34365a;
  --gr-hi: #55578a;
  --gr-lo: #0b0c18;
  --gr-text: #d8d9f0;
  --gr-text-2: #a3a5c8;
  --gr-text-3: #7d7fa6;
  --gr-lcd-bg: #050806;
  --gr-lcd: #3ee03e;
  --gr-lcd-dim: #1f7a1f;
  --gr-error: #ec5b5b;
  --gr-font: Tahoma, 'MS Sans Serif', 'Segoe UI', sans-serif;
  --gr-mono: 'Lucida Console', Consolas, 'DejaVu Sans Mono', monospace;
  --gr-ease: cubic-bezier(0.22, 1, 0.36, 1);
}

.goamp-retro-window {
  background: var(--gr-face);
  border: 2px solid;
  border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
  box-shadow: 2px 2px 0 rgba(0, 0, 0, 0.45);
  font-family: var(--gr-font);
  font-size: 12px;
  line-height: 16px;
  color: var(--gr-text);
  min-width: 180px;
  display: flex;
  flex-direction: column;
  max-height: inherit;
}
.goamp-retro-titlebar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 20px;
  padding: 0 4px 0 8px;
  cursor: move;
  user-select: none;
  background: linear-gradient(180deg, #3b3c62, #2a2b47);
  border-bottom: 1px solid var(--gr-lo);
  flex: none;
}
.goamp-retro-title {
  flex: 1;
  color: var(--gr-text-2);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.goamp-retro-close {
  color: var(--gr-text-2);
  width: 14px;
  height: 14px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--gr-raised);
  border: 1px solid;
  border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
  cursor: pointer;
  line-height: 0;
}
.goamp-retro-close:active { border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo); }

.gr-panel {
  position: fixed;
  z-index: 10000;
  flex-direction: column;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  box-sizing: border-box;
}
.gr-panel *, .gr-panel *::before, .gr-panel *::after { box-sizing: border-box; }

.gr-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  overflow-y: auto;
  min-height: 0;
}
.gr-body--flush { padding: 0; gap: 0; }

/* Groups */
.gr-section { display: flex; flex-direction: column; gap: 8px; }
.gr-pane { display: flex; flex-direction: column; gap: 12px; }
.gr-pane[hidden] { display: none; }
.gr-section + .gr-section { padding-top: 12px; border-top: 1px solid rgba(216, 217, 240, 0.08); }
.gr-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.gr-feature .gr-btn--primary { height: 28px; background: var(--skin-text, var(--gr-text)); border-color: var(--skin-text, var(--gr-text)); color: var(--skin-bg, var(--gr-face)); }
.gr-feature .gr-btn--primary:hover { background: var(--skin-current, var(--gr-text)); }
.gr-feature { border: 1px solid var(--gr-hi); background: var(--gr-raised); padding: 10px; gap: 8px; }
.gr-section-title { color: var(--gr-text); font-size: 12px; }
.gr-row-inline { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.gr-row-inline > .gr-input { flex: 1; min-width: 0; }
.gr-grow { flex: 1; min-width: 0; }

/* Text roles */
.gr-label { color: var(--gr-text-2); font-size: 11px; }
.gr-meta { color: var(--gr-text-3); font-size: 11px; }
.gr-mono { font-family: var(--gr-mono); font-size: 11px; font-variant-numeric: tabular-nums; }
.gr-hint { color: var(--gr-text-3); font-size: 11px; }
.gr-details > summary { color: var(--gr-text-2); font-size: 11px; cursor: pointer; width: fit-content; }
.gr-details > summary:hover { color: var(--gr-text); }
.gr-details > summary:focus-visible { outline: 1px solid var(--gr-text-2); outline-offset: 1px; }
.gr-details[open] > summary { margin-bottom: 8px; }
.gr-msg { font-size: 11px; color: var(--gr-text-2); min-height: 16px; }
.gr-msg:empty { display: none; }
.gr-tone-ok { color: var(--gr-lcd) !important; }
.gr-tone-error { color: var(--gr-error) !important; }
.gr-tone-muted { color: var(--gr-text-3) !important; }
.gr-tone-info { color: var(--gr-text) !important; }
.gr-empty { color: var(--gr-text-3); font-size: 11px; padding: 12px 8px; text-align: center; }

/* Controls */
.gr-input, .gr-select {
  height: 24px;
  padding: 0 8px;
  background: var(--gr-deep);
  border: 1px solid;
  border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo);
  color: var(--gr-text);
  font-family: var(--gr-font);
  font-size: 12px;
  border-radius: 0;
  outline: none;
  width: 100%;
}
.gr-input::placeholder { color: var(--gr-text-3); }
.gr-input:focus-visible, .gr-select:focus-visible { outline: 1px solid var(--gr-text-2); outline-offset: 1px; }

.gr-btn {
  height: 24px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: var(--gr-raised);
  border: 1px solid;
  border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
  color: var(--gr-text);
  font-family: var(--gr-font);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  border-radius: 0;
  transition: background-color 140ms var(--gr-ease);
}
.gr-btn:hover { background: var(--gr-hover); }
.gr-btn:active { border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo); }
.gr-btn:focus-visible { outline: 1px solid var(--gr-text-2); outline-offset: 1px; }
.gr-btn:disabled { color: var(--gr-text-3); cursor: default; }
.gr-btn--primary { color: var(--gr-lcd); }
.gr-btn--sm { height: 20px; padding: 0 8px; font-size: 11px; }
.gr-btn--icon { width: 20px; height: 20px; padding: 0; }
.gr-btn--block { width: 100%; height: auto; min-height: 24px; white-space: normal; }
.gr-link {
  padding: 0;
  background: none;
  border: none;
  color: var(--gr-text-2);
  font-family: var(--gr-font);
  font-size: 11px;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.gr-link:hover { color: var(--gr-text); }
.gr-link:focus-visible { outline: 1px solid var(--gr-text-2); outline-offset: 1px; }
.gr-btn.is-on { color: var(--gr-lcd); border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo); background: var(--gr-deep); }

.gr-check { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; padding: 4px 0; }
.gr-check input { margin: 1px 0 0; accent-color: var(--gr-lcd-dim); }
.gr-check-text { display: flex; flex-direction: column; gap: 2px; }

.gr-range { width: 100%; accent-color: var(--gr-lcd-dim); margin: 0; }
.gr-range-scale { display: flex; justify-content: space-between; }

/* Tabs: a strip of bevelled buttons, the active one pressed in */
.gr-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.gr-tab {
  height: 20px;
  padding: 0 8px;
  background: var(--gr-raised);
  border: 1px solid;
  border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
  color: var(--gr-text-2);
  font-family: var(--gr-font);
  font-size: 11px;
  cursor: pointer;
  border-radius: 0;
  transition: background-color 140ms var(--gr-ease), color 140ms var(--gr-ease);
}
.gr-tab:hover { background: var(--gr-hover); color: var(--gr-text); }
.gr-tab.is-active { background: var(--gr-deep); color: var(--gr-text); border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo); }
.gr-tab:focus-visible { outline: 1px solid var(--gr-text-2); outline-offset: 1px; }

/* Lists sit in a sunken well */
.gr-list {
  display: flex;
  flex-direction: column;
  background: var(--gr-deep);
  border: 1px solid;
  border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo);
  overflow-y: auto;
  min-height: 0;
}
.gr-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  padding: 4px 8px;
  color: var(--gr-text);
  cursor: pointer;
  transition: background-color 120ms var(--gr-ease);
}
.gr-row:hover { background: var(--gr-raised); }
/* A list is a flex column: without flex: none a long list squeezes its rows
   to min-height and their lines overlap. */
.gr-list > .gr-row { flex: none; }
/* The second line of a row (tags, details) stays one line. */
.gr-grow > .gr-meta { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gr-row.is-missing > :not(.gr-row-actions, .pl-track-net) { opacity: .5; }
.gr-row.is-active { color: var(--gr-lcd); background: var(--gr-lcd-bg); }
.gr-row-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gr-row-meta { color: var(--gr-text-3); font-family: var(--gr-mono); font-size: 11px; font-variant-numeric: tabular-nums; flex: none; }
.gr-row-actions { display: flex; gap: 4px; flex: none; }

/* Chips for tags: small bevelled toggles */
.gr-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.gr-error-block { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 8px 0; }

/* The LCD readout: the one bright element */
.gr-lcd {
  background: var(--gr-lcd-bg);
  border: 1px solid;
  border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo);
  color: var(--gr-lcd);
  font-family: var(--gr-mono);
  font-size: 11px;
  line-height: 16px;
  padding: 8px;
  font-variant-numeric: tabular-nums;
}
.gr-lcd-dim { color: var(--gr-lcd-dim); }

/* Lyrics: quiet lines, the one being sung lit on the LCD */
.gr-ellipsis { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gr-lyrics {
  height: 280px;
  overflow-y: auto;
  padding: 8px 4px;
  background: var(--gr-deep);
  border: 1px solid;
  border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo);
  font-size: 12px;
  line-height: 20px;
}
.gr-lyrics:focus-visible { outline: 1px solid var(--gr-text-2); outline-offset: 1px; }
.gr-lyric-line { padding: 0 6px; color: var(--gr-text-3); transition: color 150ms ease-out, background-color 150ms ease-out; }
.gr-lyric-line.is-current { color: var(--gr-lcd); background: var(--gr-lcd-bg); }
.gr-lyrics-plain { padding: 0 6px; color: var(--gr-text-2); white-space: pre-wrap; }
.gr-lcd-big { font-size: 13px; line-height: 18px; }

/* Status line at the foot of a window */
.gr-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 20px;
  padding: 2px 8px;
  border-top: 1px solid var(--gr-lo);
  color: var(--gr-text-3);
  font-size: 11px;
  flex: none;
}

.gr-icon { display: inline-flex; align-items: center; justify-content: center; width: 8px; height: 8px; line-height: 0; flex: none; }
.gr-icon svg { fill: currentColor; }

.gr-covered { visibility: hidden; }

.gr-panel ::-webkit-scrollbar, .goamp-skin-window ::-webkit-scrollbar { width: 12px; height: 12px; }
.gr-panel ::-webkit-scrollbar-track, .goamp-skin-window ::-webkit-scrollbar-track { background: var(--gr-deep); }
.gr-panel ::-webkit-scrollbar-thumb, .goamp-skin-window ::-webkit-scrollbar-thumb { background: var(--gr-raised); border: 1px solid; border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi); }
`

/** Injects the shared panel stylesheet once. Safe to call from every panel. */
export function ensureRetroStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
}

let topZ = 19000

/** Face, bevel and type of the menus and questions, in the skin's colors. */
export function dressPopup(el: HTMLElement): void {
  ensureRetroStyles()
  ensureSkinStyles()
  el.classList.add('goamp-skin-colors')
  applySkinColors(el)
  el.style.cssText += `
    background: var(--gr-face); border: 2px solid;
    border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
    font-family: var(--gr-font); font-size: 12px; line-height: 16px;
    box-shadow: 2px 2px 0 rgba(0,0,0,0.45);
  `
}

/** Raises a floating window above every other GOAMP window. */
export function bringToFront(el: HTMLElement): void {
  // A skin window is stacked by its positioned wrapper in Webamp's layer.
  const target = isSkinWindow(el) && el.parentElement ? el.parentElement : el
  target.style.zIndex = String(++topZ)
}

/**
 * Puts a panel on the page. A skin window is already in Webamp's layer and
 * stays there; anything else goes to the body.
 */
export function mountPanel(panel: HTMLElement): void {
  if (isSkinWindow(panel) && panel.isConnected) return
  document.body.appendChild(panel)
}

type Pos = { left: number; top: number }

const MARGIN = 40

function clampPos(pos: Pos): Pos {
  return {
    left: Math.min(Math.max(0, pos.left), Math.max(0, window.innerWidth - MARGIN)),
    top: Math.min(Math.max(0, pos.top), Math.max(0, window.innerHeight - MARGIN)),
  }
}

function loadPos(id: string): Pos | null {
  try {
    const raw = localStorage.getItem(`goamp-panel-pos:${id}`)
    return raw ? (JSON.parse(raw) as Pos) : null
  } catch {
    return null
  }
}

export interface RetroPanel {
  /** The positioned container; carries the id and is shown with display:flex. */
  panel: HTMLDivElement
  /** Where the panel's content goes. */
  body: HTMLDivElement
}

/**
 * A floating retro window for a panel. The returned `panel` is hidden
 * (display:none); show it with `panel.style.display = "flex"`. It can be
 * dragged by its title bar, remembers where it was left, and comes to the
 * front when clicked.
 */
export function retroPanel(opts: {
  id: string
  title: string
  width: number
  onClose: () => void
  /** id and accessible name for the close button, kept stable for tests. */
  closeId?: string
  closeLabel?: string
  /** Extra classes for the body, like `gr-body--flush`. */
  bodyClass?: string
  /** Open beside the main window on these sides, in order, every time. */
  prefer?: Side[]
}): RetroPanel {
  ensureRetroStyles()
  // Once Webamp has rendered, panels are drawn by the skin and live beside
  // its windows. Before that (and in unit tests) they are retro windows.
  const layer = webampLayer()
  if (layer) return skinPanel(opts, layer)
  const panel = document.createElement('div')
  panel.id = opts.id
  panel.className = 'gr-panel'
  const saved = loadPos(opts.id)
  const pos = clampPos(
    saved ?? {
      left: Math.round((window.innerWidth - opts.width) / 2),
      top: Math.max(16, Math.round(window.innerHeight * 0.12)),
    },
  )
  panel.style.cssText = `display:none;left:${pos.left}px;top:${pos.top}px;width:${opts.width}px;`
  panel.addEventListener('mousedown', () => bringToFront(panel))

  const body = document.createElement('div')
  body.className = `gr-body${opts.bodyClass ? ` ${opts.bodyClass}` : ''}`

  const frame = retroWindow(
    {
      title: opts.title,
      onClose: opts.onClose,
      dragTarget: panel,
      closeId: opts.closeId,
      closeLabel: opts.closeLabel ?? t('Close {title}', { title: opts.title }),
      onDragEnd: (left, top) => {
        try {
          localStorage.setItem(`goamp-panel-pos:${opts.id}`, JSON.stringify(clampPos({ left, top })))
        } catch {
          /* storage full or blocked: position just is not remembered */
        }
      },
    },
    body,
  )
  panel.appendChild(frame)
  bringToFront(panel)
  return { panel, body }
}

type SkinPos = { x: number; y: number }

// Mobile mode: skin windows open full screen, one at a time (window-stack.ts).
const coverable = new Map<string, HTMLElement>()
const stackListeners = new Set<() => void>()
/** Runs `cb` whenever a phone window, menu or question opens or closes. */
export function onStackChange(cb: () => void): void {
  stackListeners.add(cb)
}
const takeBack = bindBackGesture(
  { get size() { return mobileStack.size }, back: () => mobileStack.back() },
  (handler) =>
    onBackButtonPress(() => handler()).then((l) => () => {
      void l.unregister()
    }),
)
export const mobileStack = new WindowStack((entries) => {
  // A menu or question lies over a window without hiding it.
  const top = entries.filter((e) => coverable.has(e.id)).pop()?.id
  for (const [id, el] of coverable) el.classList.toggle('gr-covered', id !== top && entries.some((e) => e.id === id))
  takeBack(entries.length)
  stackListeners.forEach((cb) => cb())
})

function loadSkinPos(id: string): SkinPos | null {
  try {
    const raw = localStorage.getItem(`goamp-skin-pos:${id}`)
    const pos = raw ? (JSON.parse(raw) as SkinPos) : null
    return pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? pos : null
  } catch {
    return null
  }
}

function saveSkinPos(id: string, pos: SkinPos): void {
  try {
    localStorage.setItem(`goamp-skin-pos:${id}`, JSON.stringify(pos))
  } catch {
    /* storage full or blocked: position just is not remembered */
  }
}

/**
 * A panel drawn by the skin, in Webamp's layer. Same contract as a retro
 * panel: `panel` carries the id and is shown with display:flex. Each time it
 * is shown it keeps its place if that place is free, and otherwise moves to
 * free space beside the player's windows instead of covering them.
 */
function skinPanel(
  opts: {
    id: string
    title: string
    width: number
    onClose: () => void
    closeId?: string
    closeLabel?: string
    bodyClass?: string
    /** Open beside the main window on these sides, in order, every time. */
    prefer?: Side[]
  },
  layer: HTMLElement,
): RetroPanel {
  ensureSkinStyles()
  const root = document.createElement('div')
  root.dataset.goampSkin = ''
  root.style.cssText = 'position:absolute;top:0;left:0;'
  root.innerHTML = skinFrameHtml({
    id: opts.id,
    title: opts.title,
    width: opts.width,
    closeId: opts.closeId,
    closeLabel: opts.closeLabel ?? t('Close {title}', { title: opts.title }),
  })
  const panel = root.firstElementChild as HTMLDivElement
  const body = panel.querySelector<HTMLDivElement>('.goamp-skin-body')!
  body.className = `goamp-skin-body gr-body${opts.bodyClass ? ` ${opts.bodyClass}` : ''}`
  applySkinColors(panel)
  layer.appendChild(root)

  let pos: SkinPos = loadSkinPos(opts.id) ?? { x: 0, y: 0 }
  const moveTo = (p: SkinPos) => {
    pos = { x: Math.round(p.x), y: Math.round(p.y) }
    root.style.transform = `translate(${pos.x}px, ${pos.y}px)`
  }
  moveTo(pos)
  // Docked to the main window: go where it goes.
  root.addEventListener(FOLLOW_EVENT, (e) => {
    const { dx, dy } = (e as CustomEvent<{ dx: number; dy: number }>).detail
    moveTo({ x: pos.x + dx, y: pos.y + dy })
    saveSkinPos(opts.id, pos)
  })

  const close = panel.querySelector<HTMLButtonElement>('.gen-close')!
  close.addEventListener('mousedown', (e) => e.stopPropagation())
  close.addEventListener('click', (e) => {
    e.stopPropagation()
    opts.onClose()
  })

  // Mobile mode: the whole visible page, under nothing and over everything.
  const placeFullScreen = () => {
    const room = layerRoom(layer)
    panel.style.width = `${Math.floor(room.width)}px`
    // Above the tabs and the small player; the first run has the screen to itself.
    const bars = opts.id === 'goamp-welcome' ? 0 : (TABS_HEIGHT + MINI_HEIGHT) / layerZoom()
    panel.style.height = `${Math.floor(room.height - bars)}px`
    panel.style.maxWidth = ''
    panel.style.maxHeight = ''
    moveTo({ x: Math.ceil(room.x), y: Math.ceil(room.y) })
  }
  const mobile = isMobile()
  if (mobile) {
    coverable.set(opts.id, root)
    window.addEventListener('resize', () => {
      if (panel.style.display !== 'none') placeFullScreen()
    })
  }

  // Where to stand when shown: here if free and on screen, else free space.
  const place = () => {
    if (mobile) return placeFullScreen()
    const room = layerRoom(layer)
    panel.style.maxHeight = `${Math.floor(room.height)}px`
    panel.style.maxWidth = `${Math.floor(room.width)}px`
    const size = { width: panel.offsetWidth, height: panel.offsetHeight }
    const taken = windowBoxes(root)
    const here = { ...pos, ...size }
    const onScreen =
      here.x >= room.x &&
      here.y >= room.y &&
      here.x + size.width <= room.x + room.width &&
      here.y + Math.min(size.height, room.height) <= room.y + room.height
    const seen = loadSkinPos(opts.id) !== null
    if (!opts.prefer && seen && onScreen && !taken.some((t) => overlaps(here, t))) return
    const spot = freeSpot(size, taken, room, opts.prefer)
    if (spot) moveTo(spot)
    else if (!onScreen) moveTo({ x: Math.max(room.x, 0), y: Math.max(room.y, 0) })
  }
  let shown = false
  // Placed by us, not moved by hand since: content that loads later and makes
  // the window taller must not grow over others. It stays in its place and
  // scrolls when there is no more space; only without any does it move.
  let autoPlaced = false
  let height = 0
  const refit = () => {
    const room = layerRoom(layer)
    const was = { ...pos, width: panel.offsetWidth, height }
    const scroll = body.scrollTop
    panel.style.maxHeight = `${Math.floor(room.height)}px`
    const kept = growInPlace(was, panel.offsetHeight, windowBoxes(root), room)
    if (kept) {
      panel.style.maxHeight = `${kept.maxHeight}px`
      if (kept.y !== pos.y) moveTo({ x: pos.x, y: kept.y })
    } else place()
    body.scrollTop = scroll
    height = panel.offsetHeight
  }
  if (typeof ResizeObserver !== 'undefined') {
    // In the next frame: fitting changes the size, and doing that while the
    // browser reports sizes makes it raise an error.
    let frame = 0
    new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!autoPlaced || panel.style.display === 'none' || panel.offsetHeight === height) return
        if (mobile) place()
        else refit()
      })
    }).observe(panel)
  }
  new MutationObserver(() => {
    const visible = panel.style.display !== 'none'
    if (visible && !shown) {
      place()
      height = panel.offsetHeight
      autoPlaced = true
      bringToFront(panel)
      if (mobile) mobileStack.push({ id: opts.id, close: opts.onClose })
    } else if (!visible && shown && mobile) {
      mobileStack.remove(opts.id)
    } else if (visible && mobile && !mobileStack.ids().includes(opts.id)) {
      // Closed and opened again before this ran, as a second tap on its tab does.
      mobileStack.push({ id: opts.id, close: opts.onClose })
    }
    shown = visible
  }).observe(panel, { attributes: true, attributeFilter: ['style'] })

  // Drag by the frame, snapping to the other windows like Webamp does.
  panel.addEventListener('mousedown', (e) => {
    bringToFront(panel)
    if (mobile || e.button !== 0) return
    const t = e.target as HTMLElement
    if (t.closest('.goamp-skin-body, .gen-close')) return
    e.preventDefault()
    const zoom = layerZoom()
    const start = { mx: e.clientX, my: e.clientY, ...pos }
    const others = windowBoxes(root)
    const move = (ev: MouseEvent) => {
      moveTo(
        snapToAny(
          {
            x: start.x + (ev.clientX - start.mx) / zoom,
            y: start.y + (ev.clientY - start.my) / zoom,
            width: panel.offsetWidth,
            height: panel.offsetHeight,
          },
          others,
        ),
      )
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      autoPlaced = false
      saveSkinPos(opts.id, pos)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  })

  bringToFront(panel)
  return { panel, body }
}

/** Sets a message line's text and tone in one step. */
export function setTone(
  el: Element | null | undefined,
  text: string,
  tone: 'ok' | 'error' | 'muted' | 'info' = 'info',
): void {
  if (!el) return
  el.textContent = text
  el.classList.remove('gr-tone-ok', 'gr-tone-error', 'gr-tone-muted', 'gr-tone-info')
  el.classList.add(`gr-tone-${tone}`)
}

/** One line for an error shown in a panel: what went wrong, in plain words. */
export function errorText(e: unknown): string {
  return errorReason(e);
}

/**
 * Puts a failed load in place of a panel's content: what could not be done,
 * why in plain words, and "Try again" when `retry` is given. The original
 * error goes to the log, and is the block's tooltip for whoever reports it.
 */
export function showLoadError(
  container: Element | null,
  opts: { what: string; error: unknown; context: string; retry?: () => void },
): void {
  if (!container) return
  logError(opts.error, opts.context)
  const box = document.createElement('div')
  box.className = 'gr-error-block'
  box.setAttribute('role', 'alert')
  box.title = rawMessage(opts.error)
  const what = document.createElement('div')
  what.className = 'gr-msg gr-tone-error'
  what.textContent = opts.what
  const why = document.createElement('div')
  why.className = 'gr-hint'
  why.textContent = errorReason(opts.error)
  box.append(what, why)
  if (opts.retry) {
    const again = document.createElement('button')
    again.className = 'gr-btn gr-btn--sm'
    again.textContent = t('Try again')
    again.addEventListener('click', () => opts.retry?.())
    box.append(again)
  }
  container.replaceChildren(box)
}
