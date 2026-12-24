import type { PlayerStore } from '../player/PlayerStore'

/**
 * Changes the visualizer's preset by itself, at the interval from Settings.
 *
 * Webamp has its own timer, fixed at 15 seconds and only during music. It is
 * switched off, so that one setting decides.
 */

export const PRESET_INTERVALS = [10, 15, 30, 60, 120, 300] as const
const DEFAULT_SECONDS = 15
const ON_KEY = 'goamp:preset-switch'
const SECONDS_KEY = 'goamp:preset-switch-seconds'

let store: PlayerStore | null = null
let timer: ReturnType<typeof setTimeout> | undefined
/** What the running countdown belongs to; a change starts it anew. */
let countingFor = ''

export function isPresetSwitchOn(): boolean {
  return localStorage.getItem(ON_KEY) !== '0'
}

export function setPresetSwitch(on: boolean): void {
  localStorage.setItem(ON_KEY, on ? '1' : '0')
  restart()
}

export function getPresetSeconds(): number {
  const saved = Number(localStorage.getItem(SECONDS_KEY))
  return (PRESET_INTERVALS as readonly number[]).includes(saved) ? saved : DEFAULT_SECONDS
}

export function setPresetSeconds(seconds: number): void {
  localStorage.setItem(SECONDS_KEY, String(seconds))
  restart()
}

/** Another preset, never the same one again. */
export function randomPreset(blend = false): void {
  const count = store?.getMilkdropPresets().length ?? 0
  if (!store || count < 2) return
  const step = 1 + Math.floor(Math.random() * (count - 1))
  store.selectMilkdropPreset(((store.getMilkdropPresetIndex() ?? 0) + step) % count, blend)
}

function restart(): void {
  countingFor = ''
  update()
}

function update(): void {
  if (!store) return
  if (store.isWebampCycling()) {
    // Calls this function again through the store.
    store.stopWebampCycling()
    return
  }
  const wanted = isPresetSwitchOn() && store.isMilkdropOpen()
  const now = wanted ? `${store.getMilkdropPresetIndex()}` : 'off'
  if (now === countingFor) return
  countingFor = now
  clearTimeout(timer)
  if (wanted) {
    timer = setTimeout(() => {
      randomPreset(true)
      // Nothing to change to yet: count again.
      if (countingFor === now) restart()
    }, getPresetSeconds() * 1000)
  }
}

export function initPresetSwitch(playerStore: PlayerStore): void {
  store = playerStore
  playerStore.subscribe(update)
  restart()
}
