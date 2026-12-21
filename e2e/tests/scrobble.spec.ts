// Opt into structural network lockdown, same as the other specs.
import { test, expect } from '../fixtures/network-lockdown'

// Scrobbling lives in a tab of the Settings window, opened from GOAMP's own
// context menu. Its status reads are wrapped in try/catch, so a command the
// backend does not have fails silently on screen — these specs assert on what
// the shim served (golden data from the real backend) and that nothing the tab
// called was rejected.

async function openScrobbling(page: any) {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  await page.locator('#main-window').click({ button: 'right' })
  const contextMenu = page.locator('#goamp-context-menu')
  await expect(contextMenu).toBeVisible()
  await contextMenu.getByText('Settings…', { exact: true }).click()
  await page.locator('#settings-tab-scrobbling').click()
  await expect(page.locator('#settings-window')).toBeVisible()
  await expect(page.locator('#settings-tab-scrobbling')).toHaveAttribute('aria-selected', 'true')
}

async function rejectionsFor(page: any, commands: string[]) {
  const all = await page.evaluate(() => (window as any).__E2E_REJECTIONS__ ?? [])
  return all.filter((r: { command: string }) => commands.includes(r.command))
}

test('the Scrobbling tab shows the signed-in Last.fm user', async ({ page }) => {
  await openScrobbling(page)

  // lastfm_setup's golden carries the seeded user, so the badge names them and
  // the tab offers Disconnect instead of Connect.
  await expect(page.locator('#lastfm-status-badge')).toHaveText('seed-lastfm-user')
  await expect(page.locator('#lastfm-logout')).toBeVisible()
  await expect(page.locator('#lastfm-connect')).toBeHidden()
  await expect(page.locator('#lb-status-badge')).toHaveText('seed-lb-user')

  expect(await rejectionsFor(page, ['lastfm_setup', 'listenbrainz_get_status'])).toEqual([])
  await page.screenshot({ path: 'e2e/artifacts/scrobble-settings.png', fullPage: true })
})

test('Connect signs in to Last.fm with one button', async ({ page }) => {
  // Start signed out: same golden shape, no user.
  await page.addInitScript(() => {
    ;(window as any).__E2E_OVERRIDES__ = {
      lastfm_setup: { builtin_key: false, custom_key: true, user: null },
    }
  })
  await openScrobbling(page)
  await expect(page.locator('#lastfm-status-badge')).toHaveText('Not connected')

  await page.locator('#lastfm-connect').click()
  await expect(page.locator('#lastfm-msg')).toContainText('Allow GOAMP')
  // The tab polls lastfm_finish_auth every 3 s; its golden is the stand session.
  await expect(page.locator('#lastfm-msg')).toHaveText('Connected as stand-user', { timeout: 10_000 })

  const calls = await page.evaluate(() => (window as any).__E2E_CALLS__ ?? [])
  const finish = calls.find((c: { command: string }) => c.command === 'lastfm_finish_auth')
  expect(finish?.args).toEqual({ token: 'stand-token' })
  expect(
    await rejectionsFor(page, ['lastfm_setup', 'lastfm_begin_auth', 'lastfm_finish_auth']),
  ).toEqual([])
})

test('Disconnect signs out of Last.fm', async ({ page }) => {
  await openScrobbling(page)
  await expect(page.locator('#lastfm-logout')).toBeVisible()

  await page.locator('#lastfm-logout').click()
  await expect(page.locator('#lastfm-msg')).toHaveText('Disconnected')

  const calls = await page.evaluate(() => (window as any).__E2E_CALLS__ ?? [])
  expect(calls.some((c: { command: string }) => c.command === 'lastfm_logout')).toBe(true)
  expect(await rejectionsFor(page, ['lastfm_logout'])).toEqual([])
})
