import { describe, expect, it } from 'vitest'
import { mainColor, parseColor } from './bars'

describe('parseColor', () => {
  it('reads what the browser gives', () => {
    expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3])
    expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3])
    expect(parseColor('#0a10ff')).toEqual([10, 16, 255])
    expect(parseColor('transparent')).toBeNull()
  })
})

describe('mainColor', () => {
  const px = (n: number, r: number, g: number, b: number) => Array.from({ length: n }, () => [r, g, b, 255]).flat()

  it('is what most of the picture has, not the average of everything', () => {
    expect(mainColor([...px(3, 0, 0, 0), ...px(5, 192, 192, 0)])).toEqual([192, 192, 0])
  })

  it('counts close shades together', () => {
    expect(mainColor([...px(3, 0, 0, 0), ...px(2, 40, 40, 60), ...px(2, 44, 44, 62)])).toEqual([42, 42, 61])
  })

  it('is black only when there is hardly anything else', () => {
    expect(mainColor([...px(6, 4, 4, 8), ...px(2, 20, 40, 90)])).toEqual([20, 40, 90])
    expect(mainColor([...px(20, 4, 4, 8), ...px(2, 20, 40, 90)])).toEqual([4, 4, 8])
  })

  it('is black for nothing', () => {
    expect(mainColor([])).toEqual([0, 0, 0])
  })
})
