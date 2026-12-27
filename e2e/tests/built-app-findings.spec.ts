import { test, expect } from '../fixtures/network-lockdown'

// What the walk through the built 0.1.3 found: see docs/agents/walkthrough.md.

const row = (id: string, title: string) => ({
  id, title, artist: 'Band', duration: 10, source: 'local', source_id: '/fixtures/sample.wav',
  position: 0, album: '', original_title: '', original_artist: '', cover: '', genre: '',
})
const calls = (page: any, command: string) => page.evaluate(
  (c: string) => (window as any).__E2E_CALLS__.filter((x: any) => x.command === c).map((x: any) => x.args), command)

async function start(page: any, overrides: Record<string, unknown>) {
  await page.addInitScript((o: unknown) => { (window as any).__E2E_OVERRIDES__ = o }, overrides)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
}

test('playing a search result keeps the queue', async ({ page }) => {
  await start(page, {
    load_session: [row('1', 'First'), row('2', 'Second')],
    search_youtube: [{ id: 'kJQP7kiw5Fk', title: 'Found - Song', channel: 'Found', duration: 100, thumbnail: '', source: 'youtube', webpage_url: '', genre: '' }],
  })
  const list = page.locator('#playlist-window')
  await expect(list).toContainText('Band - Second')
  await page.keyboard.press('Control+KeyY')
  await page.locator('#yt-search-input').fill('song')
  await page.keyboard.press('Enter')
  await page.locator('.yt-result-row').click()
  // The artist is there once.
  await expect(list).toContainText('Found - Song')
  await expect(list).not.toContainText('Found - Found')
  await expect(list).toContainText('Band - First')
  await expect(list).toContainText('Band - Second')
})

test('the hint leaves the queue once there is music', async ({ page }) => {
  await start(page, {})
  await expect(page.locator('#playlist-window')).toContainText('Your music will be here')
  await page.keyboard.press('Control+KeyO')
  await expect(page.locator('#playlist-window')).toContainText('Sample Tone')
  await expect(page.locator('#playlist-window')).not.toContainText('Your music will be here')
})

test('a track picked in a playlist plays with the rest after it', async ({ page }) => {
  await start(page, { get_playlist_tracks: [row('1', 'One'), row('2', 'Two'), row('3', 'Three')] })
  await page.keyboard.press('Control+KeyP')
  await page.locator('#pl-list').getByText('Seeded Playlist').click()
  await page.locator('.pl-track-row', { hasText: 'Two' }).click()
  const list = page.locator('#playlist-window')
  for (const title of ['One', 'Two', 'Three']) await expect(list).toContainText(`Band - ${title}`)
  await expect(page.locator('#main-window #marquee')).toContainText(/two/i)
})

test('the queue can be saved to a playlist', async ({ page }) => {
  await start(page, { load_session: [row('1', 'First'), row('2', 'Second')] })
  await expect(page.locator('#playlist-window')).toContainText('Band - Second')
  await page.keyboard.press('Control+KeyP')
  await page.locator('#pl-list').getByText('Seeded Playlist').click()
  await page.getByRole('button', { name: 'Whole queue' }).click()
  await expect(page.locator('#pl-status')).toContainText('Added 2 tracks')
  expect(await calls(page, 'add_track_to_playlist')).toHaveLength(2)
})

test('a Spotify link in search becomes a playlist', async ({ page }) => {
  await start(page, {
    external_playlist: { name: 'Hits', service: 'spotify', partial: false, tracks: [{ artist: 'Ashe', title: 'Stop', duration: 200 }] },
    search_youtube: [{ id: 'kJQP7kiw5Fk', title: 'Stop', channel: 'Ashe', duration: 201, thumbnail: '', source: 'youtube', webpage_url: '', genre: '' }],
  })
  await page.keyboard.press('Control+KeyY')
  await page.locator('#yt-search-input').fill('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')
  await page.keyboard.press('Enter')
  await expect(page.locator('#yt-search-status')).toContainText('Imported 1 tracks into Hits (Spotify)')
  await page.getByRole('button', { name: 'Open the playlist' }).click()
  await expect(page.locator('#pl-list')).toBeVisible()
})

test('one Escape closes one window', async ({ page }) => {
  await start(page, {})
  await page.keyboard.press('Control+KeyB')
  await page.keyboard.press('Control+KeyY')
  await expect(page.locator('#yt-search-overlay')).toBeVisible()
  await expect(page.locator('#library-panel')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#yt-search-overlay')).toHaveCount(0)
  await expect(page.locator('#library-panel')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#library-panel')).toBeHidden()
})

test('the player opens where it was left', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('goamp:player-position', JSON.stringify({ main: { x: 40, y: 30 }, equalizer: { x: 40, y: 146 }, playlist: { x: 40, y: 160 } }))
  })
  await start(page, {})
  await expect.poll(async () => {
    const b = await page.locator('#main-window').boundingBox()
    return b && [Math.round(b.x), Math.round(b.y)]
  }).toEqual([40, 30])
})

/** A silent WAV this many seconds long, small enough to load at once. */
function silence(seconds: number): Buffer {
  const rate = 4000
  const data = Buffer.alloc(rate * seconds, 128)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34)
  head.write('data', 36); head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

/** Plays a "YouTube" file of this length through the real player, seekable. */
async function playVideo(page: any, seconds: number, overrides: Record<string, unknown>) {
  const file = silence(seconds)
  await page.route('**/fixtures/kJQP7kiw5Fk*', (route: any) => {
    const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '')
    const from = m ? Number(m[1]) : 0
    const to = m && m[2] ? Number(m[2]) : file.length - 1
    return route.fulfill({
      status: m ? 206 : 200,
      headers: {
        'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*',
        ...(m ? { 'Content-Range': `bytes ${from}-${to}/${file.length}` } : {}),
      },
      body: file.subarray(from, to + 1),
    })
  })
  await start(page, {
    load_session: [{ ...row('1', 'Clip'), duration: seconds, source: 'youtube', source_id: 'kJQP7kiw5Fk' }],
    ...overrides,
  })
  // A video with chapters is split at once, so only the artist stays the same.
  await expect(page.locator('#playlist-window')).toContainText('Band - ')
  await page.locator('#main-window #play').click()
}

/** The player's clock, in seconds: four digits, MMSS. */
const clock = (page: any) => page.locator('#main-window #time').evaluate((el: Element) => {
  const d = [...el.querySelectorAll('.digit')].map((x) => Number(/digit-(\d)/.exec(x.className)?.[1] ?? 0))
  return (d[0]! * 10 + d[1]!) * 60 + d[2]! * 10 + d[3]!
})

test('talking at the start of a clip is skipped', async ({ page }) => {
  await playVideo(page, 282, {
    get_skip_segments: [{ start: 0, end: 21.8, category: 'music_offtopic' }],
  })
  await expect(page.locator('#goamp-autoplay-status')).toContainText('Skipped: non-music part')
  await expect.poll(() => clock(page)).toBeGreaterThanOrEqual(21)
})

test('a song inside a long video is a track of its own', async ({ page }) => {
  await playVideo(page, 600, {
    get_skip_segments: [],
    get_chapters: [{ start: 0, end: 200, title: 'Opening' }, { start: 200, end: 420, title: 'Middle' }, { start: 420, end: 600, title: 'Closing' }],
  })
  const list = page.locator('#playlist-window')
  await expect(list).toContainText('Band - Middle')
  // Its own length, not the video's 10:00.
  await expect(list).toContainText('3:40')
  await page.locator('#main-window #next').click()
  await expect(page.locator('#main-window #marquee')).toContainText(/middle/i)
  // And its own clock: 0:01, not 3:21.
  await expect.poll(() => clock(page)).toBeGreaterThan(0)
  expect(await clock(page)).toBeLessThan(15)
  // Stop and Play start the song, not the video.
  await page.locator('#main-window #stop').click()
  await page.locator('#main-window #play').click()
  await expect.poll(() => clock(page)).toBeGreaterThan(0)
  await expect(page.locator('#main-window #marquee')).toContainText(/middle/i)
})
