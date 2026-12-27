// Opt into structural network lockdown, same as the other specs (see
// e2e/fixtures/network-lockdown.ts).
import { test, expect, type Page } from '../fixtures/network-lockdown'

// First run (src/onboarding/): genres, then artists that fit them, then their
// new releases. It can be skipped on every step and opened again in Settings.
//
// `search_youtube` has no golden recording (it needs the network), so the
// specs that play answer it through `__E2E_OVERRIDES__`. The result's id is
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
const RELEASES = 'https://api.listenbrainz.org/**'

/** `calm`: no falling code before the first screen. */
async function boot(page: Page, { calm = true, welcomed = false } = {}) {
  if (calm) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(([result, seen]) => {
    ;(window as any).__E2E_OVERRIDES__ = { search_youtube: result }
    if (seen) localStorage.setItem('goamp:welcomed', '1')
  }, [SEARCH_RESULT, welcomed] as const)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
}
const taste = (page: Page) => page.locator('#goamp-welcome')
const genre = (page: Page, name: string) => taste(page).locator('[data-s="genres"]').getByRole('button', { name, exact: true }).first()
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('goamp:taste') ?? '{}'))
const queries = (page: Page) => page.evaluate(() =>
  ((window as any).__E2E_CALLS__ as Array<{ command: string; args: any }>).filter((c) => c.command === 'search_youtube').map((c) => String(c.args?.query)))

/** Picks a genre and three artists; returns their names. */
async function choose(page: Page): Promise<string[]> {
  await taste(page).locator('[data-s="genres"] .tw-tile').nth(1).click()
  await taste(page).getByRole('button', { name: 'To the artists' }).click()
  const tiles = taste(page).locator('[data-s="picker"] .tw-tile')
  const names: string[] = []
  for (let i = 0; i < 3; i++) {
    const tile = tiles.and(page.locator('[aria-pressed="false"]')).first()
    names.push((await tile.locator('.tw-name').innerText()).trim())
    await tile.click()
  }
  return names
}

test('first launch offers genres beside the player', async ({ page }) => {
  await boot(page)
  await expect(taste(page).getByText('What music do you like')).toBeVisible()
  await expect(taste(page).locator('[data-s="genres"] .tw-tile')).toHaveCount(12)
  await expect(taste(page).getByRole('button', { name: 'Pick a genre' })).toBeDisabled()

  const player = (await page.locator('#main-window').boundingBox())!
  const box = (await taste(page).boundingBox())!
  const overlaps = box.x < player.x + player.width && box.x + box.width > player.x && box.y < player.y + player.height && box.y + box.height > player.y
  expect(overlaps, 'the window covers the player').toBe(false)
  await page.screenshot({ path: 'e2e/artifacts/welcome.png' })
})

test('the falling code can be skipped with a click', async ({ page }) => {
  await boot(page, { calm: false })
  const code = taste(page).locator('canvas.tw-intro')
  await expect(code).toBeVisible()
  await code.click()
  await expect(code).toHaveCount(0)
  await expect(taste(page).getByText('What music do you like')).toBeVisible()
})

test('in a narrow window it stays off the main window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 })
  await boot(page)
  await expect(taste(page).locator('.tw-tile').first()).toBeVisible()
  const player = (await page.locator('#main-window').boundingBox())!
  const box = (await taste(page).boundingBox())!
  expect(box.y, 'the window covers the player').toBeGreaterThanOrEqual(player.y + player.height - 1)
  await page.locator('#main-window').click({ button: 'right' })
  await expect(page.locator('#goamp-context-menu')).toBeVisible()
})

test('skipping hides it for good and shows where everything is', async ({ page }) => {
  await boot(page)
  await taste(page).locator('[data-s="genres"]').getByRole('button', { name: 'Skip' }).click()
  await expect(taste(page)).toHaveCount(0)
  await expect(page.locator('#goamp-hint')).toContainText('Everything else is in this menu')
  await page.reload()
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  // Give a late render the chance to (wrongly) happen before asserting absence.
  await page.waitForTimeout(500)
  await expect(taste(page)).toHaveCount(0)
})

test('"Find a song" opens the search', async ({ page }) => {
  await boot(page)
  await taste(page).getByRole('button', { name: 'Find a song' }).click()
  await expect(taste(page)).toHaveCount(0)
  await expect(page.locator('#yt-search-input')).toBeVisible()
})

test('"Open a folder" loads local music', async ({ page }) => {
  await boot(page)
  await taste(page).getByRole('button', { name: 'Open a folder' }).click()
  await expect(taste(page)).toHaveCount(0)
  await expect(page.locator('#playlist-window').getByText('Sample Tone')).toBeVisible({ timeout: 10_000 })
})

test('close genres open under a picked one, fold, and do not pile up', async ({ page }) => {
  await boot(page)
  const tile = taste(page).locator('[data-s="genres"] .tw-tile').nth(1)
  await tile.click()
  const box = taste(page).locator('.tw-near')
  const chips = box.locator('.gr-btn')
  await expect(chips).toHaveCount(8)
  for (let i = 0; i < 4; i++) await chips.nth(1).click()
  await expect(chips).toHaveCount(8)
  await box.getByRole('button', { name: 'More' }).click()
  await expect(chips).toHaveCount(20)
  await box.locator('.tw-near-head').click()
  await expect(chips).toHaveCount(0)
  await expect(tile).toHaveAttribute('aria-pressed', 'true')
  await box.locator('.tw-near-head').click()
  await expect(chips).toHaveCount(20)
})

test('search finds a genre by its Russian name and an artist with a typo', async ({ page }) => {
  await boot(page)
  await taste(page).getByPlaceholder('Genre, in English or Russian').fill('брейккор')
  await genre(page, 'Breakcore').or(taste(page).locator('.tw-genre', { hasText: 'Breakcore' })).first().click()
  await taste(page).getByRole('button', { name: 'To the artists' }).click()
  await taste(page).getByPlaceholder('Artist name').fill('metalica')
  await expect(taste(page).locator('[data-s="picker"] .tw-tile').first()).toContainText('Metallica')
})

test('genres, artists, their new releases and a radio from them', async ({ page }) => {
  let mbid = ''
  await page.route(RELEASES, (r) => r.fulfill({ json: { payload: { releases: [
    { release_name: 'Brand New', release_date: '2026-12-01', artist_mbids: [mbid], release_group_primary_type: 'Album', release_group_mbid: 'g1' },
    { release_name: 'Somebody Else', release_date: '2026-12-02', artist_mbids: ['00000000-0000-0000-0000-000000000000'], release_group_primary_type: 'Single', release_group_mbid: 'g2' },
  ] } } }))
  await boot(page)
  const names = await choose(page)
  // The answer above needs an id the window knows: take it from the catalogue.
  mbid = await page.evaluate(async (name) => {
    const c = await (await fetch('/catalog/catalog.json')).json()
    return c.artists.find((a: any[]) => a[2] === name || a[3].includes(name))[1]
  }, names[0])
  await taste(page).getByRole('button', { name: 'Done' }).click()
  await expect(taste(page).getByText('Brand New')).toBeVisible()
  await expect(taste(page).getByText('Somebody Else')).toHaveCount(0)
  await expect(taste(page).getByText('Artists you follow: 3')).toBeVisible()
  expect((await saved(page)).followed.map((a: any) => a.name).sort()).toEqual([...names].sort())

  await taste(page).getByRole('button', { name: 'Radio from my artists' }).click()
  await expect(page.locator('#playlist-window').getByText('Fixture Song').first()).toBeVisible({ timeout: 10_000 })
  expect((await queries(page)).sort()).toEqual(names.map((n) => `${n} music`).sort())
  expect(await page.evaluate(() => localStorage.getItem('goamp:autoplay'))).toBe('"1"')
})

test('without internet the releases say why and can be asked for again', async ({ page }) => {
  let online = false
  await page.route(RELEASES, (r) => (online ? r.fulfill({ json: { payload: { releases: [] } } }) : r.fulfill({ status: 503, body: 'busy' })))
  await boot(page)
  await choose(page)
  await taste(page).getByRole('button', { name: 'Done' }).click()
  await expect(taste(page).getByText('Could not load the new releases')).toBeVisible()
  online = true
  await taste(page).getByRole('button', { name: 'Try again' }).click()
  await expect(taste(page).getByText('Your artists have released nothing in the last month')).toBeVisible()
})

test('Settings leads back to the choice, on top of the Interface tab', async ({ page }) => {
  await boot(page, { welcomed: true })
  await expect(taste(page)).toHaveCount(0)
  await page.keyboard.press('Control+,')
  const first = page.locator('#settings-pane-interface .gr-section').first()
  await expect(first.getByText('Your music')).toBeVisible()
  await first.getByRole('button', { name: 'Choose genres and artists' }).click()
  await expect(taste(page).getByText('What music do you like')).toBeVisible()
  await expect(page.locator('#settings-window')).toBeHidden()
  await choose(page)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(taste(page)).toHaveCount(0)
  // Marked but not saved: the genre is remembered, nobody is followed yet.
  await page.keyboard.press('Control+,')
  await expect(first.getByText('Genres: 1, artists: 0')).toBeVisible()
  await first.getByRole('button', { name: 'Radio for my taste' }).click()
  await expect(page.locator('#playlist-window').getByText('Fixture Song').first()).toBeVisible({ timeout: 10_000 })
})
