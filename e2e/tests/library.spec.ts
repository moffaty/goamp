// Opt into structural network lockdown, same as the other specs.
import { test, expect } from '../fixtures/network-lockdown'

// The library opens from its shortcut, lists what the backend knows, searches
// in the backend, and plays a track without dropping the playlist.
test('the Library panel lists, searches and plays tracks', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Control+b')

  const list = page.locator('#lib-tracks')
  await expect(list).toContainText('Roads')
  await expect(list).toContainText('Portishead · Dummy')
  await expect(page.locator('#lib-folders')).toContainText('/goamp-seed/music')

  await page.locator('#lib-query').fill('massive angel')
  type Call = { command: string; args?: Record<string, unknown> }
  const calls = () => page.evaluate(() => (window as unknown as { __E2E_CALLS__?: Call[] }).__E2E_CALLS__ ?? [])
  await expect.poll(async () => (await calls()).some(
    (c) => c.command === 'library_search' && c.args?.query === 'massive angel',
  )).toBe(true)

  await list.getByText('Angel').click()
  await expect(page.locator('#playlist-window')).toContainText('Massive Attack - Angel')
  // The next pick joins the queue instead of replacing it.
  await list.getByText('Roads').click()
  await expect(page.locator('#playlist-window')).toContainText('Portishead - Roads')
  await expect(page.locator('#playlist-window')).toContainText('Massive Attack - Angel')

  await page.screenshot({ path: 'e2e/artifacts/library-panel.png', fullPage: true })
})
