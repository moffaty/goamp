import type { Track, PlaybackState } from './types'

export const EVENTS = {
  PLAYBACK_CHANGE: 'playback:change',
  TRACK_START: 'track:start',
  TRACK_END: 'track:end',
  TRACKS_LOAD: 'tracks:load',
  APP_CLOSE: 'app:close',
  /** The player's ✕: the window hides, the app goes on. */
  APP_HIDE: 'app:hide',
  PEERS_UPDATED: 'peers:updated',
} as const

export type EventMap = {
  [EVENTS.PLAYBACK_CHANGE]: PlaybackState
  [EVENTS.TRACK_START]: Track
  [EVENTS.TRACK_END]: {
    track: Track
    /** Position in the file. */
    timeElapsed: number
    /** What was really listened to; a song of a long video is its own track. */
    heard?: { track: Track; seconds: number }
  }
  [EVENTS.TRACKS_LOAD]: Track[]
  [EVENTS.APP_CLOSE]: undefined
  [EVENTS.APP_HIDE]: undefined
  [EVENTS.PEERS_UPDATED]: number
}
