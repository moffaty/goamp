import { convertFileSrc } from '@tauri-apps/api/core'
import type Webamp from 'webamp'
import type { IFeature } from '../../core/IFeature'
import type { ModuleContext } from '../../core/ModuleContext'
import type { IKVStorage } from '../../core/KVStorage'
import type { ITransport } from '../../services/transport'
import type { Track } from '../../core/types'
import { EVENTS, type EventMap } from '../../core/events'
import { RecommendationService } from '../../services/RecommendationService'
import { YouTubeSource } from '../../sources/youtube/YouTubeSource'
import { getSleepTimer } from '../../audio/sleep-timer'
import { chapterOfEntry } from '../../youtube/chapters'
import { trackNames } from '../../player/track-names'
import { isLiveStream } from '../../player/live'
import { errorReason } from '../../lib/errors'
import { t } from '../../i18n'
import { addLiked, playingTrack, removeLiked } from '../../playlists/liked'
import type { TrackInput } from '../../lib/tauri-ipc'
import { errorText } from '../../webamp/retro-ui'
import { logEvent } from '../../lib/event-log'
import { hideAutoplayStatus, showAutoplayStatus, showStatus } from './autoplay-status'
import {
  blockTrack, isBlocked, isRated, likeTrack, markNormal, recordTrackSignal,
} from './autoplay-feedback'
import { dismissOnboarding, showOnboardingOnce } from './autoplay-onboarding'
import { hideRateNudge, showRateNudge, type RateKey } from './autoplay-nudge'

/**
 * Similar music after the queue. The user's album or playlist plays to its
 * end untouched; when its last entry starts, similar tracks are looked up and
 * appended after it, and from then on the queue is kept filled.
 *
 * The queue is read from Webamp's store, and the entries added here are known
 * by their ids, so they are never confused with the user's own YouTube tracks.
 *
 * "Similar" means similar to the album: the YouTube Mix of several of its
 * tracks. The listener's general taste (GOAMP's hybrid recommender) steps in
 * only when YouTube has nothing. At most MAX_PER_ARTIST tracks of one artist
 * go into a batch.
 *
 * No audio is downloaded at append time: the URLs point at the
 * `goampaudio://` scheme and stream when played (src-tauri/src/audio_protocol.rs).
 */

// Module-level singleton so the Webamp menu can toggle the feature without
// holding a reference to the GoampCore-managed instance.
let _instance: AutoplayFeature | null = null

export function isAutoplayEnabled(): boolean {
  return _instance?.enabled ?? false
}

export function toggleAutoplay(): void {
  _instance?.toggle()
}

export function setAutoplayEnabled(on: boolean): void {
  if (_instance && _instance.enabled !== on) _instance.setEnabled(on)
}

/** Rates the playing track the way the L and D keys do. */
export function ratePlaying(k: 'l' | 'd'): boolean {
  return _instance?.rate(k) ?? false
}

/** The same for one mood only: Liked songs and the other moods stay as they are. */
export function rateInMood(k: 'l' | 'd', mood: string): boolean {
  return _instance?.rateInMood(k, mood) ?? false
}

interface RecSeed {
  /** Present for YouTube Mix entries — lets us skip the lookup search. */
  videoId?: string
  artist: string
  title: string
  duration?: number
}

/** One of the user's tracks, to look for similar music from. */
interface SeedInfo {
  artist: string
  title: string
  videoId?: string
}

type ResolvedSeed = RecSeed & { videoId: string }

/** Compact track shape persisted to storage so the queue survives restarts. */
interface SavedTrack {
  videoId: string
  artist: string
  title: string
  duration?: number
}

/** The parts of Webamp's state the queue is read from. */
interface PlayerState {
  playlist: { trackOrder: number[]; currentTrack: number | null }
  tracks: Record<number, QueueEntry | undefined>
  media: { status: string; repeat?: boolean; shuffle?: boolean; timeElapsed?: number }
}

interface QueueEntry {
  url?: string
  artist?: string | null
  title?: string | null
  defaultName?: string | null
  duration?: number | null
}

interface Player {
  appendTracks(tracks: unknown[]): void
  store?: {
    getState(): PlayerState
    dispatch(action: { type: string; [k: string]: unknown }): void
    subscribe(cb: () => void): () => void
  }
}

const QUEUE_STORAGE_KEY = 'autoplay:queue'

export class AutoplayFeature implements IFeature {
  readonly id = 'autoplay'

  private readonly player: Player
  private readonly recs: RecommendationService
  private readonly youtube: YouTubeSource
  private storage: IKVStorage | null = null
  private cleanups: Array<() => void> = []

  /** Public so the module-level isAutoplayEnabled() can read it. */
  enabled = false
  private filling = false
  /** Probe the streaming protocol once, BEFORE the first batch is appended. */
  private selfTestDone = false
  /** Tripped when playback is clearly broken — stops autoplay refilling so the
   *  queue is not flooded with un-playable tracks. */
  private circuitBroken = false
  /** The playback test failed: nothing is looked up before this time. */
  private pausedUntil = 0
  private readonly RETEST_AFTER = 60_000
  /** Recent TRACK_START timestamps, for the rapid-skip circuit breaker. */
  private recentStarts: number[] = []
  /** The track currently playing — from the TRACK_START event (reliable
   *  metadata); this is what the rating keys apply to. */
  private currentTrack: Track | null = null
  /** Playlist entries added here, by Webamp's entry id. */
  private readonly ours = new Map<number, SavedTrack>()
  /** The entry playing now was added here (kept until its TRACK_END). */
  private playingOurs = false
  /** The queue ran out while the lookup was still going: play once it lands. */
  private waiting = false
  /** Which of the user's tracks the pool was built from. */
  private poolFor = ''
  /** The user's tracks the similar ones in the queue were picked for. */
  private pickedFor = new Set<number>()
  /** Next of the user's tracks to look for similar music from. */
  private seedCursor = 0
  /** Last seen queue state, to react only when it changes. */
  private last: Partial<PlayerState['playlist'] & PlayerState['media']> = {}
  /** Position of the current entry while it played. */
  private lastPos = 0
  /** "artist|title" keys already queued — avoids recommending the same track twice. */
  private readonly seen = new Set<string>()
  /** Un-resolved recommendation metadata, fetched in bulk, drained per batch. */
  private pool: RecSeed[] = []
  /** Similar tracks playing: refill once fewer than this many are left. */
  private readonly LOW_WATERMARK = 3
  /** How many similar tracks are added at a time. */
  private readonly QUEUE_SIZE = 20
  /** How many of the user's tracks similar music is looked up from. */
  private readonly SEEDS = 3
  /** Refetch recommendation metadata when the pool drops below this. */
  private readonly POOL_MIN = 20
  /** Max tracks of one artist per batch — keeps the queue varied. */
  private readonly MAX_PER_ARTIST = 2
  /** Prompt the user to rate the current track every N autoplay tracks. */
  private readonly NUDGE_EVERY = 5
  /** Autoplay tracks played since the last nudge. */
  private nudgeCounter = 0

  constructor(
    webamp: Webamp,
    transport: ITransport,
  ) {
    this.player = webamp as unknown as Player
    this.recs = new RecommendationService(transport)
    this.youtube = new YouTubeSource(transport)
  }

  async init(ctx: ModuleContext): Promise<void> {
    _instance = this
    this.storage = ctx.storage
    this.enabled = ctx.storage.get<string>('autoplay') === '1'

    // Restore the similar tracks left over from the previous session.
    if (this.enabled) this.restoreSavedQueue()

    // If autoplay is already on (carried from a previous session), still show
    // the onboarding once so old users get the rating-hotkey explainer.
    if (this.enabled) showOnboardingOnce()

    this.cleanups.push(
      ctx.events.on<Track>(EVENTS.TRACK_START, (track) => {
        if (track) {
          // The TRACK_START payload is the reliable source of the current
          // track's metadata — the Webamp store is not.
          this.currentTrack = track
          this.seen.add(seedKey(track.artist, track.title))
          const wasOurs = this.playingOurs
          this.playingOurs = this.isOurs(this.state()?.playlist.currentTrack ?? null)
          this.waiting = false
          this.persistQueue()

          if (this.playingOurs) {
            if (!wasOurs) showAutoplayStatus(t('the queue is over, similar music from here'))

            // Rapid-skip circuit breaker: if added tracks fly by, playback is
            // failing and refilling only makes it worse. The user's own tracks
            // do not count: skipping through an album is normal.
            const now = Date.now()
            this.recentStarts = this.recentStarts.filter((at) => now - at < 10_000)
            this.recentStarts.push(now)
            if (this.recentStarts.length > 8 && !this.circuitBroken) {
              this.circuitBroken = true
              showAutoplayStatus(t('stopped, tracks keep skipping'), true)
              return
            }

            // Periodic rating nudge: every NUDGE_EVERY similar tracks, if
            // the current one isn't rated yet, ask the user to rate it.
            this.nudgeCounter += 1
            if (this.nudgeCounter >= this.NUDGE_EVERY && !isRated(track.artist, track.title)) {
              this.nudgeCounter = 0
              showRateNudge((k) => this.rate(k))
            } else if (isRated(track.artist, track.title)) {
              // Track is already rated — don't keep the previous nudge up.
              hideRateNudge()
            }
          } else {
            this.nudgeCounter = 0
            hideRateNudge()
          }
        }

        void this.maybeRefill()
      }),
    )

    // The queue also changes without a new track: entries added or removed,
    // a long video split into songs, repeat or shuffle switched.
    const unsubscribe = this.player.store?.subscribe(() => this.onPlayerChange())
    if (unsubscribe) this.cleanups.push(unsubscribe)

    // Auto-feedback: when an autoplay track ENDS, infer the user's opinion
    // from how they listened. Skipped very early → dislike (track did not
    // catch them). Listened through → like. Manual L/D/N always wins —
    // never overwrite an explicit rating.
    this.cleanups.push(
      ctx.events.on<EventMap[typeof EVENTS.TRACK_END]>(
        EVENTS.TRACK_END,
        ({ track, timeElapsed, heard }) => {
          if (!track || (!track.artist && !track.title)) return
          // Only what was added here is judged by how it was listened to:
          // skipping through your own album is not a dislike.
          if (!this.playingOurs) return
          // By now the position may be the next track's; `heard` is not.
          const listened = heard?.seconds ?? timeElapsed
          if (isRated(track.artist, track.title)) return
          const duration = track.duration ?? 0
          if (listened < 10 && duration > 15) {
            blockTrack(track.artist, track.title)
            void recordTrackSignal(track, -1)
          } else if (duration > 0 && listened >= duration * 0.8) {
            likeTrack(track.artist, track.title)
            void recordTrackSignal(track, +1)
          }
        },
      ),
    )

    // Hotkeys L / D / N — like / dislike / normal on the currently playing
    // track. Per-track granularity: the user marks one specific track.
    // Blocked tracks never come back; "normal" counts as rated so the nudge
    // does not re-ask. Any of these dismisses the onboarding card too.
    const onKey = (e: KeyboardEvent) => {
      // The key goes no further than here, so only one instance may take it.
      if (_instance !== this) return
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      const tgt = e.target as HTMLElement | null
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return
      // By place on the keyboard: a Russian layout sends other letters.
      const k = (e.code ? e.code.replace('Key', '') : e.key).toLowerCase()
      if (k !== 'l' && k !== 'd' && k !== 'n') return
      if (!this.rate(k)) return
      e.preventDefault()
      // Webamp opens files on L.
      e.stopImmediatePropagation()
    }
    document.addEventListener('keydown', onKey, true)
    this.cleanups.push(() => document.removeEventListener('keydown', onKey, true))
  }

  /**
   * Rate the playing track: like, dislike (block) or normal. Shared by the
   * L / D / N keys and the buttons of the rating prompt. Returns false when
   * nothing is playing.
   */
  rate(k: RateKey): boolean {
    const now = playingTrack(this.state())
    const cur = this.playing(now)
    if (!cur) return false
    dismissOnboarding()
    hideRateNudge()
    document.dispatchEvent(new Event('goamp:rated'))
    const name = [cur.artist, cur.title].filter(Boolean).join(' · ')
    if (k === 'l') {
      likeTrack(cur.artist, cur.title)
      void recordTrackSignal(cur, +1)
      if (!now) showStatus(t('You like {name}', { name }))
      else {
        addLiked(now).then(
          () => showStatus(t('Added to Liked songs: {name}', { name })),
          (error) => {
            logEvent('error', 'liked.add', { error })
            showStatus(t('Could not add to Liked songs. {v}', { v: errorText(error) }))
          },
        )
      }
    } else if (k === 'd') {
      blockTrack(cur.artist, cur.title)
      void recordTrackSignal(cur, -1)
      this.unlike(now)
      showStatus(t('Will not be suggested again: {name}', { name }))
    } else {
      // "Normal" is a local-only state — no backend signal sent.
      markNormal(cur.artist, cur.title)
      this.unlike(now)
      showStatus(t('No opinion on {name}', { name }))
    }
    return true
  }

  rateInMood(k: 'l' | 'd', mood: string): boolean {
    const cur = this.playing(playingTrack(this.state()))
    if (!cur) return false
    void recordTrackSignal(cur, k === 'l' ? 1 : -1, `mood:${mood}`)
    showStatus(k === 'l' ? t('More like this in this mood') : t('Less of this in this mood'))
    return true
  }

  /** What a rating applies to. After a restart nothing has started yet, but the track is there. */
  private playing(now: TrackInput | null) {
    const cur = this.currentTrack
    if (cur && (cur.artist || cur.title)) return cur
    if (!now || (!now.artist && !now.title)) return null
    return { artist: now.artist, title: now.title, source: now.source, sourceId: now.source_id, duration: now.duration }
  }

  private unlike(now: TrackInput | null): void {
    if (now) removeLiked(now).catch((error) => logEvent('error', 'liked.remove', { error }))
  }

  destroy(): void {
    if (_instance === this) _instance = null
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
  }

  toggle(): void {
    this.setEnabled(!this.enabled)
  }

  setEnabled(on: boolean): void {
    this.enabled = on
    this.storage?.set('autoplay', on ? '1' : '0')
    if (on) {
      // Re-enabling gives the pipeline a fresh chance.
      this.circuitBroken = false
      this.pausedUntil = 0
      this.recentStarts = []
      // First enable → show the rating-hotkey onboarding.
      showOnboardingOnce()
    }
    if (!on) {
      // Off means the music stops after the user's own tracks.
      this.waiting = false
      this.dropUpcoming()
      this.persistQueue()
      showAutoplayStatus(t('off, music stops when the queue ends'))
      return
    }
    showAutoplayStatus(
      this.endless()
        ? t('on, but the queue never ends while repeat or shuffle is on')
        : t('on, similar music plays when the queue ends'),
    )
    void this.maybeRefill()
  }

  // ── The queue ──────────────────────────────────────────────────────────

  private state(): PlayerState | undefined {
    return this.player.store?.getState()
  }

  /** Added here. The songs of a long video added here count as well. */
  private isOurs(id: number | null): boolean {
    if (id === null) return false
    if (this.ours.has(id)) return true
    if (!chapterOfEntry(id)) return false
    const tracks = this.state()?.tracks
    const url = tracks?.[id]?.url
    return [...this.ours.keys()].some((o) => tracks?.[o]?.url === url)
  }

  /** Entry ids after the current one; null when nothing is loaded. */
  private upcoming(): number[] | null {
    const p = this.state()?.playlist
    if (!p || p.currentTrack === null) return null
    const at = p.trackOrder.indexOf(p.currentTrack)
    return at < 0 ? null : p.trackOrder.slice(at + 1)
  }

  /** With repeat or shuffle on, Webamp never reaches the end. */
  private endless(): boolean {
    const m = this.state()?.media
    return Boolean(m?.repeat || m?.shuffle)
  }

  /** Whether similar tracks should be added now. */
  private needsMore(): boolean {
    if (!this.enabled || this.circuitBroken || Date.now() < this.pausedUntil || this.endless()) return false
    const state = this.state()
    const ahead = this.upcoming()
    if (!state || !ahead) return false
    if (state.media.status === 'STOPPED' && !this.waiting) return false
    const current = state.playlist.currentTrack
    if (isStream(state.tracks[current!])) return false
    // The user's own tracks play to the last one before anything is added.
    return ahead.length < (this.isOurs(current) ? this.LOW_WATERMARK : 1)
  }

  /** The user's latest album or playlist: the last run of entries not added here. */
  private userRun(): number[] {
    const order = this.state()?.playlist.trackOrder ?? []
    let end = order.length
    while (end > 0 && this.isOurs(order[end - 1]!)) end--
    let start = end
    while (start > 0 && !this.isOurs(order[start - 1]!)) start--
    return order.slice(start, end)
  }

  /** Remove the similar tracks that have not played yet. */
  private dropUpcoming(): void {
    const ids = (this.upcoming() ?? []).filter((id) => this.isOurs(id))
    if (ids.length > 0) this.player.store?.dispatch({ type: 'REMOVE_TRACKS', ids })
  }

  private onPlayerChange(): void {
    const state = this.state()
    if (!state) return
    const { status, repeat, shuffle, timeElapsed } = state.media
    const { currentTrack, trackOrder } = state.playlist
    const last = this.last
    if (
      last.currentTrack === currentTrack && last.trackOrder === trackOrder &&
      last.status === status && last.repeat === repeat && last.shuffle === shuffle
    ) {
      if (status === 'PLAYING') this.lastPos = Number(timeElapsed ?? 0)
      return
    }
    const wasPlaying = last.currentTrack === currentTrack && last.status === 'PLAYING'
    this.last = { currentTrack, trackOrder, status, repeat, shuffle }
    if (status === 'PLAYING') this.waiting = false
    // Played to the end with nothing after it, unlike a press on Stop. The
    // sleep timer asked for silence after this track.
    if (
      status === 'STOPPED' && wasPlaying && this.filling &&
      this.upcoming()?.length === 0 && this.atEnd(currentTrack!) &&
      getSleepTimer().mode !== 'track'
    ) {
      this.waiting = true
    }
    // Webamp loads an album entry by entry: look once it is complete.
    queueMicrotask(() => {
      if (!this.enabled) return
      // The user added tracks behind the similar ones: theirs come first.
      const ahead = this.upcoming() ?? []
      const firstOurs = ahead.findIndex((id) => this.isOurs(id))
      const behind = firstOurs >= 0 && ahead.slice(firstOurs).some((id) => !this.isOurs(id))
      // Or they picked something else to play: what follows should be like it.
      // (Songs split from a long video are not a new pick.)
      const newPick =
        firstOurs >= 0 && this.pickedFor.size > 0 &&
        this.userRun().some((id) => !this.pickedFor.has(id) && !chapterOfEntry(id))
      if (behind || newPick) this.dropUpcoming()
      void this.maybeRefill()
    })
  }

  private atEnd(id: number): boolean {
    const end = Number(this.state()?.tracks[id]?.duration ?? 0)
    return end > 0 && this.lastPos >= end - 3
  }

  private async maybeRefill(): Promise<void> {
    if (this.filling) return
    this.filling = true
    try {
      // Webamp loads an album entry by entry: look once it is complete.
      await Promise.resolve()
      if (!this.needsMore()) return

      const current = this.state()!.playlist.currentTrack!
      // Topping up while similar tracks still play is nobody's concern.
      const quiet = this.isOurs(current) && this.upcoming()!.length > 0
      const say = (text: string, sticky = false) => { if (!quiet) showAutoplayStatus(text, sticky) }
      say(t('looking for similar music…'), true)
      await this.ensurePool(current)

      const batch = this.takeBatch(this.QUEUE_SIZE)
      if (batch.length === 0) {
        say(t('nothing similar found, check the internet connection'))
        return
      }

      const ready = await this.resolveVideoIds(batch)
      if (ready.length === 0) {
        say(t('nothing similar found, check the internet connection'))
        return
      }

      // GATE: probe the streaming protocol ONCE before ever appending tracks.
      // If it is broken, do NOT flood the queue with un-playable tracks (that
      // is what caused the endless skipping).
      if (!this.selfTestDone && this.needsMore()) {
        this.selfTestDone = true
        const ok = await this.selfTestPlayback(ready[0].videoId)
        if (!ok) {
          // selfTestPlayback showed the reason. It may be a moment without
          // the network: a later track tries again.
          this.selfTestDone = false
          this.pausedUntil = Date.now() + this.RETEST_AFTER
          return
        }
      }

      // The lookup takes a while: the user may have picked something else,
      // added tracks or switched this off meanwhile.
      if (!this.needsMore() || this.poolFor !== this.userRun().join()) {
        for (const s of batch) this.seen.delete(seedKey(s.artist, s.title))
        if (!quiet) hideAutoplayStatus()
        return
      }

      this.pickedFor = new Set(this.userRun())
      const added = this.appendAll(ready)
      if (this.waiting && added.length > 0) {
        this.waiting = false
        this.player.store?.dispatch({ type: 'PLAY_TRACK', id: added[0] })
      } else if (!this.isOurs(current)) {
        showAutoplayStatus(t('similar music plays after this track'))
      } else if (!quiet) {
        hideAutoplayStatus()
      }
    } catch (e) {
      logEvent('error', 'autoplay.refill', { error: e })
      showAutoplayStatus(t('could not find similar music: {v}', { v: errorReason(e) }))
    } finally {
      this.filling = false
      // The queue changed during the lookup and nobody looked at it since.
      if (this.retry()) void this.maybeRefill()
      else this.waiting = false
    }
  }

  /** The user's queue is another one than the lookup was for, and it needs tracks. */
  private retry(): boolean {
    return this.needsMore() && this.poolFor !== '' && this.poolFor !== this.userRun().join()
  }

  /**
   * Top up the metadata pool — cheap, no downloads. Similar music comes from
   * the YouTube Mix of a few of the user's tracks, taken in turns so that no
   * single one sets the mood.
   */
  private async ensurePool(current: number): Promise<void> {
    const run = this.userRun()
    if (this.poolFor !== run.join()) {
      this.poolFor = run.join()
      this.pool = []
      this.seedCursor = 0
    }
    if (this.pool.length >= this.POOL_MIN) return

    const own = run.map((id) => this.entryInfo(id)).filter((e) => e.artist || e.title)
    // What the user picked themselves is not a recommendation.
    for (const e of own) this.seen.add(seedKey(e.artist, e.title))

    const step = Math.max(1, Math.floor(own.length / this.SEEDS))
    const seeds: SeedInfo[] = []
    for (let i = 0; i < Math.min(this.SEEDS, own.length); i++) {
      seeds.push(own[(this.seedCursor + i * step) % own.length]!)
    }
    this.seedCursor += 1
    // Further on, the track playing now leads too, or the mixes run dry.
    if (this.isOurs(current)) seeds.unshift(this.entryInfo(current))

    const mixes = await Promise.all(seeds.map((s) => this.youtubeMix(s).catch(() => [])))
    const longest = Math.max(0, ...mixes.map((m) => m.length))
    const fresh: RecSeed[] = []
    for (let i = 0; i < longest; i++) {
      for (const mix of mixes) {
        const s = mix[i]
        if (s && !this.seen.has(seedKey(s.artist, s.title)) && !isOwnTrack(s, own)) fresh.push(s)
      }
    }
    this.pool.push(...fresh)
    if (this.pool.length > 0) return

    const hybrid = await this.recs.getRecommendations(30).catch(() => [])
    for (const r of hybrid) {
      if (r.artist && r.title && !this.seen.has(seedKey(r.artist, r.title))) {
        this.pool.push({ artist: r.artist, title: r.title })
      }
    }
  }

  private entryInfo(id: number): SeedInfo {
    const e = this.state()?.tracks[id]
    return {
      artist: String(e?.artist ?? '').trim(),
      title: String(e?.title || (e?.defaultName ?? '')).replace(/\.(mp3|flac|ogg|opus|m4a|aac|wav)$/i, '').trim(),
      // A song inside a long video: the video's mix is about the whole video.
      videoId: chapterOfEntry(id) ? undefined : videoIdOf(e?.url),
    }
  }

  /**
   * Take up to `n` fresh seeds from the pool, at most MAX_PER_ARTIST of any one
   * artist (variety). Picked seeds are removed from the pool and marked seen.
   */
  private takeBatch(n: number): RecSeed[] {
    if (n <= 0) return []
    const perArtist = new Map<string, number>()
    const picked: RecSeed[] = []
    const rest: RecSeed[] = []

    for (const s of this.pool) {
      const key = seedKey(s.artist, s.title)
      const aKey = (s.artist ?? '').toLowerCase().trim()
      const artistCount = perArtist.get(aKey) ?? 0
      if (
        picked.length < n &&
        !this.seen.has(key) &&
        (s.artist || s.title) &&
        artistCount < this.MAX_PER_ARTIST &&
        !isBlocked(s.artist, s.title) // user-blocked tracks never come back
      ) {
        picked.push(s)
        perArtist.set(aKey, artistCount + 1)
        this.seen.add(key)
      } else {
        rest.push(s)
      }
    }

    this.pool = rest
    return picked
  }

  /**
   * YouTube's own radio for one track, with varied artists; a same-artist
   * search when there is none.
   */
  private async youtubeMix(seed: SeedInfo): Promise<RecSeed[]> {
    let seedId = seed.videoId
    if (!seedId) {
      const found = await this.youtube.search(`${seed.artist} ${seed.title}`.trim()).catch(() => [])
      seedId = found[0]?.track.sourceId
    }

    if (seedId) {
      const mix = await this.youtube.relatedMix(seedId).catch(() => [])
      if (mix.length > 0) return mix.map(trackToSeed)
    }

    if (!seed.artist) return []
    const byArtist = await this.youtube.search(seed.artist).catch(() => [])
    return byArtist.map((r) => trackToSeed(r.track))
  }

  /**
   * Make sure every seed has a YouTube video id. Mix seeds already do; hybrid
   * seeds (artist/title only) get a quick search. Parallel — these are
   * lightweight lookups, NOT downloads.
   */
  private async resolveVideoIds(seeds: RecSeed[]): Promise<ResolvedSeed[]> {
    const out = await Promise.all(
      seeds.map(async (s): Promise<ResolvedSeed | null> => {
        if (s.videoId) return { ...s, videoId: s.videoId }
        const results = await this.youtube.search(`${s.artist} ${s.title}`).catch(() => [])
        const id = results[0]?.track.sourceId
        return id ? { ...s, videoId: id } : null
      }),
    )
    return out.filter((s): s is ResolvedSeed => s !== null)
  }

  /**
   * Append every seed to the Webamp queue at once — INSTANT, no downloads.
   * The URL uses the goampaudio:// scheme; audio is streamed lazily by the
   * Rust protocol handler when the track is played.
   */
  private appendAll(seeds: SavedTrack[]): number[] {
    const before = new Set(this.state()?.playlist.trackOrder)
    this.player.appendTracks(
      seeds.map((s) => ({
        url: convertFileSrc(s.videoId, 'goampaudio'),
        duration: s.duration,
        metaData: trackNames(s.artist, s.title),
      })),
    )
    const added = (this.state()?.playlist.trackOrder ?? []).filter((id) => !before.has(id))
    added.forEach((id, i) => {
      const s = seeds[i]
      if (s) this.ours.set(id, { videoId: s.videoId, artist: s.artist, title: s.title, duration: s.duration })
    })
    this.persistQueue()
    return added
  }

  /** Restore the similar tracks saved during the previous session. */
  private restoreSavedQueue(): void {
    const saved = this.storage?.get<SavedTrack[]>(QUEUE_STORAGE_KEY)
    if (!Array.isArray(saved) || saved.length === 0) return
    this.appendAll(saved)
    // Mark them seen so the next refill does not re-recommend them.
    for (const s of saved) this.seen.add(seedKey(s.artist, s.title))
  }

  /** Keep the similar tracks still to come for the next start of the app. */
  private persistQueue(): void {
    const ids = this.upcoming() ?? this.state()?.playlist.trackOrder ?? []
    this.storage?.set(QUEUE_STORAGE_KEY, ids.flatMap((id) => this.ours.get(id) ?? []))
  }

  /**
   * Probe the streaming protocol with a tiny range request. Returns true if the
   * pipeline works. Reports a concrete reason on failure — this is the gate
   * that stops a broken pipeline from flooding the queue with dead tracks.
   */
  private async selfTestPlayback(videoId: string): Promise<boolean> {
    const url = convertFileSrc(videoId, 'goampaudio')
    try {
      const resp = await fetch(url, { headers: { Range: 'bytes=0-1' } })
      if (resp.ok || resp.status === 206) {
        return true
      }
      throw new Error(`HTTP ${resp.status} ${(await resp.text().catch(() => '')).slice(0, 140)}`)
    } catch (e) {
      logEvent('error', 'autoplay.self_test', { error: e })
      showAutoplayStatus(t('YouTube playback is not working: {v}', { v: errorReason(e) }))
      return false
    }
  }
}

function seedKey(artist?: string, title?: string): string {
  return `${(artist ?? '').toLowerCase().trim()}|${(title ?? '').toLowerCase().trim()}`
}

function trackToSeed(t: Track): RecSeed {
  return { videoId: t.sourceId, artist: t.artist, title: t.title, duration: t.duration }
}

/** The YouTube video id in a `goampaudio` URL, if that is what it holds. */
function videoIdOf(url?: string): string | undefined {
  if (!url?.includes('goampaudio')) return undefined
  const last = url.split(/[?#]/)[0]!.split('/').pop() ?? ''
  return /^[\w-]{11}$/.test(last) ? last : undefined
}

/** A live stream has no end, so nothing can come after it. */
function isStream(e?: QueueEntry): boolean {
  const url = e?.url ?? ''
  if (isLiveStream(url, e?.duration)) return true
  if (!/^https?:/.test(url) || Number(e?.duration ?? 0) > 0) return false
  try {
    return !/(^|\.)localhost$/.test(new URL(url).hostname)
  } catch {
    return false
  }
}

/** The same song under another title, like "Artist - Song (Official Video)". */
function isOwnTrack(s: RecSeed, own: SeedInfo[]): boolean {
  const text = `${s.artist} ${s.title}`.toLowerCase()
  return own.some((o) =>
    o.artist && o.title.length > 3 && text.includes(o.artist.toLowerCase()) &&
    s.title.toLowerCase().includes(o.title.toLowerCase()))
}
