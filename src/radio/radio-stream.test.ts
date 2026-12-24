import { describe, it, expect } from 'vitest'
import { liveJump, mseType } from './radio-stream'

const ranges = (...r: [number, number][]) => ({ length: r.length, start: (i: number) => r[i]![0], end: (i: number) => r[i]![1] })

describe('liveJump', () => {
  it('goes on live after a long pause, and after Stop when the start is freed', () => {
    expect(liveJump(10, ranges([0, 100]))).toBe(98)
    expect(liveJump(0, ranges([90, 100]))).toBe(98)
  })
  it('leaves playback alone when it is live already', () => {
    expect(liveJump(95, ranges([0, 100]))).toBeNull()
    expect(liveJump(0, ranges())).toBeNull()
  })
})

it('uses the plain address where there is no MediaSource', () => {
  expect(mseType('audio/mpeg')).toBeNull()
})
