import { test, expect, type Page } from '@playwright/test'

const URL = 'https://vk.ru/audios1?section=all&z=audio_playlist1_22_abc9'
const yt = { id: 'kJQP7kiw5Fk', title: 'Ashe - Stop', channel: 'Ashe', duration: 201, thumbnail: '', source: 'youtube', webpage_url: '', genre: '' }
const row = (id: string, title: string, source: string, source_id: string) => ({
  id, position: 0, title, artist: 'Ashe', duration: 200, source, source_id, album: '', original_title: '', original_artist: '', cover: '', genre: '',
})

async function start(page: Page, overrides: Record<string, unknown>) {
  await page.addInitScript((o) => {
    localStorage.setItem('goamp:welcomed', '1')
    ;(window as any).__E2E_OVERRIDES__ = o
  }, overrides)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible()
}
const calls = (page: Page, command: string) =>
  page.evaluate((c) => (window as any).__E2E_CALLS__.filter((x: any) => x.command === c).map((x: any) => x.args), command)

test('a VK link becomes a playlist that keeps what was not found', async ({ page }) => {
  await start(page, {
    external_playlist: { name: 'Mix', service: 'vk', partial: false, tracks: [{ artist: 'Ashe', title: 'Stop', duration: 200 }, { artist: 'Nobody', title: 'Lost Song', duration: 180 }] },
    search_youtube: [yt],
    library_search: { total: 0, tracks: [] },
  })
  await page.keyboard.press('Control+KeyY')
  await page.locator('#yt-search-input').fill(URL)
  await page.keyboard.press('Enter')
  await expect(page.locator('#yt-search-status')).toContainText('Imported 1 tracks into Mix (VK)')
  await expect(page.locator('#yt-search-status')).toContainText('Nobody – Lost Song')
  const saved = (await calls(page, 'add_track_to_playlist')).map((a: any) => [a.track.title, a.track.source, a.track.source_id])
  expect(saved).toEqual([['Stop', 'youtube', 'kJQP7kiw5Fk'], ['Lost Song', 'missing', '']])
})

test('a missing track does not play and can be looked for again', async ({ page }) => {
  await start(page, {
    get_playlist_tracks: [row('m1', 'Stop', 'missing', ''), row('t2', 'Two', 'local', '/m/two.mp3')],
    search_youtube: [yt],
    library_search: { total: 0, tracks: [] },
  })
  await page.keyboard.press('Control+KeyP')
  await page.locator('#pl-list .gr-row').first().click()
  const lost = page.locator('.pl-track-row.is-missing')
  await expect(lost).toHaveCount(1)
  await lost.click()
  await expect(page.locator('#pl-status')).toContainText('Stop was not found yet')
  await expect(page.locator('#playlist-window')).not.toContainText('Ashe - Two')
  await page.locator('#pl-find-btn').click()
  await expect(page.locator('#pl-status')).toContainText('Found 1 of 1')
  expect(await calls(page, 'update_track_source')).toEqual([{ trackId: 'm1', source: 'youtube', sourceId: 'kJQP7kiw5Fk' }])
})
