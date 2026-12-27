import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string, s = 'asset') => `${s}://${p}` }))

const seekTo = vi.hoisted(() => vi.fn())
vi.mock('../media/system-media', () => ({ seekTo }))

import type { QueueItem } from '../remote/host'
import { hasOwnQueue, playTaken, takeTracks, wantedOf } from './take-queue'

const item = (id: number, x: Partial<QueueItem> = {}): QueueItem => ({ id, title: '', name: `S${id}`, artist: 'A', length: 100, source: '', source_id: '', ...x })

/** As much of the player as the queue needs. */
function player() {
  let next = 0
  let state: any = { playlist: { trackOrder: [] as number[], currentTrack: null }, tracks: {}, media: { status: 'STOPPED', timeElapsed: 0 } }
  const subs = new Set<() => void>()
  const store = {
    getState: () => state,
    subscribe: (f: () => void) => { subs.add(f); return () => subs.delete(f) },
    dispatch: vi.fn((a: any) => {
      if (a.type === 'REMOVE_ALL_TRACKS') state = { ...state, playlist: { trackOrder: [], currentTrack: null } }
      if (a.type === 'PLAY_TRACK') state = { ...state, playlist: { ...state.playlist, currentTrack: a.id } }
    }),
  }
  return {
    store,
    subs,
    set: (media: object) => { state = { ...state, media }; [...subs].forEach((f) => f()) },
    appendTracks: vi.fn((ts: any[]) => { for (const t of ts) { state.tracks[++next] = t; state.playlist.trackOrder.push(next) } }),
  }
}

describe('taking the queue over', () => {
  it('keeps the order and leaves out what was not found', () => {
    const items = [item(1, { source: 'youtube', source_id: 'dQw4w9WgXcQ' }), item(2), item(3), item(4, { source: 'link', source_id: 'https://x/y' })]
    const got = takeTracks(items, new Map([[3, { source: 'youtube', source_id: 'aaaaaaaaaaa', duration: 90, genre: '' }]]))
    expect(got.map((x) => [x.id, x.url])).toEqual([[1, 'goampaudio://dQw4w9WgXcQ'], [3, 'goampaudio://aaaaaaaaaaa'], [4, 'https://x/y']])
    expect(got[1]!.metaData).toEqual({ artist: 'A', title: 'S3' })
  })

  it('reads the names of files without tags', () => {
    expect(wantedOf(item(1, { artist: '', name: '03. Кино - Группа крови.mp3' }))).toEqual({ artist: 'Кино', title: 'Группа крови', duration: 100 })
    expect(wantedOf(item(1, { artist: '', name: 'noise.flac' }))).toMatchObject({ artist: '', title: 'noise' })
    expect(wantedOf(item(1, { name: 'A - B' }))).toMatchObject({ artist: 'A', title: 'A - B' })
  })

  it('plays the same song, then goes to the same place', () => {
    const p = player()
    const tracks = takeTracks([1, 2].map((id) => item(id, { source: 'youtube', source_id: 'dQw4w9WgXcQ' })), new Map())
    playTaken(p, tracks, 2, 40, true)
    expect(p.store.dispatch).toHaveBeenLastCalledWith({ type: 'PLAY_TRACK', id: 2 })
    p.set({ status: 'STOPPED', timeElapsed: 0 })
    p.set({ status: 'PLAYING', timeElapsed: 0 })
    expect(p.subs.size).toBe(1)
    expect(seekTo).not.toHaveBeenCalled()
    p.set({ status: 'PLAYING', timeElapsed: 1 })
    expect(p.subs.size).toBe(0)
    expect(seekTo).toHaveBeenCalledExactlyOnceWith(p, 40)
  })

  it('starts from the top when the current song stayed behind', () => {
    const p = player()
    playTaken(p, takeTracks([item(5, { source: 'youtube', source_id: 'dQw4w9WgXcQ' })], new Map()), 9, 40, true)
    expect(p.store.dispatch).toHaveBeenLastCalledWith({ type: 'PLAY_TRACK', id: 1 })
    expect(p.subs.size).toBe(0)
  })

  it('does not count the hint of an empty player as a queue', () => {
    const p = player()
    expect(hasOwnQueue(p)).toBe(false)
    p.appendTracks([{ url: 'data:audio/wav;base64,' }])
    expect(hasOwnQueue(p)).toBe(false)
    p.appendTracks([{ url: 'https://x/y' }])
    expect(hasOwnQueue(p)).toBe(true)
  })
})
