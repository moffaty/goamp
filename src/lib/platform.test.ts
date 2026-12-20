import { describe, it, expect, afterEach } from 'vitest'
import { detectMobile, isMobile, setMobileForTests } from './platform'

const desktop = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', width: 1280, coarsePointer: false, override: null }

describe('detectMobile', () => {
  it('is off on a desktop', () => {
    expect(detectMobile(desktop)).toBe(false)
  })

  it('is on inside the Android app, whatever the width', () => {
    expect(
      detectMobile({ ...desktop, userAgent: 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit', width: 900 }),
    ).toBe(true)
  })

  it('is on for a narrow touch screen in a browser', () => {
    expect(detectMobile({ ...desktop, width: 412, coarsePointer: true })).toBe(true)
  })

  it('is off for a narrow desktop window with a mouse', () => {
    expect(detectMobile({ ...desktop, width: 412 })).toBe(false)
  })

  it('is off for a wide touch screen (a tablet or touch laptop)', () => {
    expect(detectMobile({ ...desktop, width: 1024, coarsePointer: true })).toBe(false)
  })

  it('follows the goamp_mobile override either way', () => {
    expect(detectMobile({ ...desktop, override: '1' })).toBe(true)
    expect(detectMobile({ ...desktop, width: 412, coarsePointer: true, override: '0' })).toBe(false)
  })
})

describe('isMobile', () => {
  afterEach(() => setMobileForTests(null))

  it('is off in the jsdom test environment', () => {
    expect(isMobile()).toBe(false)
  })

  it('can be forced for tests', () => {
    setMobileForTests(true)
    expect(isMobile()).toBe(true)
  })
})
