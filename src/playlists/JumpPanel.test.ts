import { describe, it, expect } from 'vitest'
import { findInQueue } from './JumpPanel'

const state = {
  playlist: { trackOrder: [7, 3, 9], currentTrack: 3 },
  tracks: {
    7: { url: 'a', artist: 'Кино', title: 'Группа крови' },
    3: { url: 'b', artist: 'Massive Attack', title: 'Angel' },
    9: { url: 'data:audio/wav', title: 'hint' },
  },
}

describe('findInQueue', () => {
  it('lists the queue in its order, without the hint of an empty player', () => {
    expect(findInQueue(state, '').map((r) => [r.n, r.id])).toEqual([[1, 7], [2, 3]])
  })
  it('needs every word, in any order and case', () => {
    expect(findInQueue(state, 'angel MASSIVE').map((r) => r.id)).toEqual([3])
    expect(findInQueue(state, 'крови кино').map((r) => r.id)).toEqual([7])
    expect(findInQueue(state, 'angel кино')).toEqual([])
  })
})
