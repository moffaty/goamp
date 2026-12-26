import { getCurrentWindow } from '@tauri-apps/api/window'
import type { PlayerStore } from '../player/PlayerStore'
import { showStatus } from '../features/autoplay/autoplay-status'
import { logEvent } from '../lib/event-log'
import { t } from '../i18n'
import { initPresetSwitch } from './preset-switch'
import { initVisualizerIdle } from './visualizer-idle'
import { freeSpot, layerRoom, layerZoom, webampLayer, windowBoxes } from './skin-window'
import { mobileStack } from './retro-ui'
import { MINI_HEIGHT, TABS_HEIGHT } from '../phone/styles'
import { isMobile } from '../lib/platform'

let _store: PlayerStore | null = null

/** Call once during app setup, after webamp has rendered. */
export function initMilkdropController(store: PlayerStore): void {
  _store = store
  initVisualizerIdle(store)
  initPresetSwitch(store)
  store.subscribe(checkFullscreen)
  document.addEventListener('fullscreenerror', leaveFailedFullscreen)
  document.addEventListener('fullscreenchange', coverTaskbar)
  // Until full screen opens or is refused, the big picture stays inside its window.
  const style = document.createElement('style')
  style.textContent = '#webamp .gen-window:not(.goamp-skin-window) .gen-middle-center { overflow: hidden; }'
  document.head.appendChild(style)
}

/** Longer than any system takes to switch. */
const FULLSCREEN_WAIT_MS = 1000
let fullscreenCheck: ReturnType<typeof setTimeout> | undefined

/**
 * Webamp draws a screen-sized picture as soon as full screen is asked for. If
 * the system refuses, sometimes without a word, that picture would hang out of
 * the small window.
 */
function checkFullscreen(): void {
  if (!_store?.isMilkdropFullscreen()) {
    clearTimeout(fullscreenCheck)
    fullscreenCheck = undefined
  } else if (fullscreenCheck === undefined) {
    fullscreenCheck = setTimeout(leaveFailedFullscreen, FULLSCREEN_WAIT_MS)
  }
}

function leaveFailedFullscreen(): void {
  if (!_store?.isMilkdropFullscreen() || document.fullscreenElement) return
  _store.setMilkdropFullscreen(false)
  showStatus(t('Full screen did not open'))
}

/**
 * On Windows a page's full screen only fills the app's window, and that one
 * leaves the taskbar visible: the window has to go full screen as well.
 */
function coverTaskbar(): void {
  if (!/Windows/.test(navigator.userAgent)) return
  getCurrentWindow()
    .setFullscreen(!!document.fullscreenElement)
    .catch((error) => logEvent('error', 'window.fullscreen', { error }))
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

const PHONE_ID = 'milkdrop'

/** On a phone it takes the screen down to the small player; back closes it. */
function fillPhone(): void {
  const layer = webampLayer()
  if (!_store || !layer) return
  const room = layerRoom(layer)
  const height = room.height - (TABS_HEIGHT + MINI_HEIGHT) / layerZoom()
  // Webamp's sizes: 275x116 and steps of 25x29.
  _store.dispatch({ type: 'WINDOW_SIZE_CHANGED', windowId: 'milkdrop', size: [Math.max(0, Math.floor((room.width - 275) / 25)), Math.max(0, Math.floor((height - 116) / 29))] })
  _store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions: { milkdrop: { x: Math.round(room.x), y: Math.round(room.y) } }, absolute: true })
  mobileStack.push({ id: PHONE_ID, close: toggleMilkdrop })
}

/** Opens or closes the visualizer. */
export function toggleMilkdrop(): void {
  if (!_store) return
  const wasOpen = _store.isMilkdropOpen()
  _store.toggleMilkdrop()
  if (isMobile()) mobileStack.remove(PHONE_ID)
  if (!wasOpen && _store.isMilkdropOpen()) requestAnimationFrame(isMobile() ? fillPhone : placeMilkdrop)
}
