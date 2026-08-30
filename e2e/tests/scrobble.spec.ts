// Opt into structural network lockdown, same as the other specs.
import { test, expect } from '../fixtures/network-lockdown'

// The scrobble settings panel opens from GOAMP's own context menu and shows
// the account status the backend returns. This is the layer where the
// frontend calls a command the backend may not have: ScrobbleSettings wraps
// its status reads in try/catch, so a missing command fails silently on
// screen — the same swallow the mood-tabs defect hid behind.
test('the scrobble settings panel opens and shows account status', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  await page.locator('#main-window').click({ button: 'right' })
  const contextMenu = page.locator('#goamp-context-menu')
  await expect(contextMenu).toBeVisible()
  await contextMenu.getByText('Scrobbling', { exact: true }).click()

  const overlay = page.locator('#scrobble-settings-overlay')
  await expect(overlay).toBeVisible()

  // refreshAllStatus() runs on open and renders the shim-served status into
  // the badges. The Last.fm status golden is truthy, so the badge reads
  // "Connected". Asserting on the recorded status the panel actually invoked.
  await expect(page.locator('#lastfm-status-badge')).toHaveText('Connected')

  await page.screenshot({ path: 'e2e/artifacts/scrobble-settings.png', fullPage: true })
})
