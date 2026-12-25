import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// A station as the backend's local proxy sends it: a live stream with no end.
const SOUND = readFileSync(new URL('../fixtures/tone.mp3', import.meta.url))

const station = (name: string) => ({
  stationuuid: name, name, url: 'http://x/', url_resolved: '', homepage: '', favicon: '', tags: '', country: '',
  countrycode: '', language: '', codec: 'MP3', bitrate: 128, votes: 0, clickcount: 0,
})

let server: Server
let mode: 'live' | 'dead' | 'ends' = 'live'

test.beforeEach(async () => {
  mode = 'live'
  server = createServer((_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    if (mode === 'dead') {
      res.writeHead(502)
      return res.end('error sending request for url')
    }
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' })
    res.write(SOUND)
    if (mode === 'ends') return setTimeout(() => res.end(), 1500)
    const timer = setInterval(() => res.write(SOUND), 1000)
    res.on('close', () => clearInterval(timer))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
})
test.afterEach(() => { server.closeAllConnections(); server.close() })

async function start(page: Page) {
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/stream`
  await page.addInitScript(([url, stations]) => {
    localStorage.setItem('goamp:welcomed', '1')
    ;(window as any).__E2E_OVERRIDES__ = { radio_play: url, radio_stop: null, radio_by_tag: stations }
  }, [address, [station('One FM'), station('Two FM')]] as const)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible()
  await page.keyboard.press('Control+i')
  await page.locator('.radio-tag-btn').first().click()
}

const titles = (page: Page) => page.locator('#playlist-window .playlist-track-titles > *').allTextContents()
/** The player's clock, in seconds. */
const seconds = (page: Page) =>
  page.evaluate(() => {
    const digit = (id: string) => Number(document.querySelector(`#main-window #${id}`)?.className.match(/digit-(\d)/)?.[1] ?? 0)
    return digit('minute-second-digit') * 60 + digit('second-first-digit') * 10 + digit('second-second-digit')
  })

test('a click on a station plays it live and keeps the queue', async ({ page }) => {
  await start(page)
  const row = page.locator('.radio-station-row').first()
  await expect(row).not.toContainText('· 128 kbps')
  await row.click()
  await expect(page.locator('#radio-np-station')).toHaveText('One FM')
  await expect(page.locator('#main-window')).toHaveClass(/play/)
  // Sound flows, not just "on air".
  await expect.poll(() => seconds(page), { timeout: 10_000 }).toBeGreaterThan(1)
  await page.locator('.radio-nav-btn[data-view=browse]').click()
  await page.locator('.radio-tag-btn').first().click()
  await page.locator('.radio-station-row').nth(1).click()
  await expect(page.locator('#radio-np-station')).toHaveText('Two FM')
  await expect.poll(async () => (await titles(page)).filter((x) => /FM/.test(x)).length).toBe(2)
})

test('a dead station says why and leaves the player alone', async ({ page }) => {
  mode = 'dead'
  await start(page)
  await page.locator('.radio-station-row').first().click()
  await expect(page.locator('.radio-error')).toContainText('No connection to the server')
  expect((await titles(page)).some((x) => /FM/.test(x))).toBe(false)
})

test('a station that goes away stops with a word about it', async ({ page }) => {
  mode = 'ends'
  await start(page)
  await page.locator('.radio-station-row').first().click()
  await expect(page.getByText('One FM is off the air')).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('#main-window')).toHaveClass(/stop/)
})

test('a station stays in the queue after a restart and plays only when asked', async ({ page }) => {
  await start(page)
  const saved = { id: '1', position: 0, title: 'Radio Stream', artist: 'One FM', duration: 0, source: 'radio', source_id: JSON.stringify({ station: station('One FM'), type: 'audio/mpeg' }) }
  await page.addInitScript((row) => {
    ;(window as any).__E2E_OVERRIDES__.load_session = [row]
  }, saved)
  let connections = 0
  server.on('request', () => connections++)
  await page.reload()
  await expect.poll(async () => (await titles(page)).some((x) => /One FM/.test(x))).toBe(true)
  await page.waitForTimeout(1000)
  expect(connections).toBe(0)
  await page.locator('#main-window #play').click()
  await expect.poll(() => seconds(page), { timeout: 10_000 }).toBeGreaterThan(1)
})
