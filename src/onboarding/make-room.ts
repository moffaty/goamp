/** The player steps aside when no side of it is wide enough for our window. */
import { isMobile } from '../lib/platform'
import { rememberInstead } from '../webamp/player-position'
import { layerRoom, webampLayer, windowBoxes } from '../webamp/skin-window'

export const WIDTH = 496
const MIN_WIDTH = 300
export const HEIGHT = 720
const MIN_HEIGHT = 240

export interface Store { getState(): any; dispatch(a: { type: string; [k: string]: unknown }): void }
type Positions = Record<string, { x: number; y: number }>
const positions = (s: Store): Positions =>
  Object.fromEntries(Object.entries<any>(s.getState().windows.genWindows).filter(([, w]) => w?.position).map(([id, w]) => [id, { x: w.position.x, y: w.position.y }]))
const put = (s: Store, p: Positions) => s.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions: p, absolute: true })

export interface Room { width: number; /** Less than usual when the window goes under the player. */ height?: number; undo?: () => void; home?: () => Positions | undefined }
/** Width for our window. Moves the player left when no side of it is wide enough.
 *  `home` is where the player stood before an earlier move. */
export function makeRoom(store: Store | undefined, own: Element | null, home?: Positions): Room {
  rememberInstead(null)
  const layer = webampLayer()
  if (layer && isMobile()) return { width: Math.floor(layerRoom(layer).width) } // there a window takes the whole screen
  const boxes = windowBoxes(own ?? undefined)
  if (!layer || !boxes.length) return { width: WIDTH }
  const room = layerRoom(layer)
  const here = store ? positions(store) : {}
  const id0 = Object.keys(here)[0]
  let shift = home && id0 ? home[id0].x - here[id0].x : 0
  const w0 = Math.max(...boxes.map((b) => b.x + b.width)) - Math.min(...boxes.map((b) => b.x))
  let x1 = Math.min(...boxes.map((b) => b.x)) + shift
  const inside = Math.max(room.x, Math.min(x1, room.x + room.width - w0)) // the page may have shrunk
  shift += Math.round(inside - x1)
  x1 = inside
  const x2 = x1 + w0
  const move = (dx: number) => Object.fromEntries(Object.entries(here).map(([id, p]) => [id, { x: p.x + dx, y: p.y }]))
  const right = room.x + room.width - x2, left = x1 - room.x
  const width = Math.floor(Math.min(WIDTH, room.width - w0))
  const fits = right >= WIDTH || left >= WIDTH
  if (!store || fits || width < MIN_WIDTH) {
    if (store && shift) put(store, move(shift))
    if (fits) return { width: WIDTH }
    const beside = Math.floor(Math.min(WIDTH, Math.max(left, right)))
    if (beside >= MIN_WIDTH) return { width: beside }
    // No room beside the player: under it.
    const under = Math.floor(room.y + room.height - Math.max(...boxes.map((b) => b.y + b.height)))
    return { width: Math.floor(Math.min(WIDTH, room.width)), height: Math.max(MIN_HEIGHT, Math.min(HEIGHT, under)) }
  }
  const was = move(shift)
  put(store, move(shift + Math.floor(room.x + room.width - width - x2)))
  const moved = JSON.stringify(positions(store))
  // Back to its place afterwards, unless the user has moved it since.
  const still = () => JSON.stringify(positions(store)) === moved
  const stood = () => (still() ? was : undefined)
  rememberInstead(stood) // closing the app now must not leave the player aside
  return { width, undo: () => { rememberInstead(null); if (still()) put(store, was) }, home: stood }
}

