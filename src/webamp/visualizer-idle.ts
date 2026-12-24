import type { PlayerStore } from '../player/PlayerStore'

/**
 * Keeps the visualizer alive while no music plays.
 *
 * Webamp draws it only during playback, so without music the window is black
 * and a picked preset shows nothing. Here it goes on with a soft made-up beat.
 */

interface Visualizer {
  render: (opts?: { audioLevels: AudioLevels }) => void
}

interface AudioLevels {
  timeByteArray: Uint8Array
  timeByteArrayL: Uint8Array
  timeByteArrayR: Uint8Array
}

const SAMPLES = 1024
/** Enough for a smooth picture without music, at half the work of a full rate. */
const FRAME_MS = 33

let current: { visualizer: Visualizer; canvas: HTMLCanvasElement } | null = null
let store: PlayerStore | null = null
let running = false
let lastFrame = 0

/** A quiet bass wave that swells twice a second; 128 is silence. */
export function idleLevels(ms: number): AudioLevels {
  const beat = Math.pow(Math.max(0, Math.sin((ms / 1000) * Math.PI * 2)), 4)
  const wave = new Uint8Array(SAMPLES)
  for (let i = 0; i < SAMPLES; i++) {
    const at = i / SAMPLES
    const sound = Math.sin(at * Math.PI * 6 + ms / 300) * (14 + 34 * beat) + Math.sin(at * Math.PI * 46 + ms / 170) * 9
    wave[i] = 128 + Math.round(sound)
  }
  return { timeByteArray: wave, timeByteArrayL: wave, timeByteArrayR: wave }
}

/** Music draws the picture itself; a closed or hidden window needs none. */
function needed(): boolean {
  return !!store && !!current?.canvas.isConnected && store.isMilkdropOpen() && store.getStatus() !== 'PLAYING'
}

function frame(now: number): void {
  if (!needed()) {
    running = false
    return
  }
  if (now - lastFrame >= FRAME_MS - 2) {
    lastFrame = now
    current!.visualizer.render({ audioLevels: idleLevels(now) })
  }
  requestAnimationFrame(frame)
}

function wake(): void {
  if (running || !needed()) return
  running = true
  requestAnimationFrame(frame)
}

export function initVisualizerIdle(playerStore: PlayerStore): void {
  store = playerStore
  playerStore.subscribe(wake)
}

/** Butterchurn that tells this module which picture is on screen. */
export function watchVisualizer<T extends { createVisualizer: (...args: any[]) => any }>(butterchurn: T): T {
  return Object.assign(Object.create(butterchurn), {
    createVisualizer: (context: unknown, canvas: HTMLCanvasElement, opts: unknown) => {
      const visualizer = butterchurn.createVisualizer(context, canvas, opts)
      current = { visualizer, canvas }
      // The preset is loaded right after this call.
      setTimeout(wake, 0)
      return visualizer
    },
  })
}
