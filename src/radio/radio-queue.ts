/**
 * Radio stations in the player's queue. An entry plays from an address that
 * is gone after a restart, so the station itself is saved in its place.
 */
import type { RadioStation } from '../lib/tauri-ipc'

export interface QueuedStation {
  station: RadioStation
  /** The stream's format, which has to be known before connecting again. */
  type: string
}

const stations = new Map<string, QueuedStation>()

export function rememberStation(url: string, queued: QueuedStation): void {
  stations.set(url, queued)
}

/** What to save for an entry with this address; null when it is not a station. */
export function savedStation(url: string): string | null {
  const queued = stations.get(url)
  return queued ? JSON.stringify(queued) : null
}

let revive: ((queued: QueuedStation) => string | null) | null = null

/** The radio window knows how to put a station on air. */
export function setStationReviver(fn: (queued: QueuedStation) => string | null): void {
  revive = fn
}

/** A new address for a saved station. It connects when it is played. */
export function stationUrl(saved: string): string | null {
  try {
    const queued = JSON.parse(saved) as QueuedStation
    const url = queued?.station?.stationuuid ? (revive?.(queued) ?? null) : null
    if (url) rememberStation(url, queued)
    return url
  } catch {
    return null
  }
}
