import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Track } from '../core/types'

const autoplay = vi.hoisted(() => ({ enabled: false, toggle: vi.fn() }))

vi.mock('../features/autoplay/AutoplayFeature', () => ({
  isAutoplayEnabled: () => autoplay.enabled,
  toggleAutoplay: autoplay.toggle,
}))
vi.mock('../youtube/SearchOverlay', () => ({ openSearch: vi.fn() }))
const taste = vi.hoisted(() => ({ open: vi.fn(async (_a: unknown, _o: any) => {}), close: vi.fn() }))
vi.mock('./TasteWindow', () => ({ openTaste: taste.open, closeTaste: taste.close, isTasteOpen: () => true }))
vi.mock('../webamp/file-actions', () => ({ openFolder: vi.fn() }))

import { WELCOME_KEY, initWelcome, pickSeed, playlistUrls, shouldShowWelcome, startRadio } from './welcome'
import { MockTransport } from '../services/transport'

function track(over: Partial<Track>): Track {
  return { id: '', title: 't', artist: 'a', source: 'youtube', sourceId: 'vid', duration: 200, ...over }
}

function makeWebamp(urls: string[] = []) {
  let cb: ((t: { url?: string } | null) => void) | null = null
  return {
    store: { getState: () => ({ tracks: Object.fromEntries(urls.map((url, i) => [i, { url }])) }) },
    setTracksToPlay: vi.fn(),
    onTrackDidChange: vi.fn((fn) => { cb = fn; return () => { cb = null } }),
    emitTrack: (t: { url?: string } | null) => cb?.(t),
  }
}

beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  autoplay.enabled = false
  autoplay.toggle.mockClear()
  taste.open.mockClear()
  taste.close.mockClear()
})

describe('pickSeed', () => {
  it('skips hour-long mixes for a song-length result', () => {
    const picked = pickSeed([track({ sourceId: 'mix', duration: 3600 }), track({ sourceId: 'song', duration: 240 })])
    expect(picked?.sourceId).toBe('song')
  })

  it('falls back to the first result', () => {
    expect(pickSeed([track({ sourceId: 'mix', duration: 3600 })])?.sourceId).toBe('mix')
    expect(pickSeed([])).toBeUndefined()
  })
})

describe('playlistUrls', () => {
  it('reads every url from the Webamp store', () => {
    expect(playlistUrls(makeWebamp(['data:x', 'file:///a.mp3']))).toEqual(['data:x', 'file:///a.mp3'])
    expect(playlistUrls({ setTracksToPlay: vi.fn(), onTrackDidChange: vi.fn() })).toEqual([])
  })
})

describe('startRadio', () => {
  it('queues the best hit per seed and turns autoplay on', async () => {
    const webamp = makeWebamp()
    const search = vi.fn(async (q: string) => [{ track: track({ sourceId: `id-${q.split(' ')[0]}`, artist: 'Artist', title: q }) }])
    await startRadio(webamp, { search } as any, ['Jazz', 'Rock'])

    expect(search).toHaveBeenCalledWith('Jazz music')
    expect(search).toHaveBeenCalledWith('Rock music')
    const queued = webamp.setTracksToPlay.mock.calls[0][0] as Array<{ url: string; metaData: { title: string } }>
    expect(queued.map((t) => t.metaData.title)).toEqual(['Jazz music', 'Rock music'])
    expect(queued[0].url).toContain('id-Jazz')
    expect(autoplay.toggle).toHaveBeenCalledTimes(1)
    // The welcome card explained the rating keys: no second card.
    expect(localStorage.getItem('autoplay:onboarded')).toBe('1')
  })

  it('does not toggle autoplay off when it is already on', async () => {
    autoplay.enabled = true
    const search = vi.fn(async () => [{ track: track({}) }])
    await startRadio(makeWebamp(), { search } as any, ['Jazz'])
    expect(autoplay.toggle).not.toHaveBeenCalled()
  })

  it('keeps going when one search fails', async () => {
    const webamp = makeWebamp()
    const search = vi.fn(async (q: string) => {
      if (q.startsWith('Jazz')) throw new Error('down')
      return [{ track: track({ sourceId: 'ok' }) }]
    })
    await startRadio(webamp, { search } as any, ['Jazz', 'Rock'])
    expect(webamp.setTracksToPlay.mock.calls[0][0]).toHaveLength(1)
  })

  it('rejects with a readable message when nothing is found', async () => {
    const webamp = makeWebamp()
    const search = vi.fn(async () => { throw new Error('sidecar down') })
    await expect(startRadio(webamp, { search } as any, ['Jazz'])).rejects.toThrow("sidecar down")
    expect(webamp.setTracksToPlay).not.toHaveBeenCalled()
    expect(autoplay.toggle).not.toHaveBeenCalled()
  })
})

describe('first start', () => {
  it('opens the choice only on a fresh start', () => {
    expect(shouldShowWelcome(['data:hint'])).toBe(true)
    expect(shouldShowWelcome(['file:///a.mp3'])).toBe(false)
    localStorage.setItem(WELCOME_KEY, '1')
    expect(shouldShowWelcome([])).toBe(false)
  })

  it('does not come back once closed', () => {
    initWelcome(makeWebamp() as any, new MockTransport() as any)
    expect(taste.open).toHaveBeenCalledTimes(1)
    taste.open.mock.calls[0][1].onClose()
    initWelcome(makeWebamp() as any, new MockTransport() as any)
    expect(taste.open).toHaveBeenCalledTimes(1)
  })

  it('steps aside when music starts, unless something was picked already', () => {
    const webamp = makeWebamp()
    initWelcome(webamp as any, new MockTransport() as any)
    webamp.emitTrack({ url: 'data:hint' })
    expect(taste.close).not.toHaveBeenCalled()
    localStorage.setItem('goamp:taste', JSON.stringify({ genres: [{ id: 'g', en: 'jazz' }] }))
    webamp.emitTrack({ url: 'file:///a.mp3' })
    expect(taste.close).not.toHaveBeenCalled()
    localStorage.removeItem('goamp:taste')
    webamp.emitTrack({ url: 'file:///a.mp3' })
    expect(taste.close).toHaveBeenCalled()
  })

  it('keeps what is in the playlist and plays the new tracks after it', async () => {
    const order = [1]
    const dispatch = vi.fn()
    const webamp = {
      store: { getState: () => ({ tracks: { 1: { url: 'file:///mine.mp3' } }, playlist: { trackOrder: [...order] } }), dispatch },
      setTracksToPlay: vi.fn(), appendTracks: vi.fn(() => { order.push(2) }), onTrackDidChange: vi.fn(),
    }
    await startRadio(webamp as any, { search: async () => [{ track: track({}) }] } as any, ['Jazz'])
    expect(webamp.setTracksToPlay).not.toHaveBeenCalled()
    expect(dispatch).toHaveBeenCalledWith({ type: 'PLAY_TRACK', id: 2 })
  })
})

describe('radio that cannot start', () => {
  const empty = () => ({ setTracksToPlay: vi.fn(), onTrackDidChange: vi.fn() })
  it('gives the real reason, and says when there is simply nothing', async () => {
    const down = { search: async () => { throw new Error('failed to run yt-dlp') } }
    await expect(startRadio(empty() as any, down as any, ['Jazz', 'Rock'])).rejects.toThrow('yt-dlp')
    await expect(startRadio(empty() as any, { search: async () => [] } as any, ['Jazz'])).rejects.toThrow('Nothing found on YouTube')
  })
})
