import { beforeEach, describe, expect, it, vi } from 'vitest'
import { learned, mayShow, offerHint, setHintsOn, hintsOn, showTour } from './hints'
import { closeCard, isCardOpen } from './hint-card'

const card = () => document.getElementById('goamp-hint')
const press = (label: string) => [...card()!.querySelectorAll('button')].find((b) => b.textContent === label)!.click()

beforeEach(() => {
  closeCard()
  localStorage.clear()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('mayShow', () => {
  it('keeps to one hint a day and two in all', () => {
    expect(mayShow({}, 'space', '2026-01-02')).toBe(true)
    expect(mayShow({ last: '2026-01-02' }, 'space', '2026-01-02')).toBe(false)
    expect(mayShow({ shown: { space: 2 } }, 'space', '2026-01-02')).toBe(false)
  })
  it('stays quiet on the first day, when switched off and once learned', () => {
    expect(mayShow({ first: '2026-01-02' }, 'like', '2026-01-02')).toBe(false)
    expect(mayShow({ off: true }, 'like', '2026-01-02')).toBe(false)
    expect(mayShow({ done: { like: true } }, 'like', '2026-01-02')).toBe(false)
  })
})

describe('offerHint', () => {
  it('shows a hint once a day', () => {
    expect(offerHint('space', { text: 'one' })).toBe(true)
    expect(card()!.textContent).toContain('one')
    press('Got it')
    expect(offerHint('queue', { text: 'two' })).toBe(false)
  })
  it('does not come over an open window', () => {
    const win = document.createElement('div')
    win.className = 'gr-panel'
    win.getClientRects = () => [{}] as unknown as DOMRectList
    document.body.append(win)
    expect(offerHint('space', { text: 'one' })).toBe(false)
  })
  it('can be switched off from the hint itself', () => {
    offerHint('space', { text: 'one' })
    press('No more hints')
    expect(hintsOn()).toBe(false)
    setHintsOn(true)
    expect(hintsOn()).toBe(true)
  })
  it('does not teach what is known', () => {
    learned('space')
    expect(offerHint('space', { text: 'one' })).toBe(false)
  })
  it('goes away by itself', () => {
    vi.useFakeTimers()
    offerHint('space', { text: 'one' })
    vi.advanceTimersByTime(12_500)
    expect(isCardOpen()).toBe(false)
  })
})

it('the tour goes step by step and can be left', () => {
  showTour()
  expect(card()!.textContent).toContain('1 of 4')
  press('Next step')
  expect(card()!.textContent).toContain('2 of 4')
  press('Finish')
  expect(isCardOpen()).toBe(false)
})
