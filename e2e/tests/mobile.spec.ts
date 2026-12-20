import type { CDPSession, Page } from '@playwright/test'
import { test, expect } from '../fixtures/network-lockdown'

// Mobile mode (openspec android-app): the phone layout, GOAMP windows one at
// a time with back, and touch input, in a 412×915 touch viewport at the
// device pixel ratio of a 1080 px phone. Touches go through CDP, so the page
// gets real touch events (and Chrome's own tap handling), as on a phone.
test.use({
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  hasTouch: true,
  isMobile: true,
})

class Finger {
  constructor(private readonly cdp: CDPSession) {}
  static async on(page: Page) {
    return new Finger(await page.context().newCDPSession(page))
  }
  down(x: number, y: number) {
    return this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  }
  move(x: number, y: number) {
    return this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
  }
  up() {
    return this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  async drag(from: [number, number], to: [number, number], steps = 10) {
    await this.down(...from)
    for (let i = 1; i <= steps; i++) {
      await this.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps)
    }
    await this.up()
  }
  async longPress(x: number, y: number, ms = 700) {
    await this.down(x, y)
    await new Promise((r) => setTimeout(r, ms))
    await this.up()
  }
  tap(x: number, y: number) {
    return this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }).then(() => this.up())
  }
}

async function center(page: Page, selector: string): Promise<[number, number]> {
  const box = await page.locator(selector).first().boundingBox()
  if (!box) throw new Error(`${selector} has no box`)
  return [box.x + box.width / 2, box.y + box.height / 2]
}

async function openPlayer(page: Page, { eqOpen = false, welcomed = true } = {}) {
  // The first-run welcome window would cover the player (welcome.spec.ts
  // covers it); these tests start from a player already seen once.
  if (welcomed) await page.addInitScript(() => localStorage.setItem('goamp:welcomed', '1'))
  if (eqOpen) await page.addInitScript(() => localStorage.setItem('goamp-eq-open', '1'))
  // The first spec may wait for Vite's cold start.
  await page.goto('/', { timeout: 120_000 })
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('html')).toHaveClass(/goamp-mobile/)
}

async function openMenu(page: Page, finger: Finger) {
  // The song title area of the main window.
  const main = (await page.locator('#main-window').boundingBox())!
  await finger.longPress(main.x + main.width * 0.6, main.y + main.height * 0.25)
  const menu = page.locator('#goamp-context-menu')
  await expect(menu).toBeVisible()
  return menu
}

test('the player stack spans the phone width with whole pixels and no overlap', async ({ page }) => {
  await openPlayer(page, { eqOpen: true })
  const main = (await page.locator('#main-window').boundingBox())!
  const eq = (await page.locator('#equalizer-window').boundingBox())!
  const pl = (await page.locator('#playlist-window').boundingBox())!

  // 3 device px per skin pixel: 275 * 3 / 2.625 CSS px. One more whole
  // factor (4) would not fit 412 CSS px.
  expect(main.width).toBeCloseTo((275 * 3) / 2.625, 0)
  expect(main.width).toBeLessThanOrEqual(412)
  expect((275 * 4) / 2.625).toBeGreaterThan(412)
  // Centred across, inside the screen.
  expect(main.x).toBeGreaterThanOrEqual(0)
  expect(Math.abs(main.x + main.width / 2 - 206)).toBeLessThan(2)

  // Stacked: each window starts where the one above ends.
  for (const [upper, lower] of [
    [main, eq],
    [eq, pl],
  ]) {
    expect(lower.y).toBeGreaterThanOrEqual(upper.y + upper.height - 1)
    expect(Math.abs(lower.x - main.x)).toBeLessThan(1)
  }
  // The playlist fills the screen without running off it.
  expect(pl.y + pl.height).toBeLessThanOrEqual(915 + 1)
  expect(pl.y + pl.height).toBeGreaterThan(915 - 30 * (3 / 2.625))
  await page.screenshot({ path: 'e2e/artifacts/mobile-layout.png' })
})

test('dragging a window frame does not move the window', async ({ page }) => {
  await openPlayer(page)
  const finger = await Finger.on(page)
  const before = (await page.locator('#main-window').boundingBox())!
  const [x, y] = await center(page, '#main-window #title-bar')
  await finger.drag([x - 60, y], [x - 60, y + 200])
  const after = (await page.locator('#main-window').boundingBox())!
  expect(after.x).toBeCloseTo(before.x, 0)
  expect(after.y).toBeCloseTo(before.y, 0)
})

test('a long press opens the GOAMP menu without desktop-only items', async ({ page }) => {
  await openPlayer(page)
  const finger = await Finger.on(page)
  const menu = await openMenu(page, finger)
  // Still open after the finger lifts (the lift sends no mousedown).
  await page.waitForTimeout(300)
  await expect(menu).toBeVisible()
  await expect(menu.getByText('Open Files', { exact: true })).toBeVisible()
  for (const hidden of ['Open Folder', 'On-Top', 'To-Bottom', 'Audio Devices']) {
    await expect(menu.getByText(hidden, { exact: true })).toHaveCount(0)
  }
})

test('touch drags move the volume, balance and equalizer sliders', async ({ page }) => {
  await openPlayer(page, { eqOpen: true })
  const finger = await Finger.on(page)
  const value = (sel: string) => page.locator(sel).evaluate((el) => Number((el as HTMLInputElement).value))

  const vol = (await page.locator('#volume input').boundingBox())!
  await finger.drag([vol.x + vol.width / 2, vol.y + vol.height / 2], [vol.x + 1, vol.y + vol.height / 2])
  expect(await value('#volume input')).toBeLessThan(10)

  const bal = (await page.locator('#balance').boundingBox())!
  await finger.drag([bal.x + bal.width / 2, bal.y + bal.height / 2], [bal.x + bal.width - 1, bal.y + bal.height / 2])
  expect(await value('#balance')).toBeGreaterThan(50)

  const handle = page.locator('#band-60 .slider-handle')
  const before = (await handle.boundingBox())!
  const band = (await page.locator('#band-60').boundingBox())!
  await finger.drag([before.x + before.width / 2, before.y + before.height / 2], [before.x + before.width / 2, band.y + 2])
  const after = (await handle.boundingBox())!
  expect(after.y).toBeLessThan(before.y - 10)
})

test('local files open from the picker, play, and seek by touch', async ({ page }) => {
  await openPlayer(page)
  const finger = await Finger.on(page)
  const menu = await openMenu(page, finger)
  await menu.getByText('Open Files', { exact: true }).click()

  await expect(page.locator('#playlist-window').getByText(/fixtures/)).toBeVisible({ timeout: 10_000 })
  await page.locator('#play').tap()
  const position = () => page.locator('#position').evaluate((el) => Number((el as HTMLInputElement).value))
  await expect.poll(position, { timeout: 10_000 }).toBeGreaterThan(0)

  const pos = (await page.locator('#position').boundingBox())!
  const y = pos.y + pos.height / 2
  await finger.drag([pos.x + 4, y], [pos.x + pos.width * 0.8, y])
  await expect.poll(position, { timeout: 5_000 }).toBeGreaterThan(60)
})

test('a vertical drag scrolls the playlist', async ({ page }) => {
  await openPlayer(page)
  await page.evaluate(() => {
    ;(window as unknown as { __E2E_OPEN_RESULT__: string[] }).__E2E_OPEN_RESULT__ = Array.from(
      { length: 80 },
      (_, i) => `content://media/Track%20${String(i + 1).padStart(2, '0')}.wav`,
    )
  })
  const finger = await Finger.on(page)
  const menu = await openMenu(page, finger)
  await menu.getByText('Open Files', { exact: true }).click()
  const firstRow = page.locator('#playlist-window .playlist-track-titles .track-cell').first()
  await expect(firstRow).toHaveText(/^\s*1\. Track 01/, { timeout: 10_000 })

  const tracks = (await page.locator('#playlist-window .playlist-tracks').boundingBox())!
  const x = tracks.x + tracks.width / 2
  await finger.drag([x, tracks.y + tracks.height - 10], [x, tracks.y + 10], 20)
  await expect(firstRow).not.toHaveText(/^\s*1\. /)
  // The touched track stayed where it was: the list scrolled, not reordered.
  await expect(page.locator('#playlist-window .track-cell', { hasText: /^\s*1\. Track 01/ })).toHaveCount(0)
})

test('GOAMP windows open full width one at a time and back closes the top one', async ({ page }) => {
  await openPlayer(page)
  const finger = await Finger.on(page)

  // Tapped with a finger, as on a phone: the tap right after the long press
  // must reach the menu.
  const radioItem = (await openMenu(page, finger)).getByText('Internet Radio', { exact: true })
  await finger.tap(...(await center(page, '#goamp-context-menu [role^=menuitem]:has-text("Internet Radio")')))
  await expect(radioItem).toBeHidden()
  const radio = page.locator('#radio-panel-overlay')
  await expect(radio).toBeVisible()
  // Full width although it is 480 skin px wide on desktop (wider than the
  // screen): the close button stays on screen.
  const radioBox = (await radio.boundingBox())!
  expect(radioBox.x + radioBox.width).toBeLessThanOrEqual(412 + 1)
  await expect(radio.locator('.gen-close')).toBeInViewport()
  // The radio window now covers the player; open search over it from the
  // keyboard, as a window's own link to another window would.
  await page.keyboard.press('Control+y')
  const search = page.locator('#yt-search-overlay')
  await expect(search).toBeVisible()

  const box = (await search.boundingBox())!
  expect(box.x).toBeLessThanOrEqual(1)
  expect(box.width).toBeGreaterThan(410)
  // The radio window is still open, under the search window.
  await expect(radio).toBeHidden()

  const back = () => page.evaluate(() => (window as unknown as { __E2E_BACK__: () => boolean }).__E2E_BACK__())
  expect(await back()).toBe(true)
  await expect(search).toBeHidden()
  await expect(radio).toBeVisible()
  expect(await back()).toBe(true)
  await expect(radio).toBeHidden()
  // Nothing open: back is left to Android, which backgrounds the app.
  expect(await back()).toBe(false)
  await expect(page.locator('#main-window')).toBeVisible()
})
