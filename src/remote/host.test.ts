import { describe, expect, it, vi } from 'vitest'
import { queueSnapshot, runCommand, snapshot } from './host'

const state = (n: number, current: number | null) => ({
  playlist: { trackOrder: Array.from({ length: n }, (_, i) => i), currentTrack: current },
  tracks: Object.fromEntries(Array.from({ length: n }, (_, i) => [i, { title: `T${i}`, artist: 'A', duration: 60, url: '/home/me/secret.mp3' }])),
  media: { status: 'PLAYING', timeElapsed: 5, volume: 70, shuffle: false, repeat: true },
})

describe('what a phone gets', () => {
  it('is titles and numbers, never where a file is', () => {
    const s = state(3, 1)
    expect(snapshot(s)).toEqual({ title: 'T1', artist: 'A', length: 60, position: 5, playing: true, volume: 70, shuffle: false, repeat: true, current: 1 })
    expect(JSON.stringify([snapshot(s), queueSnapshot(s)])).not.toContain('secret')
  })
  it('says where to play it from, unless it is a file', () => {
    const s = state(5, 0)
    const urls = ['http://goampaudio.localhost/dQw4w9WgXcQ', 'https://api.audius.co/v1/tracks/x/stream', 'http://asset.localhost/C%3A%2Fsecret.mp3', 'blob:abc', 'C:\\Music\\secret.mp3']
    urls.forEach((url, i) => { s.tracks[i]!.url = url })
    const q = queueSnapshot(s)
    expect(q.map((x) => [x.source, x.source_id])).toEqual([
      ['youtube', 'dQw4w9WgXcQ'], ['link', urls[1]], ['', ''], ['', ''], ['', ''],
    ])
    expect(q[0]).toMatchObject({ name: 'T0', artist: 'A', length: 60 })
    expect(JSON.stringify(q)).not.toContain('secret')
  })
  it('keeps what plays inside the part of a long queue', () => {
    const q = queueSnapshot(state(2000, 1990))
    expect(q).toHaveLength(500)
    expect(q.some((x) => x.id === 1990)).toBe(true)
    expect(queueSnapshot(state(3, null))).toHaveLength(3)
  })
})

describe('runCommand', () => {
  it('pause and play do not turn into each other', () => {
    const s = state(1, 0)
    const webamp = { store: { getState: () => s, dispatch: vi.fn() }, play: vi.fn(), pause: vi.fn() } as any
    runCommand(webamp, { c: 'play' })
    expect(webamp.play).not.toHaveBeenCalled()
    s.media.status = 'PAUSED'
    runCommand(webamp, { c: 'pause' })
    expect(webamp.pause).not.toHaveBeenCalled()
    runCommand(webamp, { c: 'play' })
    expect(webamp.play).toHaveBeenCalledOnce()
  })
  it('plays only what is in the queue', () => {
    const dispatch = vi.fn()
    const webamp = { store: { getState: () => state(3, 0), dispatch } } as any
    runCommand(webamp, { c: 'item', v: 9 })
    expect(dispatch).not.toHaveBeenCalled()
    runCommand(webamp, { c: 'item', v: 2 })
    expect(dispatch).toHaveBeenCalledWith({ type: 'PLAY_TRACK', id: 2 })
  })
})
