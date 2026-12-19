import { describe, it, expect } from 'vitest'
import { parseLrc, lineAt } from './lrc'

describe('parseLrc', () => {
  it('reads time tags in hundredths, tenths and thousandths', () => {
    expect(parseLrc('[00:12.00]one\n[00:16.5]two\n[01:02.250]three')).toEqual([
      { time: 12, text: 'one' },
      { time: 16.5, text: 'two' },
      { time: 62.25, text: 'three' },
    ])
  })

  it('repeats a line for every time tag and sorts by time', () => {
    expect(parseLrc('[00:30.00][00:10.00]chorus\n[00:20.00]verse')).toEqual([
      { time: 10, text: 'chorus' },
      { time: 20, text: 'verse' },
      { time: 30, text: 'chorus' },
    ])
  })

  it('skips headers and untimed lines, keeps empty timed lines', () => {
    expect(parseLrc('[ar:Someone]\n[ti:Song]\nno tag\n[00:05.00]\n[00:06.00]word')).toEqual([
      { time: 5, text: '' },
      { time: 6, text: 'word' },
    ])
  })

  it('applies the offset header', () => {
    expect(parseLrc('[offset:+500]\n[00:10.00]a\n[00:00.20]b')).toEqual([
      { time: 0, text: 'b' },
      { time: 9.5, text: 'a' },
    ])
    expect(parseLrc('[offset:-1000]\r\n[00:10.00]a')).toEqual([{ time: 11, text: 'a' }])
  })

  it('accepts a colon before the fraction', () => {
    expect(parseLrc('[00:01:50]x')).toEqual([{ time: 1.5, text: 'x' }])
  })
})

describe('lineAt', () => {
  const lines = parseLrc('[00:10.00]a\n[00:20.00]b\n[00:30.00]c')

  it('finds the line being sung', () => {
    expect(lineAt(lines, 0)).toBe(-1)
    expect(lineAt(lines, 10)).toBe(0)
    expect(lineAt(lines, 19.9)).toBe(0)
    expect(lineAt(lines, 25)).toBe(1)
    expect(lineAt(lines, 999)).toBe(2)
    expect(lineAt([], 5)).toBe(-1)
  })
})
