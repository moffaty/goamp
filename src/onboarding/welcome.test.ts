import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Track } from '../core/types'

const autoplay = vi.hoisted(() => ({ enabled: false, toggle: vi.fn() }))

vi.mock('../features/autoplay/AutoplayFeature', () => ({
  isAutoplayEnabled: () => autoplay.enabled,
  toggleAutoplay: autoplay.toggle,
}))
vi.mock('../youtube/SearchOverlay', () => ({ openSearch: vi.fn() }))
vi.mock('../webamp/file-actions', () => ({ openFolder: vi.fn() }))

import { initWelcome, pickSeed, playlistUrls, startRadio } from './welcome'
import { WELCOME_ID } from './welcome-card'
import { MockTransport } from '../services/transport'

function track(over: Partial<Track>): Track {
  return { id: '', title: 't', artist: 'a', source: 'youtube', sourceId: 'vid', duration: 200, ...over }
}

function makeWebamp(urls: string[] = []) {
  let cb: ((t: { url?: string } | null) => void) | null = null
  return {
    store: { getState: () => ({ playlist: { tracks: Object.fromEntries(urls.map((url, i) => [i, { url }])) } }) },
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
    await expect(startRadio(webamp, { search } as any, ['Jazz'])).rejects.toThrow(/not reachable/)
    expect(webamp.setTracksToPlay).not.toHaveBeenCalled()
    expect(autoplay.toggle).not.toHaveBeenCalled()
  })
})

describe('initWelcome', () => {
  it('shows the card on a fresh start', () => {
    initWelcome(makeWebamp(['data:audio/wav;base64,AAAA']) as any, new MockTransport())
    expect(document.getElementById(WELCOME_ID)).not.toBeNull()
  })

  it('skips the card when the session restored real tracks', () => {
    initWelcome(makeWebamp(['data:x', 'goampaudio://localhost/abc']) as any, new MockTransport())
    expect(document.getElementById(WELCOME_ID)).toBeNull()
  })

  it('dismisses the card once real music starts some other way', () => {
    const webamp = makeWebamp(['data:x'])
    initWelcome(webamp as any, new MockTransport())
    webamp.emitTrack({ url: 'data:x' })
    expect(document.getElementById(WELCOME_ID)).not.toBeNull()
    webamp.emitTrack({ url: 'goampaudio://localhost/abc' })
    expect(document.getElementById(WELCOME_ID)).toBeNull()
    expect(localStorage.getItem('goamp:welcomed')).toBe('1')
  })
})
