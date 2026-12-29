import { test, expect, type Page } from '@playwright/test'

// What listeners do every day: like a song, find it in the queue or in a long
// playlist, add a search result, come back to an earlier search.

const video = (id: string, title: string) => ({ id, title, channel: 'Band', duration: 100, thumbnail: '', source: 'youtube', webpage_url: '', genre: '' })
const row = (i: number) => ({
  id: `r${i}`, position: i, title: `Song ${i}`, artist: i === 7 ? 'Кино' : 'Band', duration: 100, source: 'local', source_id: '/m/sample.wav',
  album: '', original_title: '', original_artist: '', cover: '', genre: '',
})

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

test('a result is added with the button in its row, and L likes the playing track', async ({ page }) => {
  await start(page, { search_youtube: [video('aaaaaaaaaaa', 'First'), video('bbbbbbbbbbb', 'Second')] })
  await page.keyboard.press('Control+KeyY')
  await page.locator('#yt-search-input').fill('band')
  await page.keyboard.press('Enter')
  await page.locator('.yt-row-add').nth(1).click()
  await expect(page.locator('#yt-search-status')).toContainText('Added to the queue: Second')
  await page.locator('.yt-row-more').first().click()
  await expect(page.locator('#yt-ctx-menu')).toContainText('Play next')
  await page.keyboard.press('Escape')
  await page.locator('.yt-result-row').first().click()
  await expect(page.locator('#yt-search-overlay')).toHaveCount(0)

  // On a Russian layout the key sends another letter.
  let picker = false
  page.on('filechooser', () => { picker = true })
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'д', code: 'KeyL', keyCode: 76, bubbles: true, cancelable: true })))
  await expect(page.locator('#goamp-autoplay-status')).toContainText('Added to Liked songs')
  const saved = await calls(page, 'add_track_to_playlist')
  expect(saved).toHaveLength(1)
  expect(saved[0].track).toMatchObject({ source: 'youtube', source_id: 'aaaaaaaaaaa' })
  expect(picker).toBe(false)
})

test('an earlier search is one click away and can be forgotten', async ({ page }) => {
  await start(page, { search_youtube: [video('aaaaaaaaaaa', 'First')] })
  await page.keyboard.press('Control+KeyY')
  const input = page.locator('#yt-search-input')
  for (const q of ['one', 'two', 'ONE']) {
    await input.fill(q)
    await page.keyboard.press('Enter')
    await expect(page.locator('.yt-result-row')).toHaveCount(1)
  }
  await input.fill('')
  await expect(page.locator('#yt-recent .gr-chips button')).toHaveText(['ONE', 'two'])
  await page.locator('#yt-recent .gr-chips button').nth(1).click()
  await expect(input).toHaveValue('two')
  await expect(page.locator('.yt-result-row')).toHaveCount(1)
  await input.fill('')
  await page.locator('#yt-recent-clear').click()
  await expect(page.locator('#yt-recent')).toHaveCount(0)
})

test('J finds a track in the queue and plays it', async ({ page }) => {
  const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(row).concat({ ...row(3), id: 'r10', title: 'Song 10' })
  await start(page, { get_playlist_tracks: rows })
  await page.keyboard.press('Control+KeyP')
  // The first playlist is open at once, and a long one can be searched.
  await expect(page.locator('.pl-track-row')).toHaveCount(10)
  await page.locator('#pl-filter').fill('кино')
  await expect(page.locator('.pl-track-row:visible')).toHaveCount(1)
  await page.locator('#pl-filter').fill('')
  await page.locator('.pl-track-row').first().click()
  await expect(page.locator('#playlist-window')).toContainText('Song 7')
  await page.locator('#main-window #title-bar').click()
  await page.keyboard.press('KeyJ')
  await expect(page.locator('#jump-list .gr-row')).toHaveCount(10)
  await page.locator('#jump-input').fill('song 7')
  await page.keyboard.press('Enter')
  await expect(page.locator('#jump-panel')).toHaveCount(0)
  await expect(page.locator('#playlist-window .track-titles .playlist-track-titles, #playlist-window')).toContainText('Song 7')
  await expect(page.locator('#marquee')).toContainText(/song 7/i)
})

test('what leaves the computer has a tab of its own', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+Comma')
  await expect(page.locator('#settings-pane-interface #if-share')).toHaveCount(0)
  await page.locator('#settings-tab-data').click()
  for (const id of ['if-internet', 'if-share', 'if-upload', 'if-onplay', 'if-taste', 'if-stats', 'if-discord', 'if-log']) await expect(page.locator(`#settings-pane-data #${id}`)).toBeVisible()
})

test('the text of a foreign site never becomes part of the page', async ({ page }) => {
  await start(page, { import_playlist: [{ ...video('x1', 'Evil'), source: 'other', thumbnail: 'x" onerror="window.__pwned=1' }] })
  await page.keyboard.press('Control+KeyY')
  await page.locator('#yt-search-input').fill('https://evil.example/set')
  await page.keyboard.press('Enter')
  await expect(page.locator('.yt-result-row')).toHaveCount(1)
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined()
  await expect(page.locator('.yt-result-thumb')).not.toHaveAttribute('src', /.*/)
})

test('a pasted album turns its pages without a search and is queued whole', async ({ page }) => {
  const album = Array.from({ length: 25 }, (_, i) => video(`albumtrk${String(i).padStart(3, '0')}`, `Part ${i + 1}`))
  await start(page, { import_playlist: album })
  await page.keyboard.press('Control+KeyY')
  await page.locator('#yt-search-input').fill('https://soundcloud.com/a/sets/b')
  await page.keyboard.press('Enter')
  await expect(page.locator('.yt-result-row')).toHaveCount(20)
  await page.locator('.yt-page-num').nth(1).click()
  await expect(page.locator('.yt-result-row')).toHaveCount(5)
  await expect(page.locator('.yt-page-btn')).toHaveCount(1)
  expect(await calls(page, 'search_youtube')).toEqual([])
  await page.locator('#yt-queue-all').click()
  await expect(page.locator('#yt-search-status')).toContainText('Added to the queue: 25')
})

test('the keyboard is enough: results, the menu, settings tabs and Winamp keys', async ({ page }) => {
  await start(page, { search_youtube: [video('aaaaaaaaaaa', 'First'), video('bbbbbbbbbbb', 'Second')] })
  await page.keyboard.press('Control+Comma')
  await page.locator('#settings-tab-interface').focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#settings-tab-audio')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await page.locator('#webamp #option-context').click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.locator('#yt-search-overlay')).toBeVisible()
  await page.locator('#yt-search-input').fill('band')
  await page.keyboard.press('Enter')
  await expect(page.locator('.yt-result-row')).toHaveCount(2)
  await page.keyboard.press('Escape')

  await page.keyboard.press('Control+KeyP')
  await page.locator('#pl-list .gr-row').first().click()
  await page.keyboard.press('Escape')
  // S is Webamp's shuffle key; it does nothing while something is typed.
  const shuffle = page.locator('#main-window #shuffle')
  await expect(shuffle).not.toHaveClass(/selected/)
  await page.locator('#main-window #title-bar').click()
  await page.keyboard.press('KeyS')
  await expect(shuffle).toHaveClass(/selected/)
})

test('a double click in the library adds the song once', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+KeyB')
  await page.locator('#lib-tracks .gr-row').first().dblclick()
  await expect(page.locator('#playlist-window')).toContainText('1. Massive Attack - Angel')
  await page.waitForTimeout(300)
  await expect(page.locator('#playlist-window')).not.toContainText('2. ')
})
