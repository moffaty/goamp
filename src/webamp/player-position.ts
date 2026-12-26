/**
 * The player opens where it was left. Webamp itself centers its windows on
 * every start.
 */
import { layerZoom } from './skin-window'

const KEY = 'goamp:player-position'
const SAVE_DELAY = 500
/** This much of the main window has to be on the screen to bring it back. */
const VISIBLE = { width: 100, height: 30 }

type Positions = Record<string, { x: number; y: number }>

interface Store {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(cb: () => void): () => void
}

/** The saved places, or null when the player would open off the screen. */
export function usable(saved: unknown, screen: { width: number; height: number }): Positions | null {
  if (!saved || typeof saved !== 'object') return null
  const all = saved as Positions
  if (!Object.values(all).every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return null
  const main = all.main
  if (!main || main.x < 0 || main.y < 0) return null
  if (main.x > screen.width - VISIBLE.width || main.y > screen.height - VISIBLE.height) return null
  return all
}

let place: (() => Positions | undefined) | null = null
/** While the player has stepped aside for a window, its own place is what gets
 *  remembered. `null` when it is back. */
export function rememberInstead(own: (() => Positions | undefined) | null): void {
  place = own
}

function positionsOf(store: Store): Positions {
  const out: Positions = {}
  for (const [id, w] of Object.entries<any>(store.getState()?.windows?.genWindows ?? {})) {
    if (w?.position) out[id] = { x: w.position.x, y: w.position.y }
  }
  return out
}

export function initPlayerPosition(webamp: unknown): void {
  const store = (webamp as { store?: Store } | null)?.store
  if (!store) return
  try {
    const zoom = layerZoom()
    const positions = usable(JSON.parse(localStorage.getItem(KEY) ?? 'null'), {
      width: window.innerWidth / zoom,
      height: window.innerHeight / zoom,
    })
    if (positions) store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions, absolute: true })
  } catch {
    /* unreadable: the player opens in the middle */
  }

  let seen = store.getState()?.windows?.genWindows
  let last = JSON.stringify(positionsOf(store))
  let timer: ReturnType<typeof setTimeout> | null = null
  store.subscribe(() => {
    const now = store.getState()?.windows?.genWindows
    if (now === seen) return
    seen = now
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      const json = JSON.stringify(place?.() ?? positionsOf(store))
      if (json === last) return
      last = json
      try {
        localStorage.setItem(KEY, json)
      } catch {
        /* storage blocked: the place just is not remembered */
      }
    }, SAVE_DELAY)
  })
}
