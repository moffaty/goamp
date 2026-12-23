import { describe, it, expect, vi } from 'vitest'
import { HeardMeter } from './heard'
import type { Track } from '../core/types'

vi.mock('../youtube/chapters', () => ({
  chapterOfEntry: (id: number) => (id === 7 ? { start: 600.4, end: 810.4, title: 'Song' } : undefined),
}))

const file: Track = { id: '', title: 'Mix', artist: 'DJ', duration: 3600, source: 'youtube', sourceId: 'u' }

function player() {
  const s: any = { media: { status: 'PLAYING', timeElapsed: 0 }, playlist: { currentTrack: 1 }, tracks: {} }
  const m = new HeardMeter(() => s)
  m.begin()
  const at = (...ps: number[]) => ps.forEach((p) => { s.media.timeElapsed = p; m.update() })
  return { s, m, at }
}

describe('HeardMeter', () => {
  it('adds up playing time, not seeks or pauses', () => {
    const { s, m, at } = player()
    at(0, 1, 2, 100, 101, 50, 51)
    s.media.status = 'PAUSED'
    at(52)
    expect(m.finish(file)).toEqual({ track: file, seconds: 4 })
  })

  it('starts again for the next entry and ignores its first position', () => {
    const { s, m, at } = player()
    at(0, 3)
    s.playlist.currentTrack = 2
    at(3, 0)
    expect(m.finish(file).seconds).toBe(3)
    m.begin()
    at(0, 2)
    expect(m.finish(file).seconds).toBe(2)
  })

  it('reports a chapter as its own track', () => {
    const { s, m, at } = player()
    s.playlist.currentTrack = 7
    s.tracks[7] = { artist: 'Air', title: 'Song' }
    m.begin()
    at(0, 600, 601, 604)
    s.playlist.currentTrack = 8
    const heard = m.finish(file)
    expect(heard.seconds).toBe(4)
    expect(heard.track).toMatchObject({ artist: 'Air', title: 'Song', duration: 210, sourceId: 'u#t=600' })
  })
})
