import { test, expect } from '../fixtures/network-lockdown'

// The lyrics window opens from its shortcut and from the menu, and closes
// from the shortcut or its button.

test('Ctrl+L opens and closes the lyrics window', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  const panel = page.locator('#lyrics-panel')

  await page.keyboard.press('Control+l')
  await expect(panel).toBeVisible()
  await expect(page.locator('#lyrics-msg')).toHaveText('Nothing is playing')

  await page.keyboard.press('Control+l')
  await expect(panel).toBeHidden()
})

test('the menu opens lyrics and the close button closes them', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })

  await page.locator('#main-window').click({ button: 'right' })
  const menu = page.locator('#goamp-context-menu')
  await expect(menu).toBeVisible()
  await menu.getByText('Lyrics', { exact: true }).click()
  await expect(page.locator('#lyrics-panel')).toBeVisible()

  await page.getByRole('button', { name: 'Close Lyrics' }).click()
  await expect(page.locator('#lyrics-panel')).toBeHidden()
})
