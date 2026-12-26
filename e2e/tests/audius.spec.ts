import { test, expect } from '@playwright/test'

const found = [{
  id: 'YmJWK', title: 'Night Drive', channel: 'omgkirby', duration: 190, thumbnail: '', source: 'audius',
  webpage_url: 'https://audius.co/omgkirby/night-drive', genre: 'Electronic',
}]
const calls = (page: any, command: string) =>
  page.evaluate((c: string) => (window as any).__E2E_CALLS__.filter((x: any) => x.command === c).map((x: any) => x.args), command)

test('Audius is searched, plays without a download and is saved by its address', async ({ page }) => {
  await page.addInitScript((r) => {
    localStorage.setItem('goamp:welcomed', '1')
    ;(window as any).__E2E_OVERRIDES__ = { search_youtube: r }
  }, found)
  const streams: string[] = []
  await page.route('https://api.audius.co/**', (route) => { streams.push(route.request().url()); return route.abort() })
  await page.goto('/')
  await page.waitForSelector('#main-window')
  await page.keyboard.press('Control+y')
  await page.locator('.yt-source-tab', { hasText: 'Audius' }).click()
  await page.locator('#yt-search-input').fill('night drive')
  await page.locator('#yt-search-input').press('Enter')
  const row = page.locator('.yt-result-row')
  await expect(row).toHaveCount(1)
  expect((await calls(page, 'search_youtube')).at(-1)).toMatchObject({ query: 'night drive', source: 'audius' })

  await row.click({ button: 'right' })
  const menu = page.locator('#yt-ctx-menu')
  await expect(menu.getByText('Open on Audius')).toBeVisible()
  await expect(menu.getByText('Download', { exact: true })).toHaveCount(0)
  await menu.getByText('Add to playlist').hover()
  await page.locator('#yt-ctx-submenu > div').last().click()
  await expect.poll(async () => (await calls(page, 'add_track_to_playlist')).length).toBe(1)
  const address = 'https://api.audius.co/v1/tracks/YmJWK/stream?app_name=GOAMP'
  expect((await calls(page, 'add_track_to_playlist'))[0].track).toMatchObject({ source: 'audius', source_id: address, artist: 'omgkirby', title: 'Night Drive' })

  await row.click()
  await expect.poll(() => streams.length).toBeGreaterThan(0)
  expect(streams[0]).toBe(address)
  expect(await calls(page, 'extract_audio_url')).toEqual([])
})
