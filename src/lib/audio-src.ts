import { convertFileSrc } from '@tauri-apps/api/core'

/** Whether the page runs inside the Android app's WebView. */
export function isAndroid(userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return /\bAndroid\b/i.test(userAgent)
}

/**
 * The URL the player loads a local audio file from. Tauri's asset protocol
 * fails on Android for Range requests that do not start at byte 0, so a track
 * stops mid-way there; on Android the file goes through GOAMP's own
 * `goampaudio` scheme instead, which serves app-private files with Range.
 */
export function localAudioSrc(path: string, userAgent?: string): string {
  return isAndroid(userAgent) ? convertFileSrc(path, 'goampaudio') : convertFileSrc(path)
}
