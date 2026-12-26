import { describe, it, expect, vi, beforeEach } from 'vitest'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
const showStatus = vi.fn()
vi.mock('../features/autoplay/autoplay-status', () => ({ showStatus: (t: string) => showStatus(t) }))

import { videoIdFromUrl, segmentAt, initSponsorBlock, isSkipEnabled, setSkipEnabled } from './skip'

describe('videoIdFromUrl', () => {
  it('reads streams and downloaded files on every platform', () => {
    expect(videoIdFromUrl('goampaudio://localhost/kJQP7kiw5Fk')).toBe('kJQP7kiw5Fk')
    expect(videoIdFromUrl('http://goampaudio.localhost/kJQP7kiw5Fk')).toBe('kJQP7kiw5Fk')
    expect(videoIdFromUrl('asset://localhost/%2Fhome%2Fu%2F.cache%2Fyoutube%2FkJQP7kiw5Fk.opus')).toBe('kJQP7kiw5Fk')
    expect(videoIdFromUrl('http://asset.localhost/C%3A%5CUsers%5Cu%5Ccache%5CkJQP7kiw5Fk.m4a')).toBe('kJQP7kiw5Fk')
  })

  it('ignores local files and radio', () => {
    expect(videoIdFromUrl('asset://localhost/%2Fmusic%2FTeardrop.mp3')).toBeNull()
    expect(videoIdFromUrl('http://stream.example/live')).toBeNull()
    expect(videoIdFromUrl('asset://localhost/%2Fmusic%2FEverlasting.mp3')).toBeNull()
    expect(videoIdFromUrl('')).toBeNull()
  })
})

describe('segmentAt', () => {
  const segs = [
    { start: 0, end: 21.8, category: 'music_offtopic' },
    { start: 249.4, end: 281.5, category: 'music_offtopic' },
  ]
  it('finds the segment the position is in, once', () => {
    expect(segmentAt(segs, 0, new Set())).toBe(0)
    expect(segmentAt(segs, 100, new Set())).toBe(-1)
    expect(segmentAt(segs, 250, new Set())).toBe(1)
    expect(segmentAt(segs, 5, new Set([0]))).toBe(-1)
    expect(segmentAt(segs, 21.5, new Set())).toBe(-1)
  })
})

function fakeWebamp(url: string) {
  let state: any = {
    playlist: { currentTrack: 1 },
    tracks: { 1: { url, duration: 282 } },
    media: { status: 'PLAYING', timeElapsed: 0, length: 282 },
  }
  const subs: Array<() => void> = []
  const webamp = {
    store: {
      getState: () => state,
      subscribe: (cb: () => void) => {
        subs.push(cb)
        return () => {}
      },
    },
    media: { timeElapsed: () => state.media.timeElapsed, seekToTime: vi.fn() },
  }
  const emit = (patch: any) => {
    state = { ...state, ...patch, media: { ...state.media, ...(patch.media ?? {}) } }
    subs.forEach((s) => s())
  }
  return { webamp, emit }
}

describe('initSponsorBlock', () => {
  beforeEach(() => {
    invoke.mockReset()
    showStatus.mockReset()
    localStorage.clear()
  })

  it('jumps over a marked intro and says so', async () => {
    invoke.mockResolvedValue([{ start: 0, end: 21.8, category: 'music_offtopic' }])
    const { webamp, emit } = fakeWebamp('goampaudio://localhost/kJQP7kiw5Fk')
    initSponsorBlock(webamp as any)
    emit({})
    expect(invoke).toHaveBeenCalledWith('get_skip_segments', { videoId: 'kJQP7kiw5Fk' })
    await Promise.resolve()
    emit({ media: { timeElapsed: 0.3 } })
    expect(webamp.media.seekToTime).toHaveBeenCalledWith(expect.closeTo(21.8, 5))
    // Said only once the player is really there.
    expect(showStatus).not.toHaveBeenCalled()
    emit({ media: { timeElapsed: 21.8 } })
    expect(showStatus).toHaveBeenCalledWith('Skipped: non-music part')
    // Seeking back into it plays it.
    emit({ media: { timeElapsed: 1 } })
    expect(webamp.media.seekToTime).toHaveBeenCalledTimes(1)
  })

  it('jumps again when the first jump was lost while the file was loading', async () => {
    vi.useFakeTimers()
    try {
      invoke.mockResolvedValue([{ start: 0, end: 21.8, category: 'music_offtopic' }])
      const { webamp, emit } = fakeWebamp('goampaudio://localhost/kJQP7kiw5Fk')
      initSponsorBlock(webamp as any)
      emit({})
      await Promise.resolve()
      emit({ media: { timeElapsed: 0 } })
      emit({ media: { timeElapsed: 0.1 } })
      expect(webamp.media.seekToTime).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(600)
      emit({ media: { timeElapsed: 0.6 } })
      expect(webamp.media.seekToTime).toHaveBeenCalledTimes(2)
      expect(webamp.media.seekToTime).toHaveBeenLastCalledWith(expect.closeTo(21.8, 5))
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops short of the end of the track for an outro', async () => {
    invoke.mockResolvedValue([{ start: 249.4, end: 290, category: 'music_offtopic' }])
    const { webamp, emit } = fakeWebamp('goampaudio://localhost/kJQP7kiw5Fk')
    initSponsorBlock(webamp as any)
    emit({})
    await Promise.resolve()
    emit({ media: { timeElapsed: 250 } })
    expect(webamp.media.seekToTime).toHaveBeenCalledWith(expect.closeTo(281.75, 5))
  })

  it('does nothing when turned off or paused', async () => {
    setSkipEnabled(false)
    expect(isSkipEnabled()).toBe(false)
    const { webamp, emit } = fakeWebamp('goampaudio://localhost/kJQP7kiw5Fk')
    initSponsorBlock(webamp as any)
    emit({})
    expect(invoke).not.toHaveBeenCalled()

    setSkipEnabled(true)
    invoke.mockResolvedValue([{ start: 0, end: 10, category: 'sponsor' }])
    const b = fakeWebamp('goampaudio://localhost/dQw4w9WgXcQ')
    initSponsorBlock(b.webamp as any)
    b.emit({})
    await Promise.resolve()
    b.emit({ media: { status: 'PAUSED', timeElapsed: 1 } })
    expect(b.webamp.media.seekToTime).not.toHaveBeenCalled()
  })
})
