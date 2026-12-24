import type { PlayerStore } from '../player/PlayerStore'
import { initVisualizerIdle } from './visualizer-idle'
import { freeSpot, layerRoom, webampLayer, windowBoxes } from './skin-window'

let _store: PlayerStore | null = null

/** Call once during app setup, after webamp has rendered. */
export function initMilkdropController(store: PlayerStore): void {
  _store = store
  initVisualizerIdle(store)
}

/** Whether an element belongs to the visualizer's window. */
export function isInMilkdrop(el: Element): boolean {
  const layer = webampLayer()
  return !!layer && !!milkdropWindow(layer)?.wrapper.contains(el)
}

/** Opens the visualizer if it is closed. */
export function openMilkdrop(): void {
  if (_store && !_store.isMilkdropOpen()) toggleMilkdrop()
}

export function randomPreset(): void {
  const count = _store?.getMilkdropPresets().length ?? 0
  if (!_store || count < 2) return
  const step = 1 + Math.floor(Math.random() * (count - 1))
  _store.selectMilkdropPreset(((_store.getMilkdropPresetIndex() ?? 0) + step) % count)
}

export function arePresetsCycling(): boolean {
  return _store?.arePresetsCycling() ?? false
}

export function togglePresetCycling(): void {
  _store?.togglePresetCycling()
}

export function milkdropFullscreen(): void {
  _store?.setMilkdropFullscreen(true)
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
