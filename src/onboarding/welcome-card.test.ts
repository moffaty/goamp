import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  WELCOME_ID, WELCOME_KEY, MAX_PICKS, dismissWelcome, isWelcomed, placeBeside,
  shouldShowWelcome, showWelcomeCard, type WelcomeActions,
} from './welcome-card'

function makeActions(over: Partial<WelcomeActions> = {}): WelcomeActions {
  return {
    search: vi.fn(),
    startRadio: vi.fn(async () => {}),
    openFolder: vi.fn(),
    ...over,
  }
}

const card = () => document.getElementById(WELCOME_ID)
const q = <T extends Element>(sel: string) => card()!.querySelector<T>(sel)!
const genreBtn = (g: string) => q<HTMLButtonElement>(`[data-genre="${g}"]`)
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
})

describe('shouldShowWelcome', () => {
  it('shows on a fresh start with only the placeholder row', () => {
    expect(shouldShowWelcome(['data:audio/wav;base64,AAAA'])).toBe(true)
    expect(shouldShowWelcome([])).toBe(true)
  })

  it('does not show when the playlist holds real tracks', () => {
    expect(shouldShowWelcome(['data:audio/wav;base64,AAAA', 'goampaudio://localhost/abc'])).toBe(false)
  })

  it('does not show once dismissed', () => {
    dismissWelcome()
    expect(shouldShowWelcome([])).toBe(false)
  })
})

describe('welcome card', () => {
  it('renders search, the styles, one primary button and the folder link', () => {
    showWelcomeCard(makeActions())
    expect(card()).not.toBeNull()
    expect(q('input').getAttribute('placeholder')).toMatch(/artist/i)
    expect(card()!.querySelectorAll('[data-genre]').length).toBeGreaterThanOrEqual(5)
    expect(card()!.querySelectorAll('.gr-btn--primary').length).toBe(1)
    expect(q(`#${WELCOME_ID}-radio`).textContent).toBe('Start radio for my taste')
    expect(q(`#${WELCOME_ID}-folder`).textContent).toContain('Ctrl+O')
  })

  it('keeps the copy calm: no exclamation marks', () => {
    showWelcomeCard(makeActions())
    expect(card()!.textContent).not.toContain('!')
  })

  it('explains the L / D / N rating keys', () => {
    showWelcomeCard(makeActions())
    const text = card()!.textContent!
    expect(text).toContain('L (like)')
    expect(text).toContain('D (dislike)')
    expect(text).toContain('N (no opinion)')
  })

  it('renders only once', () => {
    showWelcomeCard(makeActions())
    expect(showWelcomeCard(makeActions())).toBeNull()
    expect(document.querySelectorAll(`#${WELCOME_ID}`).length).toBe(1)
  })

  it('does not render after it was dismissed', () => {
    dismissWelcome()
    expect(showWelcomeCard(makeActions())).toBeNull()
    expect(card()).toBeNull()
  })

  it('the close button dismisses for good', () => {
    showWelcomeCard(makeActions())
    q<HTMLButtonElement>(`#${WELCOME_ID}-close`).click()
    expect(card()).toBeNull()
    expect(localStorage.getItem(WELCOME_KEY)).toBe('1')
    expect(isWelcomed()).toBe(true)
  })

  it('submitting a query hands it to search and dismisses', () => {
    const actions = makeActions()
    showWelcomeCard(actions)
    q<HTMLInputElement>('input').value = '  Boards of Canada '
    q<HTMLFormElement>('form').requestSubmit()
    expect(actions.search).toHaveBeenCalledWith('Boards of Canada')
    expect(card()).toBeNull()
    expect(isWelcomed()).toBe(true)
  })

  it('an empty query does nothing', () => {
    const actions = makeActions()
    showWelcomeCard(actions)
    q<HTMLFormElement>('form').requestSubmit()
    expect(actions.search).not.toHaveBeenCalled()
    expect(card()).not.toBeNull()
  })

  it('styles toggle on and off', () => {
    showWelcomeCard(makeActions())
    const b = genreBtn('Jazz')
    b.click()
    expect(b.getAttribute('aria-pressed')).toBe('true')
    expect(b.classList.contains('is-on')).toBe(true)
    b.click()
    expect(b.getAttribute('aria-pressed')).toBe('false')
  })

  it(`caps the picks at ${MAX_PICKS}`, () => {
    showWelcomeCard(makeActions())
    const all = [...card()!.querySelectorAll<HTMLButtonElement>('[data-genre]')]
    all.forEach((b) => b.click())
    expect(card()!.querySelectorAll('[aria-pressed="true"]').length).toBe(MAX_PICKS)
  })

  it('starts the radio with the picked styles, then dismisses', async () => {
    const actions = makeActions()
    showWelcomeCard(actions)
    genreBtn('Jazz').click()
    genreBtn('Ambient').click()
    q<HTMLButtonElement>(`#${WELCOME_ID}-radio`).click()
    await flush()
    expect(actions.startRadio).toHaveBeenCalledWith(['Jazz', 'Ambient'])
    expect(card()).toBeNull()
    expect(isWelcomed()).toBe(true)
  })

  it('uses a typed artist as the seed when no style is picked', async () => {
    const actions = makeActions()
    showWelcomeCard(actions)
    q<HTMLInputElement>('input').value = 'Daft Punk'
    q<HTMLButtonElement>(`#${WELCOME_ID}-radio`).click()
    await flush()
    expect(actions.startRadio).toHaveBeenCalledWith(['Daft Punk'])
  })

  it('asks for a pick when there is no seed at all', async () => {
    const actions = makeActions()
    showWelcomeCard(actions)
    q<HTMLButtonElement>(`#${WELCOME_ID}-radio`).click()
    await flush()
    expect(actions.startRadio).not.toHaveBeenCalled()
    expect(q(`#${WELCOME_ID}-msg`).textContent).toMatch(/pick at least one/i)
    expect(card()).not.toBeNull()
  })

  it('stays open and shows the error when the radio cannot start', async () => {
    const actions = makeActions({ startRadio: vi.fn(async () => { throw new Error('Search is not reachable') }) })
    showWelcomeCard(actions)
    genreBtn('Rock').click()
    const btn = q<HTMLButtonElement>(`#${WELCOME_ID}-radio`)
    btn.click()
    await flush()
    expect(card()).not.toBeNull()
    expect(isWelcomed()).toBe(false)
    expect(q(`#${WELCOME_ID}-msg`).textContent).toBe('Search is not reachable')
    expect(btn.disabled).toBe(false)
  })

  it('the folder link opens a folder and dismisses', () => {
    const actions = makeActions()
    showWelcomeCard(actions)
    q<HTMLButtonElement>(`#${WELCOME_ID}-folder`).click()
    expect(actions.openFolder).toHaveBeenCalled()
    expect(card()).toBeNull()
  })
})

describe('placeBeside', () => {
  function anchor(rect: Partial<DOMRect>): Element {
    const el = document.createElement('div')
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {}, ...rect }) as DOMRect
    return el
  }

  it('sits to the right of the player when there is room', () => {
    const panel = document.createElement('div')
    placeBeside(panel, [anchor({ left: 10, right: 285, top: 20, width: 275, height: 116 })])
    expect(panel.style.left).toBe('297px')
    expect(panel.style.top).toBe('20px')
  })

  it('falls back to the left when the right has no room', () => {
    const panel = document.createElement('div')
    const w = window.innerWidth
    placeBeside(panel, [anchor({ left: w - 300, right: w - 10, top: 40, width: 290, height: 116 })])
    expect(panel.style.left).toBe(`${w - 300 - 12 - 320}px`)
  })

  it('goes under the main window when neither side has room', () => {
    const panel = document.createElement('div')
    const w = window.innerWidth
    placeBeside(panel, [anchor({ left: 0, right: w, top: 0, bottom: 116, width: w, height: 116 })])
    expect(panel.style.top).toBe('122px')
    expect(panel.style.maxHeight).not.toBe('')
  })

  it('leaves the default spot when no anchor is visible', () => {
    const panel = document.createElement('div')
    placeBeside(panel, [anchor({})])
    expect(panel.style.left).toBe('')
  })
})
