import { describe, it, expect, vi, beforeEach } from 'vitest'
import { WebampRenderer } from './WebampRenderer'
import type { Track, PlaybackState } from '../../core/types'

function makeWebamp(initialStatus: 'STOPPED' | 'PLAYING' | 'PAUSED' = 'STOPPED') {
  let statusCb: (() => void) | null = null
  let trackCb: ((t: any) => void) | null = null
  let closeCb: ((cancel: () => void) => void) | null = null

  const storeState: any = {
    media: { status: initialStatus, timeElapsed: 0 },
    playlist: { tracks: {}, trackOrder: [] },
    windows: { genWindows: {} },
    milkdrop: {},
  }

  const store = {
    getState: () => storeState,
    dispatch: vi.fn(),
    subscribe: vi.fn((cb: () => void) => {
      statusCb = () => cb()
      return () => { statusCb = null }
    }),
  }

  const webamp: any = {
    store,
    renderWhenReady: vi.fn(async () => {}),
    setTracksToPlay: vi.fn(),
    onTrackDidChange: vi.fn((cb: any) => { trackCb = cb; return () => {} }),
    onWillClose: vi.fn((cb: any) => { closeCb = cb }),
    _simulateStatus: (s: string) => {
      storeState.media.status = s
      statusCb?.()
    },
    _simulateTrackChange: (t: any) => trackCb?.(t),
    _simulateClose: () => { const cancel = vi.fn(); closeCb?.(cancel); return cancel },
  }
  return webamp
}

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 't1',
    title: 'Song',
    artist: 'Artist',
    source: 'local',
    sourceId: '/a.mp3',
    streamUrl: 'http://stream/a.mp3',
    duration: 180,
    ...overrides,
  }
}

describe('WebampRenderer', () => {
  let webamp: ReturnType<typeof makeWebamp>
  let renderer: WebampRenderer
  let container: HTMLElement

  beforeEach(async () => {
    webamp = makeWebamp()
    renderer = new WebampRenderer(webamp)
    container = document.createElement('div')
  })

  it('has id "webamp"', () => {
    expect(renderer.id).toBe('webamp')
  })

  it('mount calls renderWhenReady with container', async () => {
    await renderer.mount(container, {} as any)
    expect(webamp.renderWhenReady).toHaveBeenCalledWith(container)
  })

  it('setTracks converts Track[] to webamp format', async () => {
    await renderer.mount(container, {} as any)
    const track = makeTrack()
    renderer.setTracks([track])
    expect(webamp.setTracksToPlay).toHaveBeenCalledWith([
      { url: 'http://stream/a.mp3', duration: 180, metaData: { artist: 'Artist', title: 'Song' } },
    ])
  })

  it('setTracks uses empty string when streamUrl missing', async () => {
    await renderer.mount(container, {} as any)
    renderer.setTracks([makeTrack({ streamUrl: undefined })])
    const call = webamp.setTracksToPlay.mock.calls[0][0]
    expect(call[0].url).toBe('')
  })

  it('setPlaybackState PLAYING dispatches PLAY to Redux', async () => {
    await renderer.mount(container, {} as any)
    const state: PlaybackState = { status: 'PLAYING', track: null, timeElapsed: 0, duration: 0 }
    renderer.setPlaybackState(state)
    expect(webamp.store.dispatch).toHaveBeenCalledWith({ type: 'PLAY' })
  })

  it('setPlaybackState PAUSED dispatches PAUSE', async () => {
    await renderer.mount(container, {} as any)
    renderer.setPlaybackState({ status: 'PAUSED', track: null, timeElapsed: 0, duration: 0 })
    expect(webamp.store.dispatch).toHaveBeenCalledWith({ type: 'PAUSE' })
  })

  it('setPlaybackState STOPPED dispatches STOP', async () => {
    await renderer.mount(container, {} as any)
    renderer.setPlaybackState({ status: 'STOPPED', track: null, timeElapsed: 0, duration: 0 })
    expect(webamp.store.dispatch).toHaveBeenCalledWith({ type: 'STOP' })
  })

  it('onUserPlay callback fires when Webamp status → PLAYING', async () => {
    await renderer.mount(container, {} as any)
    const cb = vi.fn()
    renderer.onUserPlay(cb)
    webamp._simulateStatus('PLAYING')
    expect(cb).toHaveBeenCalled()
  })

  it('onUserPause callback fires when Webamp status → PAUSED', async () => {
    await renderer.mount(container, {} as any)
    const cb = vi.fn()
    renderer.onUserPause(cb)
    webamp._simulateStatus('PAUSED')
    expect(cb).toHaveBeenCalled()
  })

  it('onUserStop callback fires when Webamp status → STOPPED', async () => {
    const w = makeWebamp('PLAYING')
    const r = new WebampRenderer(w)
    await r.mount(container, {} as any)
    const cb = vi.fn()
    r.onUserStop(cb)
    w._simulateStatus('STOPPED')
    expect(cb).toHaveBeenCalled()
  })

  it('onUserClose fires when webamp.onWillClose triggers', async () => {
    await renderer.mount(container, {} as any)
    const cb = vi.fn()
    renderer.onUserClose(cb)
    const cancel = webamp._simulateClose()
    expect(cb).toHaveBeenCalled()
    // Webamp must not unmount itself: nothing could bring it back.
    expect(cancel).toHaveBeenCalled()
  })

  it('destroy cleans up status subscription', async () => {
    await renderer.mount(container, {} as any)
    const cb = vi.fn()
    renderer.onUserPlay(cb)
    renderer.destroy()
    webamp._simulateStatus('PLAYING')
    expect(cb).not.toHaveBeenCalled()
  })

  it('playerStore throws before mount', () => {
    expect(() => renderer.playerStore).toThrow('not mounted')
  })

  it('playerStore returns store after mount', async () => {
    await renderer.mount(container, {} as any)
    expect(renderer.playerStore).toBeDefined()
  })

  describe('track start and end', () => {
    const info = (url: string) => ({ url, duration: 100, metaData: { artist: 'A', title: url } })
    async function playing() {
      const log: string[] = []
      const ctx: any = { events: { emit: (e: string, p: any) => log.push(`${e} ${(p.track ?? p).title}`) } }
      // Several parts of the renderer listen: keep every callback.
      const subs = new Set<() => void>()
      webamp.store.subscribe = vi.fn((cb: () => void) => { subs.add(cb); return () => subs.delete(cb) })
      await renderer.mount(container, ctx)
      const state = webamp.store.getState()
      const go = (status: string, entry: number, change?: any) => {
        state.media.status = status
        state.playlist.currentTrack = entry
        subs.forEach((cb) => cb())
        if (change !== undefined) webamp._simulateTrackChange(change)
      }
      go('PLAYING', 1, info('one'))
      return { log, go }
    }

    it('a track loaded without playing starts only on Play', async () => {
      const { log, go } = await playing()
      go('STOPPED', 2, info('two'))
      expect(log).toEqual(['track:start one', 'track:end one'])
      go('PLAYING', 2)
      expect(log).toEqual(['track:start one', 'track:end one', 'track:start two'])
    })

    it('a pause and a resume are the same listen', async () => {
      const { log, go } = await playing()
      go('PAUSED', 1, null)
      go('PLAYING', 1, info('one'))
      expect(log).toEqual(['track:start one'])
    })

    it('ends when another entry plays, once', async () => {
      const { log, go } = await playing()
      go('PLAYING', 2, null)
      go('PLAYING', 2, info('two'))
      expect(log).toEqual(['track:start one', 'track:end one', 'track:start two'])
    })

    it('takes the length from the playlist entry', async () => {
      const sent: any[] = []
      await renderer.mount(container, { events: { emit: (_: string, p: any) => sent.push(p) } } as any)
      const state = webamp.store.getState()
      state.playlist.currentTrack = 1
      state.tracks = { 1: { duration: 60.6 } }
      state.media.status = 'PLAYING'
      webamp._simulateTrackChange({ url: 'u' })
      state.playlist.currentTrack = 2
      webamp._simulateTrackChange(null)
      expect(sent[0].duration).toBe(60.6)
      expect(sent[1].heard.track.duration).toBe(60.6)
    })

    it('ends when stopped after a pause, and starts anew when played again', async () => {
      const { log, go } = await playing()
      go('PAUSED', 1, null)
      go('STOPPED', 1)
      go('PLAYING', 1, info('one'))
      expect(log).toEqual(['track:start one', 'track:end one', 'track:start one'])
    })
  })
})
