import { test, expect } from '../fixtures/network-lockdown'

async function openMenu(page: any) {
  await page.locator('#main-window').click({ button: 'right' })
  const menu = page.locator('#goamp-context-menu')
  await expect(menu).toBeVisible()
  return menu
}

test('settings window closes on ✕ in a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 })
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  const menu = await openMenu(page)
  await menu.getByText('Settings…', { exact: true }).click()
  await page.locator('#settings-tab-scrobbling').click()
  const overlay = page.locator('#settings-window')
  await expect(overlay).toBeVisible()

  await page.getByRole('button', { name: 'Close Settings' }).click()
  await expect(overlay).toBeHidden()
})

test('radio panel closes on ✕', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  const menu = await openMenu(page)
  await menu.getByText('Internet Radio', { exact: true }).click()
  const panel = page.locator('#radio-panel-overlay')
  await expect(panel).toBeVisible()

  await page.locator('#radio-close').click()
  await expect(panel).toBeHidden()
})

test('settings window reopens after close (toggle flag stays in sync)', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  const overlay = page.locator('#settings-window')

  let menu = await openMenu(page)
  await menu.getByText('Settings…', { exact: true }).click()
  await page.locator('#settings-tab-scrobbling').click()
  await expect(overlay).toBeVisible()
  await page.locator('#settings-close').click()
  await expect(overlay).toBeHidden()

  // reopen
  menu = await openMenu(page)
  await menu.getByText('Settings…', { exact: true }).click()
  await page.locator('#settings-tab-scrobbling').click()
  await expect(overlay).toBeVisible()
})
