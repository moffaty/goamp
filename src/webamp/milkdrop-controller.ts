import type { PlayerStore } from '../player/PlayerStore'
import { freeSpot, layerRoom, webampLayer, windowBoxes } from './skin-window'

let _store: PlayerStore | null = null

/** Call once during app setup, after webamp has rendered. */
export function initMilkdropController(store: PlayerStore): void {
  _store = store
}

/** The visualizer's window: the one of Webamp's drawn with the general frame. */
function milkdropWindow(layer: HTMLElement): { wrapper: HTMLElement; width: number; height: number } | null {
  for (const wrapper of Array.from(layer.children) as HTMLElement[]) {
    const win = wrapper.dataset.goampSkin === undefined ? wrapper.querySelector<HTMLElement>('.gen-window') : null
    if (win) return { wrapper, width: win.offsetWidth, height: win.offsetHeight }
  }
  return null
}

/** Puts the visualizer in free space beside the player: Webamp opens it in the corner. */
export function placeMilkdrop(): void {
  const layer = webampLayer()
  const own = layer && milkdropWindow(layer)
  if (!_store || !layer || !own) return
  const spot = freeSpot({ width: own.width, height: own.height }, windowBoxes(own.wrapper), layerRoom(layer))
  if (!spot) return
  _store.dispatch({
    type: 'UPDATE_WINDOW_POSITIONS',
    positions: { milkdrop: { x: Math.round(spot.x), y: Math.round(spot.y) } },
    absolute: true,
  })
}

/** Opens or closes the visualizer. */
export function toggleMilkdrop(): void {
  if (!_store) return
  const wasOpen = _store.isMilkdropOpen()
  _store.toggleMilkdrop()
  if (!wasOpen && _store.isMilkdropOpen()) requestAnimationFrame(placeMilkdrop)
}
