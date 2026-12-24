import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { convertFileSrc } from '@tauri-apps/api/core'
import { AutoplayFeature, isAutoplayEnabled, toggleAutoplay } from './AutoplayFeature'
import { MockTransport } from '../../services/transport'
import { EventBus } from '../../core/EventBus'
import { LocalKVStorage } from '../../core/KVStorage'
import type { ModuleContext } from '../../core/ModuleContext'
import type { Track } from '../../core/types'
import { EVENTS } from '../../core/events'
import { blockTrack, markNormal, __resetFeedback } from './autoplay-feedback'
import { setSleepTimer } from '../../audio/sleep-timer'
import { dismissOnboarding } from './autoplay-onboarding'

// ── Fakes ────────────────────────────────────────────────────────────────

interface Entry { url?: string; artist?: string; title?: string; duration?: number }

/** Webamp's queue, as far as the feature reads it. */
function makeWebamp() {
  let nextId = 1
  const subs = new Set<() => void>()
  let state = {
    playlist: { trackOrder: [] as number[], currentTrack: null as number | null },
    tracks: {} as Record<number, Entry>,
    media: { status: 'STOPPED', repeat: false, shuffle: false, timeElapsed: 0 },
  }
  const change = (next: Partial<typeof state>) => {
    state = { ...state, ...next }
    subs.forEach((cb) => cb())
  }
  const add = (entries: Entry[]) => {
    for (const e of entries) {
      const id = nextId++
      change({
        tracks: { ...state.tracks, [id]: e },
        playlist: { ...state.playlist, trackOrder: [...state.playlist.trackOrder, id] },
      })
    }
  }
  const playId = (id: number) =>
    change({
      playlist: { ...state.playlist, currentTrack: id },
      media: { ...state.media, status: 'PLAYING', timeElapsed: 0 },
    })
  return {
    appendTracks: vi.fn((tracks: Array<{ url: string; duration?: number; metaData: { artist: string; title: string } }>) =>
      add(tracks.map((x) => ({ url: x.url, duration: x.duration, ...x.metaData })))),
    store: {
      getState: () => state,
      subscribe: (cb: () => void) => { subs.add(cb); return () => subs.delete(cb) },
      dispatch: vi.fn((a: { type: string; ids?: number[]; id?: number }) => {
        if (a.type === 'REMOVE_TRACKS') {
          change({ playlist: { ...state.playlist, trackOrder: state.playlist.trackOrder.filter((x) => !a.ids!.includes(x)) } })
        }
        if (a.type === 'PLAY_TRACK') playId(a.id!)
      }),
    },
    // Test controls
    add,
    playId,
    media: (m: Partial<typeof state.media>) => change({ media: { ...state.media, ...m } }),
    titles: () => state.playlist.trackOrder.map((id) => state.tracks[id]!.title),
  }
}
type FakeWebamp = ReturnType<typeof makeWebamp>

function started(ctx: ModuleContext, webamp: FakeWebamp): void {
  const s = webamp.store.getState()
  const e = s.tracks[s.playlist.currentTrack!]!
  ctx.events.emit<Track>(EVENTS.TRACK_START, {
    id: '', artist: e.artist ?? '', title: e.title ?? '', source: 'youtube', sourceId: e.url ?? '', duration: e.duration,
  })
}

/** The user puts on an album; the entry at `at` starts playing. */
function playAlbum(ctx: ModuleContext, webamp: FakeWebamp, album: Entry[], at = 0): void {
  const first = webamp.store.getState().playlist.trackOrder.length
  webamp.add(album)
  webamp.playId(webamp.store.getState().playlist.trackOrder[first + at]!)
  started(ctx, webamp)
}

/** The next entry of the queue starts playing. */
function playNext(ctx: ModuleContext, webamp: FakeWebamp): void {
  const { trackOrder, currentTrack } = webamp.store.getState().playlist
  webamp.playId(trackOrder[trackOrder.indexOf(currentTrack!) + 1]!)
  started(ctx, webamp)
}

const album = (n: number, url = 'http://asset.localhost/a'): Entry[] =>
  Array.from({ length: n }, (_, i) => ({ url: `${url}${i}`, artist: 'Eno', title: `Airport part ${i + 1}`, duration: 300 }))

/** A YouTube that finds something and has a mix of `mix`. */
function online(mix = distinctMix(25)): MockTransport {
  const transport = new MockTransport()
  transport.setResponse('get_hybrid_recommendations', [])
  transport.setResponse('search_youtube', [ytResult('seed', 's')])
  transport.setResponse('youtube_get_playlist', mix)
  return transport
}

function makeCtx(storageNs = 'test-autoplay'): ModuleContext {
  return {
    player: {
      play: vi.fn(), pause: vi.fn(), stop: vi.fn(),
      next: vi.fn(), prev: vi.fn(), seek: vi.fn(),
      loadTracks: vi.fn(),
      getState: vi.fn(() => ({ status: 'STOPPED' as const, track: null, timeElapsed: 0, duration: 0 })),
    },
    events: new EventBus(),
    ui: { registerPanel: vi.fn(), registerShortcut: vi.fn(), registerMenuItem: vi.fn(), togglePanel: vi.fn() },
    storage: new LocalKVStorage(storageNs),
    transport: new MockTransport(),
  }
}

const ytResult = (id: string, title: string, channel = 'Chan') => ({
  id, title, channel, duration: 200,
  thumbnail: 't', source: 'youtube', webpage_url: '', genre: '',
})

const distinctMix = (n: number) =>
  Array.from({ length: n }, (_, i) => ytResult(`vid${i}`, `Track ${i}`, `Artist ${i}`))

const trackOf = (artist: string, title: string): Track => ({
  id: 't1', artist, title, source: 'youtube', sourceId: 'vid',
})

const appendedTracks = (webamp: ReturnType<typeof makeWebamp>) =>
  webamp.appendTracks.mock.calls.flatMap((c) => c[0])

const flush = () => new Promise((r) => setTimeout(r, 0))

/** A fetch stub for the playback self-test. */
function stubFetch(status: number, body = '') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      text: async () => body,
    })),
  )
}

beforeEach(() => {
  localStorage.clear()
  __resetFeedback()
  document.getElementById('goamp-autoplay-onboarding')?.remove()
  document.getElementById('goamp-autoplay-nudge')?.remove()
  vi.mocked(convertFileSrc).mockClear()
  stubFetch(206) // self-test passes by default
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AutoplayFeature — basics', () => {
  it('has id "autoplay"', () => {
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    expect(f.id).toBe('autoplay')
  })

  it('is disabled by default', async () => {
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    await f.init(makeCtx())
    expect(f.enabled).toBe(false)
  })

  it('restores enabled state from storage', async () => {
    const ctx = makeCtx()
    ctx.storage.set('autoplay', '1')
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    await f.init(ctx)
    expect(f.enabled).toBe(true)
  })

  it('setEnabled persists to storage', async () => {
    const ctx = makeCtx()
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    await f.init(ctx)
    f.setEnabled(true)
    expect(ctx.storage.get<string>('autoplay')).toBe('1')
    f.setEnabled(false)
    expect(ctx.storage.get<string>('autoplay')).toBe('0')
  })

  it('module isAutoplayEnabled / toggleAutoplay delegate to the live instance', async () => {
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    await f.init(makeCtx())
    expect(isAutoplayEnabled()).toBe(false)
    toggleAutoplay()
    expect(isAutoplayEnabled()).toBe(true)
    expect(f.enabled).toBe(true)
  })

  it('does NOT refill when disabled', async () => {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)

    playAlbum(ctx, webamp, [{ artist: 'A', title: 'B' }])
    await flush()

    expect(webamp.appendTracks).not.toHaveBeenCalled()
  })
})

describe('AutoplayFeature — instant playlist', () => {
  it('fills the queue with ~20 similar tracks in ONE bulk append', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(25))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Twenty One Pilots', title: 'Routines' }])
    await flush()

    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)
    expect(webamp.appendTracks.mock.calls[0][0]).toHaveLength(20)
  })

  it('does NOT download any audio at append time (lazy via goampaudio)', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(25))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()

    expect(transport.calls.some((c) => c.command.startsWith('extract_audio'))).toBe(false)
  })

  it('appends tracks via the goampaudio:// protocol scheme', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(5))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()

    expect(vi.mocked(convertFileSrc)).toHaveBeenCalled()
    expect(
      vi.mocked(convertFileSrc).mock.calls
        .filter((c) => c[1] !== undefined)
        .every((c) => c[1] === 'goampaudio'),
    ).toBe(true)
  })

  it('caps tracks per artist — the queue is varied, not one band', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', [
      ytResult('s1', 'T1', 'SameBand'), ytResult('s2', 'T2', 'SameBand'),
      ytResult('s3', 'T3', 'SameBand'), ytResult('s4', 'T4', 'SameBand'),
      ytResult('s5', 'T5', 'SameBand'), ytResult('s6', 'T6', 'SameBand'),
      ...distinctMix(20),
    ])

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'SameBand', title: 'Routines' }])
    await flush()

    const sameBand = appendedTracks(webamp).filter((t) => t.metaData.artist === 'SameBand')
    expect(sameBand.length).toBeLessThanOrEqual(2)
  })
})

describe('AutoplayFeature — self-test gate', () => {
  it('does NOT append anything when the playback protocol self-test fails', async () => {
    stubFetch(502, 'resolve failed: yt-dlp not found')
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(25))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()

    // Protocol broken → queue is NOT flooded with un-playable tracks.
    expect(webamp.appendTracks).not.toHaveBeenCalled()
  })
})

describe('AutoplayFeature — flood control', () => {
  it('does NOT refill again while the queue is still full', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(25))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true

    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()
    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 5; i++) {
      playNext(ctx, webamp)
      await flush()
    }
    expect(webamp.appendTracks).toHaveBeenCalledTimes(1) // no flood
  })

  it('refills again once the queue drains (tracks spaced out in time)', async () => {
    let clock = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => clock)

    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(25))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true

    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()
    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)

    // Drain 18 tracks, each well-spaced (real playback) → no circuit breaker.
    for (let i = 0; i < 18; i++) {
      clock += 200_000
      playNext(ctx, webamp)
      await flush()
    }
    expect(webamp.appendTracks).toHaveBeenCalledTimes(2)
  })

  it('circuit breaker stops refills when tracks skip rapidly', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000) // time frozen → all rapid

    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(25))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true

    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()
    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)

    // 18 instant skips → breaker trips → the drained queue is NOT refilled.
    for (let i = 0; i < 18; i++) {
      playNext(ctx, webamp)
      await flush()
    }
    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)
  })
})

describe('AutoplayFeature — user feedback (block/like)', () => {
  it('filters blocked tracks out of the autoplay batch', async () => {
    blockTrack('Artist 0', 'Track 0') // a track that would otherwise come back

    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(5))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()

    const appended = appendedTracks(webamp)
    expect(appended.some((t) => t.metaData.artist === 'Artist 0')).toBe(false)
    // Other tracks still appended
    expect(appended.length).toBeGreaterThan(0)
  })

  it('the D hotkey blocks the currently playing track', async () => {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)
    ;(f as unknown as { currentTrack: Track }).currentTrack = trackOf('Daft Punk', 'One More Time')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'd' }))

    expect(JSON.parse(localStorage.getItem('autoplay:blocked') ?? '[]')).toContain(
      'daft punk|one more time',
    )
  })

  it('the N hotkey marks the currently playing track as normal', async () => {
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)
    ;(f as unknown as { currentTrack: Track }).currentTrack = trackOf('Daft Punk', 'One More Time')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))

    expect(JSON.parse(localStorage.getItem('autoplay:normal') ?? '[]')).toContain(
      'daft punk|one more time',
    )
  })

  it('the L hotkey likes the currently playing track', async () => {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)
    ;(f as unknown as { currentTrack: Track }).currentTrack = trackOf('Daft Punk', 'One More Time')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }))

    expect(JSON.parse(localStorage.getItem('autoplay:liked') ?? '[]')).toContain(
      'daft punk|one more time',
    )
  })

  it('hotkeys are ignored while typing in an input', async () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)
    ;(f as unknown as { currentTrack: Track }).currentTrack = trackOf('A', 'B')

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }))

    expect(localStorage.getItem('autoplay:blocked')).toBeNull()
    input.remove()
  })
})

describe('AutoplayFeature — auto-feedback on TRACK_END', () => {
  /** An added track plays, then ends after `seconds`. */
  async function endOfAdded(seconds: number, opts: { heard?: number; rate?: () => void } = {}) {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, online())
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()
    playNext(ctx, webamp)
    opts.rate?.()
    const track: Track = { id: '', artist: 'Artist 0', title: 'Track 0', source: 'youtube', sourceId: 'x', duration: 200 }
    ctx.events.emit(EVENTS.TRACK_END, {
      track, timeElapsed: seconds, ...(opts.heard === undefined ? {} : { heard: { track, seconds: opts.heard } }),
    })
    await flush()
  }
  const stored = (key: string) => JSON.parse(localStorage.getItem(`autoplay:${key}`) ?? '[]')

  it('skip < 10s on an added track → auto-block', async () => {
    await endOfAdded(4)
    expect(stored('blocked')).toContain('artist 0|track 0')
  })

  it('completed ≥80% on an added track → auto-like', async () => {
    await endOfAdded(180)
    expect(stored('liked')).toContain('artist 0|track 0')
  })

  it('goes by what was heard: the position may be the next track\'s already', async () => {
    await endOfAdded(0, { heard: 190 })
    expect(stored('blocked')).toEqual([])
    expect(stored('liked')).toContain('artist 0|track 0')
  })

  it('does NOT block a skipped track of the user\'s own YouTube album', async () => {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, online())
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, album(3, 'http://goampaudio.localhost/v'))
    ctx.events.emit(EVENTS.TRACK_END, {
      track: { id: '', artist: 'Eno', title: 'Airport part 1', source: 'youtube', sourceId: 'http://goampaudio.localhost/v0', duration: 300 },
      timeElapsed: 4,
    })
    await flush()
    expect(localStorage.getItem('autoplay:blocked')).toBeNull()
  })

  it('does NOT override an explicit user rating', async () => {
    await endOfAdded(2, { rate: () => markNormal('Artist 0', 'Track 0') })
    expect(stored('blocked')).toEqual([])
    expect(stored('normal')).toContain('artist 0|track 0')
  })
})

describe('AutoplayFeature — onboarding & nudge', () => {
  it('shows the onboarding card the first time autoplay is enabled', async () => {
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)
    expect(document.getElementById('goamp-autoplay-onboarding')).toBeNull()

    f.setEnabled(true)
    expect(document.getElementById('goamp-autoplay-onboarding')).not.toBeNull()
  })

  it('does not show the onboarding twice', async () => {
    dismissOnboarding() // user already saw it in a previous session
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)
    f.setEnabled(true)
    expect(document.getElementById('goamp-autoplay-onboarding')).toBeNull()
  })

  it('shows the onboarding on init if autoplay was already enabled', async () => {
    const ctx = makeCtx()
    ctx.storage.set('autoplay', '1')
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    await f.init(ctx)
    expect(document.getElementById('goamp-autoplay-onboarding')).not.toBeNull()
  })

  it('the L / D / N hotkeys dismiss the onboarding card', async () => {
    const f = new AutoplayFeature(makeWebamp() as never, new MockTransport())
    const ctx = makeCtx()
    await f.init(ctx)
    f.setEnabled(true)
    ;(f as unknown as { currentTrack: Track }).currentTrack = trackOf('A', 'B')

    expect(document.getElementById('goamp-autoplay-onboarding')).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }))
    expect(document.getElementById('goamp-autoplay-onboarding')).toBeNull()
  })

  it('nudges the user to rate every N autoplay tracks if the track is unrated', async () => {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, online())
    const ctx = makeCtx()
    await f.init(ctx)
    dismissOnboarding()
    f.enabled = true

    // 5 autoplay tracks → nudge appears on the 5th
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()
    for (let i = 0; i < 5; i++) {
      playNext(ctx, webamp)
      await flush()
    }
    const nudge = document.getElementById('goamp-autoplay-nudge')
    expect(nudge).not.toBeNull()
    expect(nudge?.style.display).not.toBe('none')
    expect(nudge?.textContent).toContain('Rate this track')
  })

  it('does NOT nudge for a track that is already rated', async () => {
    markNormal('Artist 4', 'Track 4') // pre-rate the would-be-nudged track
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, online())
    const ctx = makeCtx()
    await f.init(ctx)
    dismissOnboarding()
    f.enabled = true

    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()
    for (let i = 0; i < 5; i++) {
      playNext(ctx, webamp)
      await flush()
    }
    const nudge = document.getElementById('goamp-autoplay-nudge')
    expect(nudge === null || nudge.style.display === 'none').toBe(true)
  })

  it('any of L / D / N hides the nudge', async () => {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, online())
    const ctx = makeCtx()
    await f.init(ctx)
    dismissOnboarding()
    f.enabled = true

    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()
    for (let i = 0; i < 5; i++) {
      playNext(ctx, webamp)
      await flush()
    }
    expect(document.getElementById('goamp-autoplay-nudge')?.style.display).not.toBe('none')

    ;(f as unknown as { currentTrack: Track }).currentTrack = trackOf('A4', 'T4')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))
    expect(document.getElementById('goamp-autoplay-nudge')?.style.display).toBe('none')
  })
})

describe('AutoplayFeature — queue persistence', () => {
  it('restores the saved queue on init (survives restart)', async () => {
    const ctx = makeCtx()
    ctx.storage.set('autoplay', '1')
    ctx.storage.set('autoplay:queue', [
      { videoId: 'v1', artist: 'A1', title: 'T1', duration: 200 },
      { videoId: 'v2', artist: 'A2', title: 'T2', duration: 180 },
    ])
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, new MockTransport())
    await f.init(ctx)

    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)
    expect(webamp.appendTracks.mock.calls[0][0]).toHaveLength(2)
  })

  it('saves the queue on each append', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(5))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()

    const saved = ctx.storage.get<unknown[]>('autoplay:queue')
    expect(Array.isArray(saved)).toBe(true)
    expect((saved ?? []).length).toBeGreaterThan(0)
  })

  it('drops the consumed track from the saved queue on autoplay TRACK_START', async () => {
    const ctx = makeCtx()
    ctx.storage.set('autoplay', '1')
    ctx.storage.set('autoplay:queue', [
      { videoId: 'v1', artist: 'A1', title: 'T1' },
      { videoId: 'v2', artist: 'A2', title: 'T2' },
    ])
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, new MockTransport())
    await f.init(ctx)

    webamp.playId(1)
    started(ctx, webamp)
    await flush()

    const remaining = ctx.storage.get<unknown[]>('autoplay:queue') ?? []
    expect(remaining).toHaveLength(1)
  })
})

describe('AutoplayFeature — the album first', () => {
  async function setup(transport = online()) {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    return { webamp, f, ctx, transport }
  }

  it('adds nothing while the album has tracks left', async () => {
    const { webamp, ctx, transport } = await setup()
    playAlbum(ctx, webamp, album(12))
    for (let i = 0; i < 10; i++) { await flush(); playNext(ctx, webamp) }
    await flush()
    expect(webamp.titles()).toHaveLength(12)
    expect(transport.calls).toEqual([])
  })

  it('adds similar tracks behind the album when its last track starts', async () => {
    const { webamp, ctx } = await setup()
    playAlbum(ctx, webamp, album(3), 2)
    await flush()
    expect(webamp.titles()).toHaveLength(23)
    expect(webamp.titles().slice(0, 4)).toEqual(['Airport part 1', 'Airport part 2', 'Airport part 3', 'Track 0'])
  })

  it('looks for music like several tracks of the album, not like the last one', async () => {
    const { webamp, ctx, transport } = await setup()
    playAlbum(ctx, webamp, album(9), 8)
    await flush()
    expect(transport.calls.filter((c) => c.command === 'search_youtube').map((c) => c.args?.query))
      .toEqual(['Eno Airport part 1', 'Eno Airport part 4', 'Eno Airport part 7'])
  })

  it('does not bring the album\'s own songs back under another title', async () => {
    const { webamp, ctx } = await setup(online([
      ytResult('own', 'Eno - Airport part 2 (Official Audio)', 'Eno'), ...distinctMix(5),
    ]))
    playAlbum(ctx, webamp, album(3), 2)
    await flush()
    expect(webamp.titles()).toHaveLength(8)
    expect(webamp.titles()).not.toContain('Eno - Airport part 2 (Official Audio)')
  })

  it.each(['repeat', 'shuffle'])('adds nothing with %s on: the queue never ends', async (mode) => {
    const { webamp, ctx } = await setup()
    webamp.media({ [mode]: true })
    playAlbum(ctx, webamp, album(2), 1)
    await flush()
    expect(webamp.appendTracks).not.toHaveBeenCalled()
    webamp.media({ [mode]: false })
    await flush()
    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)
  })

  it('adds nothing after a radio station', async () => {
    const { webamp, ctx } = await setup()
    playAlbum(ctx, webamp, [{ url: 'http://ice.example.com/live', artist: 'FM', title: 'Ambient' }])
    await flush()
    expect(webamp.appendTracks).not.toHaveBeenCalled()
  })

  it('drops the lookup when the user puts on more tracks meanwhile', async () => {
    const { webamp, ctx } = await setup()
    playAlbum(ctx, webamp, album(1))
    webamp.add([{ artist: 'New', title: 'Pick', duration: 100 }])
    await flush()
    expect(webamp.titles()).toEqual(['Airport part 1', 'Pick'])
  })

  it('makes way for tracks the user adds behind the similar ones', async () => {
    const { webamp, ctx } = await setup()
    playAlbum(ctx, webamp, album(1))
    await flush()
    webamp.add([{ artist: 'New', title: 'Pick', duration: 100 }])
    await flush()
    expect(webamp.titles()).toEqual(['Airport part 1', 'Pick'])
  })

  it('switching it off removes the similar tracks that have not played', async () => {
    const { webamp, ctx, f } = await setup()
    playAlbum(ctx, webamp, album(2), 1)
    await flush()
    f.setEnabled(false)
    expect(webamp.titles()).toEqual(['Airport part 1', 'Airport part 2'])
    expect(ctx.storage.get('autoplay:queue')).toEqual([])
  })

  it('leaves the leftovers of the last session out while it is off', async () => {
    const ctx = makeCtx()
    ctx.storage.set('autoplay:queue', [{ videoId: 'v1', artist: 'A1', title: 'T1' }])
    const webamp = makeWebamp()
    await new AutoplayFeature(webamp as never, new MockTransport()).init(ctx)
    expect(webamp.appendTracks).not.toHaveBeenCalled()
  })
})

describe('AutoplayFeature — the lookup is slower than the last track', () => {
  /** The last track plays to `pos` and stops before the lookup is done. */
  async function stopAt(pos: number) {
    const webamp = makeWebamp()
    const f = new AutoplayFeature(webamp as never, online())
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, album(1))
    webamp.media({ timeElapsed: pos })
    webamp.media({ status: 'STOPPED' })
    await flush()
    return webamp
  }

  it('goes on playing once similar tracks are found', async () => {
    const webamp = await stopAt(299)
    expect(webamp.store.dispatch).toHaveBeenCalledWith({ type: 'PLAY_TRACK', id: 2 })
    expect(webamp.store.getState().playlist.currentTrack).toBe(2)
  })

  it('stays silent when the user pressed Stop', async () => {
    const webamp = await stopAt(120)
    expect(webamp.store.dispatch).not.toHaveBeenCalled()
    expect(webamp.appendTracks).not.toHaveBeenCalled()
  })

  it('stays silent when the sleep timer waits for this track', async () => {
    setSleepTimer('track')
    const webamp = await stopAt(299)
    setSleepTimer('off')
    expect(webamp.store.dispatch).not.toHaveBeenCalled()
  })
})

describe('AutoplayFeature — recommendation sources', () => {
  it('seeds the YouTube Mix from the TRACK_START event, not the Webamp store', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(5))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Twenty One Pilots', title: 'Routines' }])
    await flush()

    const search = transport.calls.find((c) => c.command === 'search_youtube')
    expect(String(search?.args?.query)).toContain('Twenty One Pilots')
    expect(webamp.appendTracks).toHaveBeenCalled()
  })

  it('takes GOAMP\'s general recommendations only when YouTube has nothing', async () => {
    const hybrid = Array.from({ length: 25 }, (_, i) => [`c${i}`, 0.9, 's', `Rock ${i}`, `Title ${i}`])
    for (const [mix, expected] of [[distinctMix(5), 'Artist 0'], [[], 'Rock 0']] as const) {
      const webamp = makeWebamp()
      const transport = online([...mix])
      transport.setResponse('get_hybrid_recommendations', hybrid)
      if (mix.length === 0) transport.setResponse('search_youtube', [ytResult('found', 'Song', 'Cur')])
      const f = new AutoplayFeature(webamp as never, transport)
      const ctx = makeCtx()
      await f.init(ctx)
      f.enabled = true
      playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
      await flush()
      expect(appendedTracks(webamp)[0]?.metaData.artist).toBe(expected)
    }
  })

  it('falls back to a same-artist search when the YouTube Mix is empty', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', distinctMix(8))
    transport.setResponse('youtube_get_playlist', [])

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Twenty One Pilots', title: 'Routines' }])
    await flush()

    expect(webamp.appendTracks).toHaveBeenCalled()
    expect(appendedTracks(webamp).length).toBeGreaterThan(0)
  })

  it('does not recommend the currently playing track back into the queue', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [['cid', 0.9, 's', 'Cur', 'Song']])
    transport.setResponse('search_youtube', [ytResult('vid', 'Song', 'Cur')])
    transport.setResponse('youtube_get_playlist', [ytResult('vid', 'Song', 'Cur')])

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()

    expect(webamp.appendTracks).not.toHaveBeenCalled()
  })

  it('destroy stops reacting to TRACK_START', async () => {
    const webamp = makeWebamp()
    const transport = new MockTransport()
    transport.setResponse('get_hybrid_recommendations', [])
    transport.setResponse('search_youtube', [ytResult('seed', 's')])
    transport.setResponse('youtube_get_playlist', distinctMix(5))

    const f = new AutoplayFeature(webamp as never, transport)
    const ctx = makeCtx()
    await f.init(ctx)
    f.enabled = true
    f.destroy()

    playAlbum(ctx, webamp, [{ artist: 'Cur', title: 'Song' }])
    await flush()

    expect(webamp.appendTracks).not.toHaveBeenCalled()
  })
})
