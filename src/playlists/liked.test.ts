import { describe, it, expect, vi, beforeEach } from 'vitest'

const lists: { id: string; name: string }[] = []
const rows: { id: string; list: string; artist: string; title: string; source_id: string }[] = []
vi.mock('../lib/tauri-ipc', () => ({
  listPlaylists: vi.fn(async () => [...lists]),
  createPlaylist: vi.fn(async (name: string) => {
    const made = { id: `p${lists.length + 1}`, name }
    lists.push(made)
    return made
  }),
  getPlaylistTracks: vi.fn(async (id: string) => rows.filter((r) => r.list === id)),
  addTrackToPlaylist: vi.fn(async (list: string, x: any) => { rows.push({ id: `t${rows.length}`, list, ...x }) }),
  removeTrackFromPlaylist: vi.fn(async (id: string) => { rows.splice(rows.findIndex((r) => r.id === id), 1) }),
}))

import { addLiked, playingTrack, removeLiked } from './liked'

const song = (title: string, source_id = title) => ({ artist: 'Band', title, duration: 1, source: 'local', source_id })

describe('Liked songs', () => {
  beforeEach(() => {
    lists.length = 0
    rows.length = 0
    localStorage.clear()
  })

  it('makes one playlist and keeps a track once, even when pressed twice at once', async () => {
    await Promise.all([addLiked(song('One')), addLiked(song('One')), addLiked(song('Two'))])
    expect(lists.map((l) => l.name)).toEqual(['Liked songs'])
    expect(rows.map((r) => r.title)).toEqual(['One', 'Two'])
  })

  it('knows the same song from another source', async () => {
    await addLiked(song('One', 'video'))
    await addLiked(song('one', '/m/one.mp3'))
    expect(rows).toHaveLength(1)
  })

  it('makes the playlist again when it was deleted', async () => {
    await addLiked(song('One'))
    lists.length = 0
    await addLiked(song('Two'))
    expect(lists).toHaveLength(1)
  })

  it('takes a track out, and does nothing when there is no playlist', async () => {
    await removeLiked(song('One'))
    expect(lists).toHaveLength(0)
    await addLiked(song('One'))
    await removeLiked(song('One'))
    expect(rows).toHaveLength(0)
  })

  it('saves a YouTube track by its id', () => {
    const state = { playlist: { trackOrder: [1], currentTrack: 1 }, tracks: { 1: { url: 'http://goampaudio.localhost/dQw4w9WgXcQ', artist: 'A', title: 'B', duration: 3 } } }
    expect(playingTrack(state)).toMatchObject({ source: 'youtube', source_id: 'dQw4w9WgXcQ', title: 'B' })
    expect(playingTrack({ playlist: { trackOrder: [], currentTrack: null } })).toBeNull()
  })
})
