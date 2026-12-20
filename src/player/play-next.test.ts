import { describe, it, expect, vi } from 'vitest'
import { playNext, playNextIndex } from './play-next'

describe('playNextIndex', () => {
  it('goes right after the current track', () => {
    expect(playNextIndex([5, 7, 9], 7)).toBe(2)
    expect(playNextIndex([5, 7, 9], 9)).toBe(3)
  })
  it('goes to the end when nothing is current', () => {
    expect(playNextIndex([5, 7], null)).toBe(2)
    expect(playNextIndex([5, 7], 42)).toBe(2)
    expect(playNextIndex([], undefined)).toBe(0)
  })
})

describe('playNext', () => {
  it('adds the track after the current one with its tags and length', () => {
    const dispatch = vi.fn()
    const webamp = { store: { getState: () => ({ playlist: { trackOrder: [1, 2, 3], currentTrack: 1 } }), dispatch } }
    expect(playNext(webamp, { url: 'goampaudio://x', duration: 200, metaData: { artist: 'A', title: 'T' } })).toBe(true)
    const [add, dur, tags] = dispatch.mock.calls.map((c) => c[0])
    expect(add).toMatchObject({ type: 'ADD_TRACK_FROM_URL', url: 'goampaudio://x', atIndex: 1, defaultName: 'T' })
    expect(dur).toMatchObject({ type: 'SET_MEDIA_DURATION', duration: 200, id: add.id })
    expect(tags).toMatchObject({ type: 'SET_MEDIA_TAGS', artist: 'A', title: 'T', id: add.id })
  })

  it('gives every inserted track its own id', () => {
    const dispatch = vi.fn()
    const webamp = { store: { getState: () => ({}), dispatch } }
    playNext(webamp, { url: 'a', metaData: {} })
    playNext(webamp, { url: 'b', metaData: {} })
    const adds = dispatch.mock.calls.map((c) => c[0]).filter((a) => a.type === 'ADD_TRACK_FROM_URL')
    expect(adds[0].id).not.toBe(adds[1].id)
    expect(dispatch.mock.calls.some((c) => c[0].type === 'SET_MEDIA_DURATION')).toBe(false)
  })

  it('returns false without a store', () => {
    expect(playNext({}, { url: 'a', metaData: {} })).toBe(false)
  })
})
