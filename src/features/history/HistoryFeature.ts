import type { IFeature } from '../../core/IFeature'
import type { ModuleContext } from '../../core/ModuleContext'
import type { ITransport } from '../../services/transport'
import type { Track } from '../../core/types'
import { HistoryService } from '../../services/HistoryService'
import { EVENTS, type EventMap } from '../../core/events'
import { logError } from '../../lib/errors'
import { isLiveStream } from '../../player/live'

export class HistoryFeature implements IFeature {
  readonly id = 'history'

  private svc: HistoryService
  private cleanups: Array<() => void> = []

  private trackStartedAt = 0

  constructor(transport: ITransport) {
    this.svc = new HistoryService(transport)
  }

  async init(ctx: ModuleContext): Promise<void> {
    this.cleanups.push(
      ctx.events.on<Track>(EVENTS.TRACK_START, () => {
        this.trackStartedAt = Math.floor(Date.now() / 1000)
      }),
    )

    this.cleanups.push(
      ctx.events.on<EventMap[typeof EVENTS.TRACK_END]>(EVENTS.TRACK_END, async (end) => {
        const track = end.heard?.track ?? end.track
        const startedAt = this.trackStartedAt
        // Radio is not a track: it would lead the statistics and the picks.
        if (!track.sourceId || isLiveStream(track.sourceId, track.duration)) return
        try {
          const canonicalId = await this.svc.resolveTrackId(
            track.source,
            track.sourceId,
            track.artist,
            track.title,
            track.duration ?? 0,
          )
          // Whole seconds: the backend refuses fractions, and files have them.
          const duration = Math.round(track.duration ?? 0)
          const listened = Math.floor(end.heard?.seconds ?? end.timeElapsed)
          const completed = duration > 0 && listened >= duration * 0.8
          const skippedEarly = duration > 0 && !completed && listened < 10
          await this.svc.recordListen(
            canonicalId,
            track.source,
            startedAt,
            duration,
            listened,
            completed,
            skippedEarly,
          )
        } catch (e) { logError(e, 'record_listen') }
      }),
    )
  }

  destroy(): void {
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
  }

  get service(): HistoryService {
    return this.svc
  }
}
