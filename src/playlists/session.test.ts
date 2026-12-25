import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string, scheme = 'asset') => `http://${scheme}.localhost/${encodeURIComponent(p)}`,
}))

import { initSession, queueOf, saveSessionNow } from './session'
import { setStationReviver } from '../radio/radio-queue'
import { _resetChaptersForTests, chapterOfEntry, restoreChapter } from '../youtube/chapters'

const url = (n: string) => `http://asset.localhost/${n}.mp3`

function makePlayer(urls: string[] = [], currentTrack: number | null = null) {
  const state: any = {
    playlist: { trackOrder: urls.map((_, i) => i), currentTrack },
    tracks: Object.fromEntries(urls.map((u, i) => [i, { url: u, title: `t${i}`, artist: 'a', duration: 10 }])),
  }
  const subs = new Set<() => void>()
  const actions: any[] = []
  let next = 100
  const change = () => subs.forEach((cb) => cb())
  const store = {
    getState: () => state,
    subscribe: (cb: () => void) => { subs.add(cb); return () => subs.delete(cb) },
    dispatch: (a: any) => {
      actions.push(a)
      if (a.type === 'REMOVE_ALL_TRACKS') state.playlist = { trackOrder: [], currentTrack: null }
      if (a.type === 'BUFFER_TRACK') state.playlist = { ...state.playlist, currentTrack: a.id }
      change()
    },
  }
  const webamp: any = {
    store,
    setTracksToPlay: vi.fn(),
    appendTracks: (list: any[]) => {
      for (const x of list) {
        const id = next++
        state.tracks = { ...state.tracks, [id]: { url: x.url, title: x.metaData.title, artist: x.metaData.artist, duration: x.duration } }
        state.playlist = { ...state.playlist, trackOrder: [...state.playlist.trackOrder, id] }
      }
      change()
    },
  }
  return { state, webamp, actions, change }
}

const service = (saved: any[] = []) =>
  ({ loadSession: vi.fn(async () => saved), saveSession: vi.fn(async () => {}) }) as any
const row = (source_id: string, title: string, source = 'local') => ({ source_id, title, artist: 'a', duration: 10, source })

describe('session', () => {
  let stop: () => void = () => {}
  beforeEach(() => { localStorage.clear(); _resetChaptersForTests(); vi.useFakeTimers() })
  afterEach(() => { stop(); vi.useRealTimers() })

  it('brings the whole queue back on the last track, without playing', async () => {
    localStorage.setItem('goamp:session-index', '1')
    const p = makePlayer(['data:audio/wav;base64,x'], 0)
    stop = await initSession(p.webamp, service([row(url('a'), 'A'), row(url('b'), 'B'), row('dQw4w9WgXcQ', 'C', 'youtube')]))
    expect(p.state.playlist.trackOrder.map((id: number) => p.state.tracks[id].title)).toEqual(['A', 'B', 'C'])
    expect(p.state.tracks[p.state.playlist.currentTrack].title).toBe('B')
    expect(p.actions.map((a) => a.type)).toEqual(['REMOVE_ALL_TRACKS', 'BUFFER_TRACK'])
    expect(p.webamp.setTracksToPlay).not.toHaveBeenCalled()
  })

  it('keeps radio stations, and drops one that cannot be played again', async () => {
    const queued = (id: string) => JSON.stringify({ station: { stationuuid: id, name: id }, type: 'audio/mpeg' })
    setStationReviver(({ station }) => (station.stationuuid === 'dead' ? null : `blob:${station.stationuuid}`))
    localStorage.setItem('goamp:session-index', '2')
    const p = makePlayer()
    stop = await initSession(p.webamp, service([row(queued('dead'), 'X', 'radio'), row(queued('one'), 'One', 'radio'), row(url('b'), 'B')]))
    expect(p.state.playlist.trackOrder.map((id: number) => p.state.tracks[id].url)).toEqual(['blob:one', url('b')])
    expect(p.state.tracks[p.state.playlist.currentTrack].title).toBe('B')
    expect(queueOf(p.state).tracks[0]).toMatchObject({ source: 'radio', source_id: queued('one') })
  })

  it('leaves the player alone when nothing was saved', async () => {
    const p = makePlayer(['data:x'], 0)
    stop = await initSession(p.webamp, service())
    expect(p.actions).toEqual([])
  })

  it('saves shortly after a change, once', async () => {
    const p = makePlayer()
    const s = service()
    stop = await initSession(p.webamp, s)
    p.webamp.appendTracks([{ url: url('a'), duration: 1, metaData: { title: 'A', artist: 'x' } }])
    p.webamp.appendTracks([{ url: url('b'), duration: 1, metaData: { title: 'B', artist: 'x' } }])
    expect(s.saveSession).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.saveSession).toHaveBeenCalledTimes(1)
    expect(s.saveSession.mock.calls[0][0].map((t: any) => t.title)).toEqual(['A', 'B'])
  })

  it('saves at once when the app hides or quits', async () => {
    const p = makePlayer()
    const s = service()
    stop = await initSession(p.webamp, s)
    p.webamp.appendTracks([{ url: url('a'), duration: 1, metaData: { title: 'A', artist: 'x' } }])
    await saveSessionNow()
    expect(s.saveSession).toHaveBeenCalledTimes(1)
  })

  it('does not write over a queue it could not read', async () => {
    const p = makePlayer(['data:x'], 0)
    const s = service()
    s.loadSession = vi.fn(async () => { throw new Error('locked') })
    stop = await initSession(p.webamp, s)
    await saveSessionNow()
    expect(s.saveSession).not.toHaveBeenCalled()
  })

  it('leaves out what cannot be played after a restart', () => {
    const p = makePlayer(['data:x', url('a'), 'blob:http://x/1', 'http://127.0.0.1:9000/radio', url('b')], 4)
    expect(queueOf(p.state)).toMatchObject({ tracks: [{ title: 't1' }, { title: 't4' }], index: 1 })
  })

  it('leaves out tracks autoplay restores itself', () => {
    localStorage.setItem('goamp:autoplay:queue', JSON.stringify([{ videoId: 'dQw4w9WgXcQ' }]))
    const p = makePlayer([url('a'), 'http://goampaudio.localhost/dQw4w9WgXcQ'], 0)
    localStorage.setItem('goamp:autoplay', JSON.stringify('1'))
    expect(queueOf(p.state).tracks).toHaveLength(1)
    // Switched off, autoplay restores nothing: its old list must not cost a track.
    localStorage.setItem('goamp:autoplay', JSON.stringify('0'))
    expect(queueOf(p.state).tracks).toHaveLength(2)
  })

  it('keeps the songs of a long video apart, whatever stands between them', async () => {
    const video = 'http://goampaudio.localhost/84JTYVNoBKw'
    const p = makePlayer([video, url('a'), video], 2)
    restoreChapter(0, { start: 0, end: 387, title: 'One' })
    restoreChapter(2, { start: 387, end: 717, title: 'Two' })
    const { tracks, index } = queueOf(p.state)
    expect(tracks.map((x) => x.title)).toEqual(['t0', 't1', 't2'])
    expect(index).toBe(2)

    localStorage.setItem('goamp:session-index', '2')
    const next = makePlayer()
    stop = await initSession(next.webamp, service(tracks))
    const order = next.state.playlist.trackOrder
    expect(order.map((id: number) => next.state.tracks[id].url)).toEqual([video, url('a'), video])
    expect(chapterOfEntry(order[1])).toBeUndefined()
    expect(chapterOfEntry(order[2])).toMatchObject({ start: 387, end: 717 })
    expect(next.state.playlist.currentTrack).toBe(order[2])
  })
})
