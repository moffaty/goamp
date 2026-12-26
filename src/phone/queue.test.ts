import { describe, expect, it } from 'vitest'
import { orderMoved, orderWithNext } from './queue'

describe('orderWithNext', () => {
  it('puts the song right after the current one', () => {
    expect(orderWithNext([1, 2, 3, 4], 2, 4)).toEqual([1, 2, 4, 3])
    expect(orderWithNext([1, 2, 3, 4], 3, 1)).toEqual([2, 3, 1, 4])
  })
  it('starts the queue when nothing is current and leaves the current one alone', () => {
    expect(orderWithNext([1, 2, 3], null, 3)).toEqual([3, 1, 2])
    expect(orderWithNext([1, 2, 3], 2, 2)).toEqual([1, 2, 3])
  })
})

describe('orderMoved', () => {
  it('swaps with the neighbour and stops at the ends', () => {
    expect(orderMoved([1, 2, 3], 2, -1)).toEqual([2, 1, 3])
    expect(orderMoved([1, 2, 3], 3, 1)).toEqual([1, 2, 3])
  })
})
