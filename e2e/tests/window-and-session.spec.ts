import { test, expect } from '../fixtures/network-lockdown'

const commands = (page: any) => page.evaluate(() => (window as any).__E2E_CALLS__.map((c: any) => c.command))

test('the ✕ hides GOAMP and keeps the player', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await page.locator('#main-window #close').click({ force: true })
  await expect.poll(() => commands(page)).toContain('window:hide')
  await expect(page.locator('#main-window')).toBeVisible()
  await expect(page.locator('#playlist-window')).toBeVisible()
})

test('the minimize button minimizes the window', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await page.locator('#main-window #minimize').click({ force: true })
  await expect.poll(() => commands(page)).toContain('window:minimize')
})

test('the last queue comes back quietly, on the same track, and plays on', async ({ page }) => {
  await page.addInitScript(() => {
    const row = (id: string, title: string) => ({
      id, title, artist: 'Band', duration: 10, source: 'local', source_id: '/fixtures/sample.wav',
      position: 0, album: '', original_title: '', original_artist: '', cover: '', genre: '',
    })
    ;(window as any).__E2E_OVERRIDES__ = { load_session: [row('1', 'First'), row('2', 'Second')] }
    localStorage.setItem('goamp:session-index', '1')
  })
  await page.goto('/')
  await expect(page.locator('#playlist-window')).toContainText('Band - Second', { timeout: 15_000 })
  await expect(page.locator('#playlist-window')).toContainText('Band - First')
  // A returning user gets no welcome card, and no music they did not start.
  await expect(page.getByText('Find something to play')).toHaveCount(0)
  await expect(page.locator('#main-window')).not.toHaveClass(/\bplay\b/)
  await page.locator('#main-window #play').click()
  await expect(page.locator('#main-window')).toHaveClass(/\bplay\b/)
  await expect(page.locator('#main-window #marquee')).toHaveAttribute('title', /Second/).catch(async () => {
    await expect(page.locator('#main-window #marquee')).toContainText(/second/i)
  })
})

test('the menu rates a track only once there is one', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await page.locator('#main-window #option').click()
  await expect(page.locator('#goamp-context-menu')).toContainText('Search')
  await expect(page.locator('#goamp-context-menu')).not.toContainText('Now playing')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+KeyO')
  await expect(page.locator('#playlist-window')).toContainText('Sample Tone')
  await page.locator('#main-window #option').click()
  await expect(page.locator('#goamp-context-menu')).toContainText('Now playing')
})
