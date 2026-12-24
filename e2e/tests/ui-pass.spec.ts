import { test, expect, type Page } from '@playwright/test'

// Windows, menus and questions behave the same way everywhere: Escape closes
// the topmost thing only, and a list of tracks can be acted on.

const results = [
  { id: 'aaaaaaaaaaa', title: 'First song', channel: 'Artist', duration: 201, thumbnail: '', source: 'youtube', webpage_url: '', genre: '' },
]

async function start(page: Page) {
  await page.addInitScript((r) => {
    ;(window as unknown as { __E2E_OVERRIDES__: unknown }).__E2E_OVERRIDES__ = {
      search_youtube: r,
      generate_mood_queue: [{ canonical_id: 'x', title: 'Calm song', artist: 'Quiet', source: 'youtube', source_id: 'b', score: 0.5, is_discovery: false }],
    }
  }, results)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
}

test('Escape closes the track menu first, then the search window', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+y')
  await page.locator('#yt-search-input').fill('song')
  await page.keyboard.press('Enter')
  await page.locator('.yt-result-row').click({ button: 'right' })
  const menu = page.locator('#yt-ctx-menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(page.locator('#yt-search-overlay')).toBeVisible()
  // The same with GOAMP's own menu open over it.
  await page.locator('#main-window').click({ button: 'right' })
  await expect(page.locator('#goamp-context-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#goamp-context-menu')).toHaveCount(0)
  await expect(page.locator('#yt-search-overlay')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#yt-search-overlay')).toHaveCount(0)
})

test('a mood tab changes the recommendations, and a pick opens in search', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+e')
  const panel = page.locator('#recommendation-panel')
  await panel.locator('.gr-tab').nth(1).click()
  await expect(panel.locator('.rec-row')).toContainText('Calm song')
  await panel.locator('.rec-row').click()
  await expect(page.locator('#yt-search-input')).toHaveValue('Quiet Calm song')
  await expect(page.locator('.yt-result-row')).toHaveCount(1)
})
