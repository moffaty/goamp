import type { CDPSession, Page } from '@playwright/test'
import JSZip from 'jszip'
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

async function openPlayer(page: Page, { lang = 'en' } = {}) {
  await page.addInitScript((l) => {
    localStorage.setItem('goamp:welcomed', '1')
    localStorage.setItem('goamp:lang', l)
  }, lang)
  // The first spec may wait for Vite's cold start.
  await page.goto('/', { timeout: 120_000 })
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('#phone-tabs')).toBeVisible()
}

const tab = (page: Page, name: string) => page.locator('#phone-tabs').getByText(name, { exact: true })
const back = (page: Page) => page.evaluate(() => (window as unknown as { __E2E_BACK__: () => boolean }).__E2E_BACK__())
const rows = (page: Page) => page.locator('#phone-queue [data-id]')
const sheet = (page: Page) => page.locator('#goamp-sheet')

async function openTracks(page: Page, n: number) {
  await page.evaluate((count) => {
    ;(window as unknown as { __E2E_OPEN_RESULT__: string[] }).__E2E_OPEN_RESULT__ = Array.from(
      { length: count },
      (_, i) => `content://media/Track%20${String(i + 1).padStart(2, '0')}.wav`,
    )
  }, n)
  await tab(page, 'My music').tap()
  await page.locator('#pl-files-btn').tap()
  await tab(page, 'Player').tap()
  await expect(rows(page)).toHaveCount(n, { timeout: 10_000 })
}

test('the player fills the screen: display, big buttons, queue, tabs', async ({ page }) => {
  await openPlayer(page)
  const main = (await page.locator('#main-window').boundingBox())!
  expect(main.width).toBeGreaterThan(409)
  // GOAMP's header is over its title bar; the display starts under the header.
  const head = (await page.locator('#phone-head').boundingBox())!
  expect(head.y).toBe(0)
  expect(main.y + 14 * (main.height / 116)).toBeCloseTo(head.height, 0)
  let last = 0
  for (const id of ['phone-deck', 'phone-actions', 'phone-queue', 'phone-tabs']) {
    const box = (await page.locator(`#${id}`).boundingBox())!
    expect(box.y, id).toBeGreaterThanOrEqual(last - 1)
    last = box.y + box.height
  }
  expect(last).toBeLessThanOrEqual(916)
  // Everything meant for a finger is at least 44 px high.
  for (const b of await page.locator('#phone-deck button, #phone-actions button, #phone-tabs button').all()) {
    expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await expect(page.locator('#playlist-window, #equalizer-window')).toHaveCount(0)
  await page.screenshot({ path: 'e2e/artifacts/phone-player.png' })
  // The clock gets the color of the header, in the player and in windows.
  const bar = async () => ((await sent(page, 'set_bar_colors')).at(-1) as { top: string; bottom: string } | undefined)?.top
  await expect.poll(bar).toMatch(/^#(?!000000)/)
  const top = await bar()
  await tab(page, 'Search').tap()
  await expect(page.locator('#yt-search-overlay .goamp-phone-head')).toBeVisible()
  expect(await bar()).toBe(top)
})

test('a skin colors everything, stays readable and starts without the internet', async ({ page }) => {
  // Nearly black text on black, and blue on blue for the current song.
  const zip = new JSZip()
  zip.file('pledit.txt', '[Text]\nNormal=#102010\nCurrent=#0000F0\nNormalBG=#000000\nSelectedBG=#0000FF\nFont=Arial\n')
  const body = await zip.generateAsync({ type: 'nodebuffer' })
  let online = true
  let asked = 0
  await page.route('https://r2.webampskins.org/**', (route) => {
    asked++
    return online ? route.fulfill({ body, headers: { 'access-control-allow-origin': '*' } }) : route.abort()
  })
  await openPlayer(page)
  await openTracks(page, 2)
  await tab(page, 'More').tap()
  await page.locator('#phone-more').getByText('Skins', { exact: true }).tap()
  await page.locator('#skins-featured button').first().tap()
  await expect(page.locator('#skins-status')).toContainText('Winamp3 Classified')
  await tab(page, 'Player').tap()
  const contrast = (selector: string) => page.locator(selector).first().evaluate((e) => {
    const lum = (css: string) => {
      const c = css.match(/[\d.]+/g)!.slice(0, 3).map((v) => { const s = Number(v) / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
      return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
    }
    let under: Element | null = e
    while (under && /rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(under).backgroundColor)) under = under.parentElement
    const [a, b] = [lum(getComputedStyle(e).color), lum(getComputedStyle(under!).backgroundColor)].sort((x, y) => y - x)
    return (a! + 0.05) / (b! + 0.05)
  })
  await expect.poll(() => contrast('.phone-row.is-current')).toBeGreaterThanOrEqual(4.4)
  expect(await contrast('.phone-row:not(.is-current)')).toBeGreaterThanOrEqual(7)
  const color = await page.locator('#phone-tabs').evaluate((e) => getComputedStyle(e).color)
  await page.waitForTimeout(300) // the file is written to the disk after the skin is shown

  online = false
  const before = asked
  await page.reload()
  await expect(page.locator('#phone-tabs')).toBeVisible({ timeout: 15_000 })
  expect(await page.locator('#phone-tabs').evaluate((e) => getComputedStyle(e).color)).toBe(color)
  expect(asked).toBe(before)
})

test('a skin that cannot be downloaded says so and leaves the old one', async ({ page }) => {
  await page.route('https://r2.webampskins.org/**', (route) => route.abort())
  await openPlayer(page)
  await tab(page, 'More').tap()
  await page.locator('#phone-more').getByText('Skins', { exact: true }).tap()
  await page.locator('#skins-featured button').first().tap()
  await expect(page.locator('#skins-status')).toHaveClass(/error/)
  expect(await page.evaluate(() => localStorage.getItem('goamp:skin'))).toBeNull()
})

test('a long press opens the menu, and back closes only the menu', async ({ page }) => {
  await openPlayer(page)
  const finger = await Finger.on(page)
  const main = (await page.locator('#main-window').boundingBox())!
  await finger.longPress(main.x + main.width * 0.6, main.y + main.height * 0.25)
  await expect(sheet(page).getByText('Open Files', { exact: true })).toBeVisible()
  for (const hidden of ['Open Folder', 'Keyboard shortcuts', 'Quit GOAMP']) {
    await expect(sheet(page).getByText(hidden, { exact: true })).toHaveCount(0)
  }
  expect(await back(page)).toBe(true)
  await expect(sheet(page)).toHaveCount(0)
  expect(await back(page)).toBe(false)
})

test('files from the phone play, seek and pause with the big button', async ({ page }) => {
  await openPlayer(page)
  await openTracks(page, 3)
  const finger = await Finger.on(page)
  await rows(page).nth(1).tap()
  await expect(rows(page).nth(1)).toHaveClass(/is-current/)
  await expect(page.locator('#phone-deck [data-act="toggle"]')).toHaveAttribute('aria-label', 'Pause')
  const position = () => page.locator('#position').evaluate((el) => Number((el as HTMLInputElement).value))
  await expect.poll(position, { timeout: 10_000 }).toBeGreaterThan(0)
  const pos = (await page.locator('#position').boundingBox())!
  const y = pos.y + pos.height / 2
  await finger.drag([pos.x + 4, y], [pos.x + pos.width * 0.8, y])
  await expect.poll(position, { timeout: 5_000 }).toBeGreaterThan(60)
  await page.locator('#phone-deck [data-act="toggle"]').tap()
  await expect(page.locator('#phone-deck [data-act="toggle"]')).toHaveAttribute('aria-label', 'Play')
  await page.screenshot({ path: 'e2e/artifacts/phone-queue.png' })
})

test('the dots of a song move and remove it', async ({ page }) => {
  await openPlayer(page)
  await openTracks(page, 4)
  const names = () => rows(page).locator('.phone-row-text').allInnerTexts()
  await rows(page).nth(3).locator('.phone-dots').tap()
  await page.screenshot({ path: 'e2e/artifacts/phone-sheet.png' })
  await sheet(page).getByText('Play next').tap()
  await expect.poll(names).toEqual(['Track 01', 'Track 04', 'Track 02', 'Track 03'])
  await rows(page).nth(1).locator('.phone-dots').tap()
  await sheet(page).getByText('Remove from the queue').tap()
  await expect(rows(page)).toHaveCount(3)
})

test('the equalizer opens above the queue and takes touch', async ({ page }) => {
  await openPlayer(page)
  await page.locator('[data-do="eq"]').tap()
  const eq = page.locator('#equalizer-window')
  await expect(eq).toBeVisible()
  const actions = (await page.locator('#phone-actions').boundingBox())!
  // Its title bar is behind the buttons, its own controls are below them.
  await expect.poll(async () => Math.round((await eq.locator('#on').boundingBox())!.y - actions.y - actions.height)).toBeGreaterThanOrEqual(0)
  const box = (await eq.boundingBox())!
  expect((await page.locator('#phone-queue').boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height - 2)
  const finger = await Finger.on(page)
  const handle = page.locator('#band-60 .slider-handle')
  const before = (await handle.boundingBox())!
  const band = (await page.locator('#band-60').boundingBox())!
  await finger.drag([before.x + before.width / 2, before.y + before.height / 2], [before.x + before.width / 2, band.y + 2])
  expect((await handle.boundingBox())!.y).toBeLessThan(before.y - 10)
  await page.screenshot({ path: 'e2e/artifacts/phone-eq.png' })
})

test('each tab opens its window above the small player, and back returns', async ({ page }) => {
  await openPlayer(page)
  for (const [name, id] of [['Search', 'yt-search-overlay'], ['My music', 'playlist-panel-overlay'], ['Radio', 'radio-panel-overlay'], ['More', 'phone-more']]) {
    await tab(page, name).tap()
    const win = page.locator(`#${id}`)
    await expect(win).toBeVisible()
    await expect(page.locator('#phone-tabs [aria-current]')).toHaveText(name)
    await page.waitForTimeout(250)
    const box = (await win.boundingBox())!
    const mini = (await page.locator('#phone-mini').boundingBox())!
    expect(box.width).toBeGreaterThan(409)
    expect(Math.abs(box.y + box.height - mini.y), name).toBeLessThan(4)
    await page.screenshot({ path: `e2e/artifacts/phone-${id}.png` })
  }
  // Settings open over More; back leads to More, then to the player.
  await page.locator('#phone-more').getByText('Settings').tap()
  await expect(page.locator('#settings-window')).toBeVisible()
  await page.screenshot({ path: 'e2e/artifacts/phone-settings.png' })
  expect(await back(page)).toBe(true)
  await expect(page.locator('#phone-more')).toBeVisible()
  expect(await back(page)).toBe(true)
  await expect(page.locator('#phone-queue')).toBeVisible()
  await expect(page.locator('#phone-tabs [aria-current]')).toHaveText('Player')
  expect(await back(page)).toBe(false)
})

test('a playlist opens on its own screen and back returns to the list', async ({ page }) => {
  await openPlayer(page)
  await tab(page, 'My music').tap()
  const list = page.locator('#pl-list .gr-row')
  await expect(list.first()).toBeVisible()
  await list.first().tap()
  await expect(page.locator('#pl-tracks')).toBeVisible()
  await expect(page.locator('#pl-list')).toBeHidden()
  await page.screenshot({ path: 'e2e/artifacts/phone-playlist.png' })
  expect(await back(page)).toBe(true)
  await expect(page.locator('#pl-list')).toBeVisible()
  await expect(page.locator('#playlist-panel-overlay')).toBeVisible()
})

test('no screen of the phone tells to press a key', async ({ page }) => {
  await openPlayer(page)
  const seen: string[] = []
  const read = async () => seen.push(await page.locator('body').innerText())
  await read()
  for (const name of ['Search', 'My music', 'Radio', 'More']) {
    await tab(page, name).tap()
    await page.waitForTimeout(300)
    await read()
  }
  expect(seen.join('\n')).not.toMatch(/\bCtrl\b|\bEsc\b|\bEnter\b|\bF1\b/)
})

test('the first run fills the screen, then a card shows the tabs', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const taste = page.locator('#goamp-welcome')
  await expect(taste.locator('.tw-tile').first()).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('#phone-tabs')).toBeHidden()
  await page.screenshot({ path: 'e2e/artifacts/phone-first.png' })
  await taste.locator('[data-s="genres"] .tw-tile').nth(1).tap()
  await taste.getByRole('button', { name: 'To the artists' }).tap()
  await expect(taste.locator('[data-s="picker"] .tw-tile').first()).toBeVisible()
  await page.waitForTimeout(300)
  expect(await back(page)).toBe(true)
  await expect(taste.locator('[data-s="genres"] .tw-tile').first()).toBeVisible()
  await taste.locator('[data-s="genres"]').getByRole('button', { name: 'Skip' }).tap()
  const card = page.locator('#goamp-hint')
  await expect(card).toContainText('Everything is down here')
  await page.screenshot({ path: 'e2e/artifacts/phone-hint.png' })
  await card.getByRole('button', { name: 'Got it' }).tap()
  await expect(page.locator('#phone-tabs')).toBeVisible()
})

for (const [width, height] of [[360, 640], [412, 915]]) {
  test(`Russian labels fit at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openPlayer(page, { lang: 'ru' })
    const cut = await page.locator('#phone-tabs span, #phone-actions span').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
    expect(cut).toEqual([])
    await page.screenshot({ path: `e2e/artifacts/phone-ru-${width}.png` })
  })
}

const emit = (page: Page, payload: unknown) =>
  page.evaluate((p) => (window as unknown as { __E2E_EMIT__: (e: string, p: unknown) => void }).__E2E_EMIT__('remote', p), payload)
const sent = (page: Page, command: string) =>
  page.evaluate((c) => (window as unknown as { __E2E_CALLS__: { command: string; args?: any }[] }).__E2E_CALLS__.filter((x) => x.command === c).map((x) => x.args), command)

test('a computer in the network is offered, allowed by a number, and controlled', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as any).__E2E_OVERRIDES__ = { remote_find: [{ id: 'aa', name: 'MAIN-PC', host: '192.168.1.5', port: 47474 }] }
  })
  await openPlayer(page)
  await expect(sheet(page)).toContainText('GOAMP is open on MAIN-PC', { timeout: 10_000 })
  await page.screenshot({ path: 'e2e/artifacts/remote-offer.png' })
  await sheet(page).getByText('Control MAIN-PC').tap()
  const pane = page.locator('#phone-remote')
  await emit(page, { t: 'code', code: '482913' })
  await expect(pane).toContainText('482 913')
  await page.screenshot({ path: 'e2e/artifacts/remote-code.png' })
  await emit(page, { t: 'connected', id: 'aa', name: 'MAIN-PC' })
  await emit(page, { t: 'queue', items: [{ id: 4, title: 'Portishead - Roads' }, { id: 5, title: 'Massive Attack - Angel' }] })
  await emit(page, { t: 'state', title: 'Roads', artist: 'Portishead', length: 300, position: 61, playing: true, volume: 40, shuffle: false, repeat: false, current: 4 })
  await expect(pane.locator('.remote-title')).toHaveText('Roads')
  await expect(pane.locator('.is-current')).toContainText('Roads')
  await page.screenshot({ path: 'e2e/artifacts/remote-on.png' })
  await pane.getByRole('button', { name: 'Pause' }).tap()
  await pane.getByText('Massive Attack - Angel').tap()
  expect(await sent(page, 'remote_send')).toEqual([{ cmd: { c: 'pause' } }, { cmd: { c: 'item', v: 5 } }])
  // A lost connection comes back by itself; the phone does not start to play.
  await emit(page, { t: 'closed', why: 'lost' })
  await expect(pane).toContainText('Lost connection to MAIN-PC')
  await expect.poll(async () => (await sent(page, 'remote_connect')).length, { timeout: 5_000 }).toBe(2)
  await pane.getByRole('button', { name: 'Disconnect' }).tap()
  await expect(pane).toHaveCount(0)
  await expect(page.locator('#phone-queue')).toBeVisible()
})

test('the computer\'s queue moves to the phone, files are looked up', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as any).__E2E_OVERRIDES__ = { remote_find: [{ id: 'aa', name: 'MAIN-PC', host: '192.168.1.5', port: 47474 }] }
  })
  await openPlayer(page)
  await sheet(page).getByText('Control MAIN-PC').tap({ timeout: 10_000 })
  const pane = page.locator('#phone-remote')
  await emit(page, { t: 'connected', id: 'aa', name: 'MAIN-PC' })
  const entry = (id: number, name: string, source: string, source_id: string) => ({ id, title: `Band - ${name}`, name, artist: 'Band', length: 200, source, source_id })
  await emit(page, { t: 'queue', items: [entry(1, 'First', 'youtube', 'dQw4w9WgXcQ'), entry(2, 'Only a file', '', ''), entry(3, 'Third', 'youtube', 'aaaaaaaaaaa')] })
  await emit(page, { t: 'state', title: 'Third', artist: 'Band', length: 200, position: 61, playing: true, volume: 40, shuffle: false, repeat: false, current: 3 })
  await page.screenshot({ path: 'e2e/artifacts/remote-take.png' })
  await pane.getByRole('button', { name: 'Continue on this phone' }).tap()
  await expect(pane).toHaveCount(0, { timeout: 15_000 })
  expect(await sent(page, 'remote_send')).toEqual([{ cmd: { c: 'pause' } }])
  const list = page.locator('#phone-queue')
  await expect(list).toContainText('First')
  await expect(list.locator('.is-current')).toContainText('Third')
})

test('without a computer in the network nothing is offered, and More has the way', async ({ page }) => {
  await openPlayer(page)
  await page.waitForTimeout(3500)
  await expect(sheet(page)).toHaveCount(0)
  await tab(page, 'More').tap()
  await page.locator('#phone-more').getByText('Control a computer').tap()
  await expect(page.locator('#phone-computers')).toContainText('No computers found')
  await page.screenshot({ path: 'e2e/artifacts/remote-list.png' })
  await page.locator('#phone-computers input').fill('192.168.1.7')
  await page.locator('#phone-computers').getByRole('button', { name: 'Connect' }).tap()
  await emit(page, { t: 'closed', why: 'unreachable' })
  await expect(page.locator('#phone-remote')).toContainText('does not answer')
  await expect(page.locator('#phone-remote').getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('a second tap on the open tab keeps its window above the player', async ({ page }) => {
  await openPlayer(page)
  for (const [tab, id] of [['More', '#phone-more'], ['Search', '#yt-search-panel']] as const) {
    const button = page.locator('#phone-tabs button', { hasText: tab })
    await button.click()
    await button.click()
    if (id === '#phone-more') await expect(page.locator(id)).toBeVisible()
    await expect(page.locator('#phone-deck')).toBeHidden()
    await expect(button).toHaveAttribute('aria-current', 'page')
  }
})

test('settings on the phone show only what works there', async ({ page }) => {
  await openPlayer(page)
  await tab(page, 'More').tap()
  await page.locator('#phone-more .phone-row', { hasText: 'Settings' }).tap()
  const settings = page.locator('#settings-window')
  await settings.getByRole('tab', { name: 'Data' }).tap()
  await expect(settings.locator('#if-stats')).toBeVisible()
  await expect(settings.locator('#if-cache')).toBeVisible()
  for (const id of ['#if-remote', '#if-internet', '#if-share', '#if-shared', '#if-upload', '#if-onplay', '#if-taste', '#if-discord', '#if-log', '#if-remote-msg']) {
    await expect(settings.locator(id)).toBeHidden()
  }
  await settings.getByRole('tab', { name: 'Sound' }).tap()
  await expect(settings.locator('#ad-leveler')).toBeVisible()
  await expect(settings.locator('#ad-devices')).toHaveCount(0)
})
