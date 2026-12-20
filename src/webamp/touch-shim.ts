// Touch input for Webamp in mobile mode (openspec android-app, "Touch
// input"). Webamp already follows touches on its sliders (position, volume,
// balance, equalizer bands) and turns a tap into a click, so this only adds
// what it lacks on a phone:
//
// - a long press (500 ms without moving) opens the context menu, as a
//   right-click does on desktop;
// - dragging a window's frame does nothing, so the stacked phone layout
//   stays put (mobile-layout.ts);
// - a vertical drag over the playlist's track list scrolls it, instead of
//   moving the touched track.
//
// GOAMP's own windows inside #webamp are ordinary HTML and are left alone.

export const LONG_PRESS_MS = 500
/** How far (CSS px) a finger may wander and still count as holding still. */
export const TOUCH_SLOP = 10
/** A native contextmenu this soon after ours is the same long press. */
const DUPLICATE_MENU_MS = 1000

const TRACKS_SELECTOR = '#playlist-window .playlist-tracks'

export interface TouchShimOptions {
  root?: () => HTMLElement | null
  longPressMs?: number
  doc?: Document
}

/** Starts the shim. Returns a function that removes it. */
export function installTouchShim(opts: TouchShimOptions = {}): () => void {
  const doc = opts.doc ?? document
  const win = doc.defaultView ?? window
  const rootOf = opts.root ?? (() => doc.getElementById('webamp'))
  const longPressMs = opts.longPressMs ?? LONG_PRESS_MS

  let start: { x: number; y: number; target: HTMLElement } | null = null
  let last = { x: 0, y: 0 }
  let timer: ReturnType<typeof setTimeout> | null = null
  let moved = false
  let longPressed = false
  let scrolling: HTMLElement | null = null
  let lastMenuAt = -Infinity

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const inWebamp = (t: EventTarget | null): t is HTMLElement => {
    const root = rootOf()
    const el = t as HTMLElement | null
    return !!root && !!el && root.contains(el) && !el.closest('[data-goamp-skin]')
  }

  const onStart = (e: TouchEvent) => {
    clearTimer()
    start = null
    scrolling = null
    // Reset first: a tap outside Webamp (on the menu a long press just
    // opened) must not inherit the last long press and lose its click.
    longPressed = false
    if (e.touches.length !== 1 || !inWebamp(e.target)) return
    const t = e.touches[0]
    const target = e.target
    start = { x: t.clientX, y: t.clientY, target }
    last = { x: t.clientX, y: t.clientY }
    moved = false
    // Webamp starts a window drag on a touch on a "draggable" frame part.
    if (target.classList.contains('draggable')) e.stopPropagation()
    timer = setTimeout(() => {
      timer = null
      if (!start || moved) return
      longPressed = true
      lastMenuAt = win.performance.now()
      start.target.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: start.x,
          clientY: start.y,
          button: 2,
          buttons: 2,
          view: win,
        }),
      )
    }, longPressMs)
  }

  const onMove = (e: TouchEvent) => {
    if (!start || e.touches.length !== 1) return
    const t = e.touches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (!moved && Math.hypot(dx, dy) > TOUCH_SLOP) {
      moved = true
      clearTimer()
      const tracks = start.target.closest<HTMLElement>(TRACKS_SELECTOR)
      if (tracks && Math.abs(dy) > Math.abs(dx)) scrolling = tracks
    }
    if (scrolling) {
      // Keep Webamp from moving the touched track; scroll the list instead.
      e.stopPropagation()
      if (e.cancelable) e.preventDefault()
      const deltaY = last.y - t.clientY
      if (deltaY !== 0) {
        scrolling.dispatchEvent(
          new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, deltaMode: 0 }),
        )
      }
    }
    last = { x: t.clientX, y: t.clientY }
  }

  const onEnd = (e: TouchEvent) => {
    clearTimer()
    // A long press ends without the click (and mousedown) a tap would send:
    // the mousedown would close the menu it just opened.
    if (longPressed && e.cancelable) e.preventDefault()
    if (scrolling) e.stopPropagation()
    start = null
    scrolling = null
  }

  // The browser may open its own context menu for the same long press.
  const onContextMenu = (e: MouseEvent) => {
    if (e.isTrusted && win.performance.now() - lastMenuAt < DUPLICATE_MENU_MS) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }

  const capture = { capture: true, passive: false } as const
  doc.addEventListener('touchstart', onStart, capture)
  doc.addEventListener('touchmove', onMove, capture)
  doc.addEventListener('touchend', onEnd, capture)
  doc.addEventListener('touchcancel', onEnd, capture)
  win.addEventListener('contextmenu', onContextMenu, true)
  return () => {
    clearTimer()
    doc.removeEventListener('touchstart', onStart, capture)
    doc.removeEventListener('touchmove', onMove, capture)
    doc.removeEventListener('touchend', onEnd, capture)
    doc.removeEventListener('touchcancel', onEnd, capture)
    win.removeEventListener('contextmenu', onContextMenu, true)
  }
}
