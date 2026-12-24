// Opt into structural network lockdown, same as the other specs.
import { test, expect } from '../fixtures/network-lockdown'

// The playlists panel opens from GOAMP's own context menu (the same real
// path panels.spec.ts uses for Charts) and lists what the backend returns.
// This is the layer where the mood-tabs defect lived: PlaylistPanel.ts wraps
// every failure in trackError(...) inside a catch, so a command the backend
// does not have fails silently on screen.
test('the Playlists panel opens and lists the backend\'s playlists', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  await page.locator('#main-window').click({ button: 'right' })
  const contextMenu = page.locator('#goamp-context-menu')
  await expect(contextMenu).toBeVisible()
  await contextMenu.getByText('Playlists', { exact: true }).click()

  // #pl-list is the panel's playlist container (src/playlists/PlaylistPanel.ts).
  const list = page.locator('#pl-list')
  await expect(list).toBeVisible()

  // The shim serves e2e/golden/list_playlists.json, which carries the
  // recorder's seeded playlist.
  await expect(list).toContainText('Seeded Playlist')

  await page.screenshot({ path: 'e2e/artifacts/playlists-panel.png', fullPage: true })
})

// The name is asked in GOAMP's own window: macOS has no native prompt().
test('creating a playlist from the panel reaches the backend', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  await page.locator('#main-window').click({ button: 'right' })
  await page.locator('#goamp-context-menu').getByText('Playlists', { exact: true }).click()
  await expect(page.locator('#pl-list')).toBeVisible()

  await page.locator('#pl-new-btn').click()
  const ask = page.getByRole('dialog', { name: 'Playlist name' })
  // Escape answers the question and leaves the window under it open.
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(page.locator('#pl-list')).toBeVisible()
  await page.locator('#pl-new-btn').click()
  await ask.getByRole('textbox').fill('From The UI')
  await page.keyboard.press('Enter')
  await expect(ask).toHaveCount(0)

  // The shim records every invoke; assert the command actually fired with the
  // name the prompt supplied, rather than asserting on re-rendered DOM the
  // golden response controls.
  const calls = await page.evaluate(() => (window as unknown as {
    __E2E_CALLS__?: Array<{ command: string; args?: Record<string, unknown> }>
  }).__E2E_CALLS__ ?? [])
  const created = calls.filter((c) => c.command === 'create_playlist')
  expect(created).toHaveLength(1)
  expect(created[0].args).toEqual({ name: 'From The UI' })
})

// Playlist files: import reaches the backend with the picked path and says
// what was not found; export passes the open playlist.
test('a playlist file imports and exports from the panel', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as unknown as { __E2E_OPEN_RESULT__?: unknown }).__E2E_OPEN_RESULT__ = '/music/mix.m3u8'
  })
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await page.locator('#main-window').click({ button: 'right' })
  await page.locator('#goamp-context-menu').getByText('Playlists', { exact: true }).click()

  const calls = (command: string) => page.evaluate((c) => ((window as unknown as {
    __E2E_CALLS__?: Array<{ command: string; args?: Record<string, unknown> }>
  }).__E2E_CALLS__ ?? []).filter((x) => x.command === c).map((x) => x.args), command)

  await page.locator('#pl-import-btn').click()
  await expect(page.locator('#pl-status')).toContainText('Imported 1 tracks into Sample M3U')
  await expect(page.locator('#pl-status')).toContainText('not-there.mp3')
  expect(await calls('m3u_import')).toEqual([{ path: '/music/mix.m3u8' }])

  await page.locator('#pl-export-btn').click()
  await expect(page.locator('#pl-status')).toContainText('Tracks saved to the file: 1')
  expect(await calls('m3u_export')).toMatchObject([{ path: '/fixtures/export.m3u8' }])
})
