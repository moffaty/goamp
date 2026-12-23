import { chapterOfEntry } from '../youtube/chapters'
import type { Track } from '../core/types'

/** A bigger step forward between two updates is a seek, not listening. */
const MAX_STEP = 5

/**
 * Measures how long a playlist entry was really listened to. The player's
 * position does not say that: it counts from the start of the file, also
 * after a seek, and for a song inside a long video.
 */
export class HeardMeter {
  private seconds = 0
  private last: number | null = null
  private entry: number | string | null = null

  constructor(private readonly getState: () => any) {}

  /** The current entry starts playing. */
  begin(): void {
    this.seconds = 0
    this.last = null
    this.entry = this.getState()?.playlist?.currentTrack ?? null
  }

  /** Call on every change of the player's state. */
  update(): void {
    const state = this.getState()
    // Another entry is on already: its position is not this one's.
    if ((state?.playlist?.currentTrack ?? null) !== this.entry) return
    const pos = Number(state?.media?.timeElapsed ?? 0)
    if (state?.media?.status === 'PLAYING' && this.last !== null) {
      const step = pos - this.last
      if (step > 0 && step <= MAX_STEP) this.seconds += step
    }
    this.last = pos
  }

  /**
   * What was heard since `begin`. A chapter counts as a track of its own: its
   * tags, its length, and an id that differs from the other songs in the file.
   */
  finish(track: Track): { track: Track; seconds: number } {
    const { seconds, entry } = this
    const chapter = entry === null ? undefined : chapterOfEntry(Number(entry))
    if (!chapter) return { track, seconds }
    const tags = this.getState()?.tracks?.[entry!] ?? {}
    return {
      seconds,
      track: {
        ...track,
        artist: tags.artist || track.artist,
        title: tags.title || chapter.title,
        duration: chapter.end - chapter.start,
        sourceId: `${track.sourceId}#t=${Math.floor(chapter.start)}`,
      },
    }
  }
}
