import { describe, expect, it } from 'vitest'
import { parseColor } from './bars'

describe('parseColor', () => {
  it('reads what the browser gives', () => {
    expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3])
    expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3])
    expect(parseColor('#0a10ff')).toEqual([10, 16, 255])
    expect(parseColor('transparent')).toBeNull()
  })
})
