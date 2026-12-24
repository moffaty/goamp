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
  await start(page, { keepWelcome: true })
  await expect(page.locator('#goamp-welcome')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#goamp-welcome')).toHaveCount(0)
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
