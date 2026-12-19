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

// Creating a playlist goes through a native prompt(). Playwright must
// register the dialog handler BEFORE the click, or the page hangs on the
// dialog rather than failing with a useful message.
test('creating a playlist from the panel reaches the backend', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  await page.locator('#main-window').click({ button: 'right' })
  await page.locator('#goamp-context-menu').getByText('Playlists', { exact: true }).click()
  await expect(page.locator('#pl-list')).toBeVisible()

  page.once('dialog', (dialog) => dialog.accept('From The UI'))
  await page.locator('#pl-new-btn').click()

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
