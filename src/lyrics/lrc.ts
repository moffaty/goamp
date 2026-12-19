/**
 * LRC parsing: `[mm:ss.xx]text` lines, several time tags per line allowed,
 * plus an optional `[offset:+/-ms]` header that shifts every line.
 */

export interface LrcLine {
  /** Seconds from the start of the track. */
  time: number
  text: string
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const OFFSET_TAG = /^\[offset:\s*([+-]?\d+)\s*\]$/i

function fraction(raw: string | undefined): number {
  if (!raw) return 0
  // ".5" is half a second, ".05" five hundredths, ".005" five thousandths.
  return Number(raw) / 10 ** raw.length
}

/** Lines in time order. Lines without a time tag are ignored. */
export function parseLrc(text: string): LrcLine[] {
  let offset = 0
  const lines: LrcLine[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const off = OFFSET_TAG.exec(line)
    if (off) {
      // A positive offset makes the lyrics appear sooner.
      offset = Number(off[1]) / 1000
      continue
    }
    const times: number[] = []
    TIME_TAG.lastIndex = 0
    let m: RegExpExecArray | null
    let last = 0
    while ((m = TIME_TAG.exec(line)) !== null) {
      if (m.index !== last) break
      times.push(Number(m[1]) * 60 + Number(m[2]) + fraction(m[3]))
      last = TIME_TAG.lastIndex
    }
    if (times.length === 0) continue
    const rest = line.slice(last).trim()
    for (const t of times) lines.push({ time: t, text: rest })
  }
  for (const l of lines) l.time = Math.max(0, l.time - offset)
  return lines.sort((a, b) => a.time - b.time)
}

/** Index of the line being sung at `seconds`, or -1 before the first one. */
export function lineAt(lines: LrcLine[], seconds: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= seconds) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}
