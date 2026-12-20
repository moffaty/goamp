// The phone layout (openspec android-app, "Phone layout"): the main window,
// equalizer and playlist stacked one under the other, centred, and zoomed by
// the largest factor that keeps every skin pixel a whole number of device
// pixels and still fits the screen width. The playlist grows to fill the
// height that is left. Windows cannot be dragged (see touch-shim.ts).

/** Width of Webamp's main, equalizer and playlist windows, in skin pixels. */
export const SKIN_WIDTH = 275
const MAIN_HEIGHT = 116
const EQ_HEIGHT = 116
const SHADE_HEIGHT = 14
/** Webamp's playlist: 116 skin px tall at size 0, plus 29 per size step. */
const PLAYLIST_BASE = 116
const PLAYLIST_STEP = 29
const PLAYLIST_MIN_STEPS = 1

/**
 * The CSS zoom for #webamp on a phone: the largest whole number of device
 * pixels per skin pixel that fits `SKIN_WIDTH` into the screen width,
 * expressed in CSS pixels. Never below one device pixel per skin pixel.
 */
export function mobileZoom(cssWidth: number, devicePixelRatio: number): number {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1
  const factor = Math.max(1, Math.floor((cssWidth * dpr) / SKIN_WIDTH))
  return factor / dpr
}

export interface Room {
  x: number
  y: number
  width: number
  height: number
}

export interface StackLayout {
  positions: Record<'main' | 'equalizer' | 'playlist', { x: number; y: number }>
  /** Playlist size in Webamp's resize steps: [width steps, height steps]. */
  playlistSize: [number, number]
}

/**
 * Where the three windows go in a room of the given size (in skin pixels):
 * centred across, stacked from the top, the playlist filling what is left.
 */
export function stackLayout(room: Room, eqShaded: boolean): StackLayout {
  const x = Math.round(room.x + Math.max(0, (room.width - SKIN_WIDTH) / 2))
  const top = Math.round(room.y)
  const eqHeight = eqShaded ? SHADE_HEIGHT : EQ_HEIGHT
  const left = room.height - MAIN_HEIGHT - eqHeight - PLAYLIST_BASE
  const steps = Math.max(PLAYLIST_MIN_STEPS, Math.floor(left / PLAYLIST_STEP))
  return {
    positions: {
      main: { x, y: top },
      equalizer: { x, y: top + MAIN_HEIGHT },
      playlist: { x, y: top + MAIN_HEIGHT + eqHeight },
    },
    playlistSize: [0, steps],
  }
}

interface WebampStore {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(listener: () => void): () => void
}

/**
 * The screen size in CSS px. Not innerWidth: a phone browser widens that to
 * fit anything wider than the screen.
 */
function screenSize(win: Window): { width: number; height: number } {
  const el = win.document.documentElement
  return { width: el.clientWidth || win.innerWidth, height: el.clientHeight || win.innerHeight }
}

/** The visible page in the coordinates of Webamp's window layer, skin px. */
function roomOf(layer: HTMLElement, zoom: number, win: Window): Room {
  const r = layer.getBoundingClientRect()
  const { width, height } = screenSize(win)
  return { x: -r.left / zoom, y: -r.top / zoom, width: width / zoom, height: height / zoom }
}

/**
 * Zooms `el` (#webamp) for the phone and keeps the windows stacked: on
 * start, when the screen turns, and when the equalizer is rolled up or down.
 * Returns a function that stops following.
 */
export function applyMobileLayout(
  el: HTMLElement,
  webamp: unknown,
  win: Window = window,
): () => void {
  const store = (webamp as { store?: WebampStore } | null)?.store
  let lastShade: boolean | null = null
  const eqShaded = () => Boolean(store?.getState()?.windows?.genWindows?.equalizer?.shade)

  const layout = () => {
    const zoom = mobileZoom(screenSize(win).width, win.devicePixelRatio)
    el.style.zoom = String(zoom)
    const layer = el.querySelector<HTMLElement>('.window')?.parentElement?.parentElement
    if (!store || !layer) return
    const shaded = eqShaded()
    lastShade = shaded
    const { positions, playlistSize } = stackLayout(roomOf(layer, zoom, win), shaded)
    store.dispatch({ type: 'WINDOW_SIZE_CHANGED', windowId: 'playlist', size: playlistSize })
    store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions, absolute: false })
  }

  // After Webamp's own resize handler, which recentres the windows.
  const onResize = () => win.requestAnimationFrame(layout)
  layout()
  win.addEventListener('resize', onResize)
  const unsubscribe = store?.subscribe(() => {
    if (eqShaded() !== lastShade) layout()
  })
  return () => {
    win.removeEventListener('resize', onResize)
    unsubscribe?.()
  }
}
