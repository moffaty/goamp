// The phone layout: Webamp's main window across the whole width, as the display
// of the Player tab. The queue and the big buttons under it are GOAMP's own
// (src/phone/shell.ts); the equalizer opens between them on request.

/** Width of Webamp's windows, in skin pixels. */
export const SKIN_WIDTH = 275
/** The main window's title bar is above the screen: its buttons do nothing on a phone. */
export const TITLE_HEIGHT = 14
/** The strip of the skin's playlist window GOAMP's own header is drawn with. */
export const HEAD_ROWS = 20
/** Device pixels per skin pixel in the header: a whole number, about 40 CSS px high in all. */
export const headScale = (devicePixelRatio: number): number => Math.max(1, Math.floor((42 * (devicePixelRatio || 1)) / HEAD_ROWS))
/** Where the player starts under the header, in skin pixels at `zoom`. */
export const playerTop = (zoom: number, devicePixelRatio: number): number =>
  Math.floor((HEAD_ROWS * headScale(devicePixelRatio)) / (devicePixelRatio || 1) / zoom + 0.01)

/** From this many device pixels per skin pixel uneven ones are hard to see. */
const FINE = 3
/** Of the window's frame, on both sides together, this much may be off the screen. */
const FRAME = 8

/**
 * The CSS zoom for #webamp on a phone: as wide as the screen, with a whole
 * number of device pixels per skin pixel where that nearly fits. A coarse
 * screen always gets a whole number.
 */
export function mobileZoom(cssWidth: number, devicePixelRatio: number): number {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1
  const exact = (cssWidth * dpr) / SKIN_WIDTH
  const whole = Math.round(exact)
  const over = SKIN_WIDTH * (whole - exact)
  if (whole >= FINE && over <= FRAME * whole && over >= -SKIN_WIDTH * exact * 0.04) return whole / dpr
  return (exact >= FINE ? exact : Math.max(1, Math.floor(exact))) / dpr
}

interface WebampStore {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
}

/**
 * The screen width in CSS px. Not innerWidth: a phone browser widens that to
 * fit anything wider than the screen.
 */
const screenWidth = (win: Window) => win.document.documentElement.clientWidth || win.innerWidth

/**
 * Zooms `el` (#webamp) for the phone and keeps the main window at the top.
 * Returns a function that stops following.
 */
export function applyMobileLayout(el: HTMLElement, webamp: unknown, win: Window = window): () => void {
  const store = (webamp as { store?: WebampStore } | null)?.store

  const layout = () => {
    const width = screenWidth(win)
    const zoom = mobileZoom(width, win.devicePixelRatio)
    el.style.zoom = String(zoom)
    const root = win.document.documentElement.style
    const dpr = win.devicePixelRatio || 1
    root.setProperty('--phone-zoom', String(zoom))
    root.setProperty('--phone-head', String(headScale(dpr) / dpr / zoom)) // on top of the zoom around it
    root.setProperty('--phone-head-height', `${(HEAD_ROWS * headScale(dpr)) / dpr}`)
    const layer = el.querySelector<HTMLElement>('.window')?.parentElement?.parentElement
    if (!store || !layer) return
    const r = layer.getBoundingClientRect()
    const x = Math.round((-r.left + (width - SKIN_WIDTH * zoom) / 2) / zoom)
    store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions: { main: { x, y: Math.round(-r.top / zoom) - TITLE_HEIGHT + playerTop(zoom, dpr) } }, absolute: false })
  }

  for (const windowId of ['playlist', 'equalizer']) {
    const w = store?.getState()?.windows?.genWindows?.[windowId]
    if (w?.shade) store?.dispatch({ type: 'TOGGLE_WINDOW_SHADE_MODE', windowId })
    if (w?.open) store?.dispatch({ type: 'CLOSE_WINDOW', windowId })
  }
  // After Webamp's own resize handler, which recentres the windows.
  const onResize = () => win.requestAnimationFrame(layout)
  layout()
  win.addEventListener('resize', onResize)
  return () => win.removeEventListener('resize', onResize)
}
