// Opt into structural network lockdown, same as the other specs (see
// e2e/fixtures/network-lockdown.ts).
import { test, expect, type Page } from '../fixtures/network-lockdown'

// First-run card (src/onboarding/welcome-card.ts): a new user sees search,
// the radio and "Open a folder" without knowing a single hotkey, and the card
// goes away for good after the first action.
//
// `search_youtube` has no golden recording (it needs the network), so the
// specs that search answer it through `__E2E_OVERRIDES__`. The result's id is
// the fixture file name: the shim's convertFileSrc maps any id to
// /fixtures/<id>, so the radio's seed track really plays.
const SEARCH_RESULT = [
  {
    id: 'sample.wav',
    title: 'Fixture Song',
    channel: 'Fixture Artist',
    duration: 10,
    thumbnail: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    source: 'youtube',
    webpage_url: 'https://www.youtube.com/watch?v=fixture',
    genre: '',
  },
]

async function boot(page: Page, opts: { search?: boolean } = {}) {
  if (opts.search) {
    await page.addInitScript((result) => {
      ;(window as any).__E2E_OVERRIDES__ = { search_youtube: result }
    }, SEARCH_RESULT)
  }
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
}

const card = (page: Page) => page.getByRole('dialog', { name: 'Welcome to GOAMP' })

test('first launch shows the welcome card beside the player', async ({ page }) => {
  await boot(page)
  await expect(card(page)).toBeVisible()
  await expect(card(page).getByPlaceholder('Artist, song or album URL')).toBeVisible()
  await expect(card(page).getByRole('button', { name: 'Start radio for my taste' })).toBeVisible()
  await expect(card(page).getByRole('button', { name: 'Open a folder (Ctrl+O)' })).toBeVisible()

  // Beside the player, not on top of it.
  const player = await page.locator('#main-window').boundingBox()
  const box = await card(page).boundingBox()
  expect(player && box).toBeTruthy()
  const overlaps =
    box!.x < player!.x + player!.width && box!.x + box!.width > player!.x &&
    box!.y < player!.y + player!.height && box!.y + box!.height > player!.y
  expect(overlaps, 'welcome card covers the main window').toBe(false)

  await page.screenshot({ path: 'e2e/artifacts/welcome.png' })
})

test('in a narrow window the card stays off the main window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 })
  await boot(page)
  await expect(card(page)).toBeVisible()
  const player = (await page.locator('#main-window').boundingBox())!
  const box = (await card(page).boundingBox())!
  expect(box.y, 'welcome card covers the main window').toBeGreaterThanOrEqual(player.y + player.height)
  // The player's own menu still opens.
  await page.locator('#main-window').click({ button: 'right' })
  await expect(page.locator('#goamp-context-menu')).toBeVisible()
})

test('the close button hides the card for good', async ({ page }) => {
  await boot(page)
  await card(page).getByRole('button', { name: 'Close welcome' }).click()
  await expect(card(page)).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('goamp:welcomed'))).toBe('1')

  await page.reload()
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  // Give a late render the chance to (wrongly) happen before asserting absence.
  await page.waitForTimeout(500)
  await expect(card(page)).toHaveCount(0)
})

test('a query typed in the card runs in YouTube search', async ({ page }) => {
  await boot(page, { search: true })
  const input = card(page).getByPlaceholder('Artist, song or album URL')
  await input.fill('fixture artist')
  await input.press('Enter')

  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('#yt-search-input')).toHaveValue('fixture artist')
  await expect(page.locator('#yt-search-overlay').getByText('Fixture Song')).toBeVisible()

  const calls = await page.evaluate(() => (window as any).__E2E_CALLS__ as Array<{ command: string; args: any }>)
  expect(calls.some((c) => c.command === 'search_youtube' && c.args?.query === 'fixture artist')).toBe(true)
})

test('"Start radio for my taste" seeds from the picked styles and turns autoplay on', async ({ page }) => {
  await boot(page, { search: true })
  await card(page).getByRole('button', { name: 'Jazz' }).click()
  await card(page).getByRole('button', { name: 'Ambient' }).click()
  await expect(card(page).getByRole('button', { name: 'Jazz' })).toHaveAttribute('aria-pressed', 'true')
  await card(page).getByRole('button', { name: 'Start radio for my taste' }).click()

  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('#playlist-window').getByText('Fixture Song').first()).toBeVisible({ timeout: 10_000 })

  const calls = await page.evaluate(() => (window as any).__E2E_CALLS__ as Array<{ command: string; args: any }>)
  const queries = calls.filter((c) => c.command === 'search_youtube').map((c) => c.args?.query)
  expect(queries).toContain('Jazz music')
  expect(queries).toContain('Ambient music')

  const state = await page.evaluate(() => ({
    autoplay: localStorage.getItem('goamp:autoplay'),
    welcomed: localStorage.getItem('goamp:welcomed'),
  }))
  expect(state).toEqual({ autoplay: '"1"', welcomed: '1' })
  // The welcome card covered the rating keys, so no second card stacks on top.
  await expect(page.getByRole('dialog', { name: 'Autoplay is on' })).toHaveCount(0)
})

test('"Open a folder" loads local music and closes the card', async ({ page }) => {
  await boot(page)
  await card(page).getByRole('button', { name: 'Open a folder (Ctrl+O)' }).click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('#playlist-window').getByText('Sample Tone')).toBeVisible({ timeout: 10_000 })
})
