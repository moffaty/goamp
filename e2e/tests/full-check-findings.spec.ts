import { expect, test, type Page } from '@playwright/test'

// What the full check of the built 0.1.3 found and the browser can show.

async function start(page: Page, overrides: Record<string, unknown> = {}) {
  await page.addInitScript((o) => {
    if (!('keepWelcome' in o)) localStorage.setItem('goamp:welcomed', '1')
    ;(window as any).__E2E_OVERRIDES__ = o
  }, overrides)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible()
}

test('Escape closes Welcome, Genres, Lyrics and the presets', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }) // with the falling code the first Escape skips that
  await start(page, { keepWelcome: true })
  await expect(page.locator('#goamp-welcome')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#goamp-welcome')).toHaveCount(0)
  // The card for newcomers follows, and takes one Escape for itself.
  await expect(page.locator('#goamp-hint')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#goamp-hint')).toHaveCount(0)
  for (const [keys, id] of [['Control+g', '#genre-panel-overlay'], ['Control+l', '#lyrics-panel'], ['Control+Shift+m', '#visualizer-panel']] as const) {
    await page.keyboard.press(keys)
    await expect(page.locator(id)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator(id)).toBeHidden()
  }
})

test('the visualizer opens beside the player, not over it', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+m')
  const milk = page.locator('#webamp .gen-window:not(.goamp-skin-window)')
  await expect(milk).toBeVisible()
  await expect.poll(async () => {
    const [m, p] = [(await milk.boundingBox())!, (await page.locator('#main-window').boundingBox())!]
    const apart = m.x >= p.x + p.width - 1 || m.x + m.width <= p.x + 1 || m.y >= p.y + p.height - 1 || m.y + m.height <= p.y + 1
    const touching = Math.abs(m.x - p.x - p.width) < 2 || Math.abs(m.x + m.width - p.x) < 2 || Math.abs(m.y + m.height - p.y) < 2
    return apart && touching
  }).toBe(true)
})

test('the Sound tab does not ask for the microphone by itself', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as any).__asked = 0
    navigator.mediaDevices.getUserMedia = async () => { (window as any).__asked++; throw new DOMException('no', 'NotAllowedError') }
  })
  await start(page)
  await page.keyboard.press('Control+d')
  await expect(page.locator('#ad-list')).toBeVisible()
  expect(await page.evaluate(() => (window as any).__asked)).toBe(0)
  await page.locator('#ad-list').click()
  await expect(page.locator('#ad-status')).toContainText('Without this permission')
  expect(await page.evaluate(() => (window as any).__asked)).toBe(1)
})

test('a window that grows does not cover the player with an error', async ({ page }) => {
  await start(page)
  for (const keys of ['Control+g', 'Control+i', 'Control+p', 'Control+e']) await page.keyboard.press(keys)
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' })))
  await expect(page.locator('#goamp-error-overlay')).toHaveCount(0)
})

test('a YouTube result goes into a playlist at once and says so', async ({ page }) => {
  await start(page, {
    list_playlists: [{ id: 'p1', name: 'Mine', track_count: 0, created_at: 0, updated_at: 0 }],
    search_youtube: [{ id: 'dQw4w9WgXcQ', title: 'A - Song', channel: 'A', duration: 200, thumbnail: '', source: 'youtube', webpage_url: '', genre: '' }],
  })
  await page.keyboard.press('Control+y')
  await page.locator('#yt-search-input').fill('song')
  await page.keyboard.press('Enter')
  await page.locator('.yt-result-row').first().click({ button: 'right' })
  await page.locator('#yt-ctx-menu').getByText('Add to playlist').hover()
  await page.locator('#yt-ctx-submenu').getByText('Mine').click()
  await expect(page.locator('#yt-search-status')).toContainText('Added to the playlist')
  const calls = await page.evaluate(() => (window as any).__E2E_CALLS__.map((c: any) => c.command))
  expect(calls).not.toContain('extract_audio')
})

/** The picture on the visualizer, read in the same frame it is drawn. */
const picture = (page: Page) => page.evaluate(() => new Promise<string>((done) => {
  const canvas = document.querySelector<HTMLCanvasElement>('#webamp .gen-window:not(.goamp-skin-window) canvas')!
  const small = document.createElement('canvas')
  small.width = small.height = 16
  const ctx = small.getContext('2d')!
  let best = ''
  let light = 0
  const until = performance.now() + 1500
  const look = () => {
    ctx.drawImage(canvas, 0, 0, 16, 16)
    const data = Array.from(ctx.getImageData(0, 0, 16, 16).data).filter((_, i) => i % 4 < 3)
    const sum = data.reduce((a, b) => a + b, 0)
    if (sum > light) { light = sum; best = data.join() }
    if (performance.now() < until) requestAnimationFrame(look)
    else done(best)
  }
  requestAnimationFrame(look)
}))

test('right click on the visualizer picks a preset, shown at once without music', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+m')
  const milk = page.locator('#webamp .gen-window:not(.goamp-skin-window)')
  await expect(milk.locator('canvas')).toBeVisible()
  await milk.locator('canvas').click({ button: 'right' })
  const menu = page.locator('#goamp-context-menu')
  await expect(menu.getByText('Switch presets automatically')).toBeVisible()
  await expect(menu.getByText('Internet Radio')).toHaveCount(0)
  await menu.getByText('Choose a preset…').click()

  const active = page.locator('.viz-preset-row.is-active')
  await expect(active).toHaveCount(1)
  await page.locator('#viz-search').fill('Flexi')
  const rows = page.locator('.viz-preset-row')
  await rows.first().click()
  await expect(rows.first()).toHaveClass(/is-active/)
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toHaveClass(/is-active/)
  // Not black, though nothing plays.
  await expect.poll(async () => (await picture(page)) !== '', { timeout: 15_000 }).toBe(true)

  // A picked preset stays: the automatic change is off.
  await milk.locator('canvas').click({ button: 'right' })
  await expect(menu.locator('[role=menuitemcheckbox]')).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')

  // Settings shows the same switch, with the interval.
  await page.keyboard.press('Control+,')
  const interval = page.locator('#if-presets')
  await expect(interval).toHaveValue('0')
  await interval.selectOption('10')
  const before = await page.evaluate(() => document.querySelector('.viz-preset-row.is-active')?.textContent)
  await page.locator('#viz-search').fill('')
  await expect.poll(() => page.evaluate(() => document.querySelector('.viz-preset-row.is-active')?.textContent), { timeout: 15_000 }).not.toBe(before)
})

test('a refused full screen puts the visualizer back into its window', async ({ page }) => {
  await page.addInitScript(() => { Element.prototype.requestFullscreen = () => new Promise(() => {}) })
  await start(page)
  await page.keyboard.press('Control+m')
  const canvas = page.locator('#webamp .gen-window:not(.goamp-skin-window) canvas')
  await expect(canvas).toBeVisible()
  const width = await canvas.getAttribute('width')
  // The big picture lasts a second: noted as it happens, a slow machine would look too late.
  await canvas.evaluate((el) => {
    const seen: { big: number; leaks: number } = ((window as any).__SEEN__ = { big: 0, leaks: 0 })
    const small = el.getAttribute('width')
    new MutationObserver(() => {
      if (el.getAttribute('width') === small) return
      seen.big++
      const win = document.querySelector('#webamp .gen-window:not(.goamp-skin-window)')!.getBoundingClientRect()
      if (document.elementsFromPoint(win.x + win.width / 2, win.bottom + 15).some((e) => e.tagName === 'CANVAS')) seen.leaks++
    }).observe(el, { attributes: true, attributeFilter: ['width'] })
  })
  await canvas.dblclick()
  // Not for a moment does the picture hang out of the window.
  await expect.poll(() => page.evaluate(() => (window as any).__SEEN__.big)).toBeGreaterThan(0)
  expect(await page.evaluate(() => (window as any).__SEEN__.leaks)).toBe(0)
  await expect(page.getByText('Full screen did not open')).toBeVisible()
  await expect(canvas).toHaveAttribute('width', width!)
})

test('double click opens the visualizer on the full screen, Escape brings it back', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+m')
  const canvas = page.locator('#webamp .gen-window:not(.goamp-skin-window) canvas')
  await expect(canvas).toBeVisible()
  const width = await canvas.getAttribute('width')
  await canvas.dblclick()
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await page.evaluate(() => document.exitFullscreen())
  await expect(canvas).toHaveAttribute('width', width!)
})

test('windows and the playlist are monospaced, and the skin font is one switch away', async ({ page }) => {
  await start(page)
  const font = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).fontFamily)
  await page.keyboard.press('Control+,')
  const box = page.locator('#if-mono')
  await expect(box).toBeChecked()
  expect(await font('#settings-window .gr-label')).toMatch(/monospace/)
  expect(await font('#playlist-window')).toMatch(/monospace/)
  await box.uncheck()
  expect(await font('#settings-window .gr-label')).not.toMatch(/monospace/)
  expect(await font('#playlist-window')).not.toMatch(/monospace/)
  await page.reload()
  await expect(page.locator('#main-window')).toBeVisible()
  expect(await font('#playlist-window')).not.toMatch(/monospace/)
})

test.describe('on Windows', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140' })
  test('full screen covers the taskbar and leaves the player where it was', async ({ page }) => {
    await start(page)
    const calls = () => page.evaluate(() => (window as any).__E2E_CALLS__.filter((c: any) => c.command === 'cover_taskbar').length)
    const place = () => page.locator('#main-window').boundingBox()
    await page.keyboard.press('Control+m')
    await page.waitForTimeout(500)
    const before = await place()
    await page.locator('#webamp .gen-window:not(.goamp-skin-window) canvas').dblclick()
    await expect.poll(calls).toBe(1)
    // The app's window is small for a moment on the way back.
    const size = page.viewportSize()!
    await page.evaluate(() => document.exitFullscreen())
    await page.setViewportSize({ width: 700, height: 420 })
    await page.setViewportSize(size)
    await expect.poll(place).toEqual(before)
    expect(await calls()).toBe(1)
  })
})

test('a second playlist link says that the first is still being imported', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    // The first import never answers.
    ;(window as any).__E2E_OVERRIDES__ = { ...(window as any).__E2E_OVERRIDES__, external_playlist: new Promise(() => {}) }
  })
  await page.keyboard.press('Control+y')
  const input = page.locator('#yt-search-input')
  await input.fill('https://music.yandex.ru/album/3389007')
  // Two presses at once: the first import has not answered yet.
  await input.evaluate((e) => {
    for (let i = 0; i < 2; i++) e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await expect(page.getByText('Another playlist is still being imported')).toBeVisible()
})
