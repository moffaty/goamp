// The phone layout: Webamp's main window across the whole width, as the display
// of the Player tab. The queue and the big buttons under it are GOAMP's own
// (src/phone/shell.ts); the equalizer opens between them on request.

/** Width of Webamp's windows, in skin pixels. */
export const SKIN_WIDTH = 275
/** From this many device pixels per skin pixel uneven ones cannot be seen. */
const FINE = 3

/**
 * The CSS zoom for #webamp on a phone: as wide as the screen. On a coarse
 * screen, a whole number of device pixels per skin pixel.
 */
export function mobileZoom(cssWidth: number, devicePixelRatio: number): number {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1
  const exact = (cssWidth * dpr) / SKIN_WIDTH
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
    win.document.documentElement.style.setProperty('--phone-zoom', String(zoom))
    const layer = el.querySelector<HTMLElement>('.window')?.parentElement?.parentElement
    if (!store || !layer) return
    const r = layer.getBoundingClientRect()
    const x = Math.round(-r.left / zoom + Math.max(0, (width / zoom - SKIN_WIDTH) / 2))
    store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions: { main: { x, y: Math.round(-r.top / zoom) } }, absolute: false })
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
