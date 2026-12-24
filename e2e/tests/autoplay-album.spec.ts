// Opt into structural network lockdown, same as the other specs (see
// e2e/fixtures/network-lockdown.ts).
import { test, expect, type Page } from '../fixtures/network-lockdown'

// What happens when an album ends, on the real Webamp: with similar music on,
// the album plays to its last track untouched, then similar tracks follow; with
// it off, the music stops. YouTube's answers have no golden recording (they need
// the network), so they come from `__E2E_OVERRIDES__`. An id is the fixture's
// file name: the shim turns it into /fixtures/<id>, so every track really plays.
const yt = (title: string, channel: string) => ({
  id: 'sample.wav', title, channel, duration: 10,
  thumbnail: '', source: 'youtube', webpage_url: '', genre: '',
})
const albumTrack = (title: string) => ({
  path: '/fixtures/sample.wav', artist: 'Fixture', title, album: 'E2E', duration: 10, genre: '',
})

async function playAlbum(page: Page, similar: boolean) {
  await page.addInitScript(({ overrides, similar }) => {
    ;(window as any).__E2E_OVERRIDES__ = overrides
    localStorage.setItem('goamp:welcomed', '1')
    localStorage.setItem('autoplay:onboarded', '1')
    if (similar) localStorage.setItem('goamp:autoplay', '"1"')
  }, {
    similar,
    overrides: {
      scan_directory: [albumTrack('Part one'), albumTrack('Part two')],
      search_youtube: [yt('Seed', 'Someone')],
      youtube_get_playlist: [yt('Drift', 'Artist A'), yt('Haze', 'Artist B')],
    },
  })
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await page.locator('#main-window').click({ button: 'right' })
  await page.locator('#goamp-context-menu').getByText('Open Folder', { exact: true }).click()
  await expect(page.locator('#playlist-window').getByText('Part one')).toBeVisible({ timeout: 10_000 })
}

const current = (page: Page) => page.locator('#playlist-window .track-cell.current, #playlist-window .current')

test('similar music follows the album, and only after its last track', async ({ page }) => {
  await playAlbum(page, true)
  const playlist = page.locator('#playlist-window')

  // Enough for a lookup that should not happen: the answers are instant.
  await page.waitForTimeout(1_500)
  await expect(playlist.getByText('Drift')).toHaveCount(0)

  await page.locator('#next').click()
  await expect(playlist.getByText('Drift')).toBeVisible()
  await expect(playlist.getByText('Haze')).toBeVisible()
  await expect(page.locator('#goamp-autoplay-status')).toContainText('similar music plays after this track')

  // The ten-second last track ends by itself and the music goes on.
  await expect(page.locator('#goamp-autoplay-status')).toContainText('the queue is over, similar music from here', { timeout: 20_000 })
  await expect(current(page).first()).toContainText('Drift')
  await page.screenshot({ path: 'e2e/artifacts/autoplay-album.png' })
})

test('Settings switches it off and takes the similar tracks out of the queue', async ({ page }) => {
  await playAlbum(page, true)
  const playlist = page.locator('#playlist-window')
  await page.locator('#next').click()
  await expect(playlist.getByText('Drift')).toBeVisible()

  await page.locator('#main-window').click({ button: 'right' })
  await page.locator('#goamp-context-menu').getByText('Settings…', { exact: true }).click()
  await page.getByRole('tab', { name: 'Audio output' }).click()
  const queueEnd = page.getByLabel('When the queue ends')
  await expect(queueEnd).toHaveValue('similar')
  await queueEnd.selectOption('stop')

  await expect(playlist.getByText('Drift')).toHaveCount(0)
  await expect(playlist.getByText('Part two')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('goamp:autoplay'))).toBe('"0"')
})

test('with it off nothing is added and nothing is looked up', async ({ page }) => {
  await playAlbum(page, false)
  await page.locator('#next').click()
  await page.waitForTimeout(1_500)
  await expect(page.locator('#playlist-window').getByText('Drift')).toHaveCount(0)
  const looked = await page.evaluate(() =>
    ((window as any).__E2E_CALLS__ as Array<{ command: string }>).filter((c) => c.command.includes('youtube')))
  expect(looked).toEqual([])
})
