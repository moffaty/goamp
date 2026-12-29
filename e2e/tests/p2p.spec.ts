import { test, expect, type Page } from '@playwright/test'

// Tracks from other GOAMP users: nobody is asked before the listener agrees,
// and nothing is downloaded before a click.

const offer = (n: number, over = {}) => ({
  file: String(n).repeat(64), artist: 'Band', title: 'Rare Song', duration: 200, format: 'mp3', size: 8_000_000, peers: 1, ...over,
})
const row = (i: number, source: string, source_id = '') => ({
  id: `r${i}`, position: i, title: 'Rare Song', artist: 'Band', duration: 200, source, source_id,
  album: '', original_title: '', original_artist: '', cover: '', genre: '',
})
const list = { id: 'p1', name: 'Mix', track_count: 2, created_at: 0, updated_at: 0 }
const off = { internet: false, share: 'none', upload: 5, on_play: false }

async function start(page: Page, overrides: Record<string, unknown> = {}) {
  await page.addInitScript((o) => {
    localStorage.setItem('goamp:welcomed', '1')
    ;(window as any).__E2E_OVERRIDES__ = o
  }, overrides)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible()
}
const calls = (page: Page, command: string) =>
  page.evaluate((c) => (window as any).__E2E_CALLS__.filter((x: any) => x.command === c).map((x: any) => x.args), command)
const answer = (page: Page, name: string) => page.locator('.goamp-ask').getByRole('button', { name, exact: true }).click()

async function openData(page: Page) {
  await page.keyboard.press('Control+Comma')
  await page.locator('#settings-tab-data').click()
}
async function openMix(page: Page) {
  await page.keyboard.press('Control+KeyP')
  await expect(page.locator('#playlist-panel-overlay')).toContainText('Rare Song')
}

test('the internet and sharing with everybody are each asked about', async ({ page }) => {
  await start(page)
  await openData(page)
  await expect(page.locator('#if-onplay')).toBeDisabled()
  await page.locator('#if-share').selectOption('all')
  await expect(page.locator('.goamp-ask')).toContainText('IP address')
  await answer(page, 'Turn on')
  await expect(page.locator('.goamp-ask')).toContainText('now 2')
  await answer(page, 'Cancel')
  expect(await calls(page, 'p2p_choose')).toHaveLength(0)
  await expect(page.locator('#if-share')).toHaveValue('none')

  await page.locator('#if-share').selectOption('all')
  await answer(page, 'Turn on')
  await answer(page, 'Share with everybody')
  await expect(page.locator('#if-internet')).toBeChecked()
  expect(await calls(page, 'p2p_choose')).toEqual([{ choices: { ...off, internet: true, share: 'all' } }])
})

test('the upload speed is the listener\'s, empty is no limit', async ({ page }) => {
  await start(page)
  await openData(page)
  const speed = page.locator('#if-upload')
  await expect(speed).toHaveValue('5')
  await speed.fill('20')
  await speed.press('Tab')
  await speed.fill('')
  await speed.press('Tab')
  await expect.poll(() => calls(page, 'p2p_choose')).toEqual([{ choices: { ...off, upload: 20 } }, { choices: { ...off, upload: 0 } }])
  // Too little is not "no limit".
  await speed.fill('0.3')
  await speed.press('Tab')
  await expect(speed).toHaveValue('1')
  await speed.fill('-4')
  await speed.press('Tab')
  await expect(speed).toHaveValue('1')
})

test('any track can be taken out of what is shared', async ({ page }) => {
  await start(page)
  await openData(page)
  await page.locator('#if-shared').click()
  const panel = page.locator('#shared-panel')
  await expect(panel).toContainText('nobody gets these tracks yet')
  await panel.getByRole('button', { name: 'Do not share: Fixture - One' }).click()
  expect(await calls(page, 'p2p_share_files')).toEqual([{ paths: ['/downloads/one.mp3'], on: false }])
  await panel.getByRole('checkbox').click()
  await expect.poll(() => calls(page, 'p2p_share_folder')).toEqual([{ path: '/fixtures', on: true }])
})

test('a missing track is found in the network after a yes, and lands in the playlist', async ({ page }) => {
  await start(page, {
    list_playlists: [list], get_playlist_tracks: [row(0, 'missing')],
    p2p_find: { offers: [offer(1)], unreachable: 0, internet: true }, p2p_get: '/downloads/GOAMP/Band - Rare Song.mp3',
  })
  await openMix(page)
  await page.locator('.pl-track-net').click()
  await answer(page, 'Cancel')
  await expect(page.locator('#net-status')).toContainText('off until you allow it')
  expect(await calls(page, 'p2p_find')).toHaveLength(0)

  await page.locator('#net-go').click()
  await answer(page, 'Turn on')
  await expect(page.locator('.net-row')).toContainText('3:20')
  expect(await calls(page, 'p2p_get')).toHaveLength(0)
  await page.locator('.net-row button').click()
  await expect(page.locator('#net-status')).toContainText('Saved to')
  expect(await calls(page, 'update_track_source')).toEqual([
    expect.objectContaining({ source: 'network' }),
  ])
})

test('a double click does not stop what the first one began', async ({ page }) => {
  await start(page, {
    list_playlists: [list], get_playlist_tracks: [row(0, 'missing')], p2p_choices: { ...off, internet: true },
    p2p_find: { offers: [offer(1)], unreachable: 0, internet: true }, p2p_get: '/downloads/GOAMP/Band - Rare Song.mp3',
  })
  await openMix(page)
  await page.locator('.pl-track-net').click()
  await page.locator('.net-row').dblclick()
  await expect(page.locator('#net-status')).toContainText('Saved to')
  expect(await calls(page, 'p2p_stop')).toHaveLength(0)
})

test('an empty answer says which of the reasons it is', async ({ page }) => {
  await start(page, {
    list_playlists: [list], get_playlist_tracks: [row(0, 'missing')], p2p_choices: { ...off, internet: true },
    p2p_find: { offers: [], unreachable: 2, internet: true },
  })
  await openMix(page)
  await page.locator('.pl-track-net').click()
  await expect(page.locator('#net-status')).toContainText('Users who have this track: 2')
  const say = async (found: object) => {
    await page.evaluate((f) => { (window as any).__E2E_OVERRIDES__.p2p_find = f }, found)
    await page.locator('#net-go').click()
  }
  await say({ offers: [], unreachable: 0, internet: false })
  await expect(page.locator('#net-status')).toContainText('could not get into the network')
  await say({ offers: [], unreachable: 0, internet: true })
  await expect(page.locator('#net-status')).toContainText('Nobody in the network')
})

test('a wrong song from the network is deleted only after a yes', async ({ page }) => {
  await start(page, { list_playlists: [list], get_playlist_tracks: [row(0, 'network', '/downloads/GOAMP/x.mp3')] })
  await openMix(page)
  await page.locator('.pl-track-wrong').click()
  await answer(page, 'Cancel')
  expect(await calls(page, 'p2p_not_it')).toHaveLength(0)
  await page.locator('.pl-track-wrong').click()
  await answer(page, 'Delete')
  expect(await calls(page, 'p2p_not_it')).toEqual([{ path: '/downloads/GOAMP/x.mp3' }])
})
