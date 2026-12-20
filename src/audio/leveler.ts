// Evens out loudness between tracks: YouTube uploads range from whisper-quiet
// to clipping. A compressor at the end of Webamp's audio graph pulls loud
// passages down and a fixed make-up gain lifts the result back, so quiet and
// loud tracks land closer together. The visualizer taps the graph before the
// volume node, so it is not affected.

const STORAGE_KEY = 'goamp:leveler'
/** +6 dB: brings compressed audio back to about its original peak level. */
const MAKEUP_GAIN = 2

export function isLevelerEnabled(storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  try {
    return storage.getItem(STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

interface MediaGraph {
  _context: BaseAudioContext
  /** Webamp's volume node, the last one before the speakers. */
  _gainNode: AudioNode
}

let route: ((on: boolean) => void) | null = null

/** Puts the leveler after Webamp's volume node and switches it on if enabled. */
export function initLeveler(webamp: unknown, storage: Pick<Storage, 'getItem'> = localStorage): void {
  const media = (webamp as { media?: Partial<MediaGraph> } | null)?.media
  const ctx = media?._context
  const out = media?._gainNode
  if (!ctx || !out || typeof ctx.createDynamicsCompressor !== 'function') return

  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -24
  comp.knee.value = 12
  comp.ratio.value = 4
  comp.attack.value = 0.01
  comp.release.value = 0.3
  const makeup = ctx.createGain()
  makeup.gain.value = MAKEUP_GAIN
  comp.connect(makeup)
  makeup.connect(ctx.destination)

  route = (on) => {
    out.disconnect()
    out.connect(on ? comp : ctx.destination)
  }
  route(isLevelerEnabled(storage))
}

export function setLevelerEnabled(on: boolean, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, on ? '1' : '0')
  } catch {
    /* storage blocked: applies until restart */
  }
  route?.(on)
}
