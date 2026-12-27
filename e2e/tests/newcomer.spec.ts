import { test, expect, type Page } from '../fixtures/network-lockdown'

// Help for people who never used Winamp (src/onboarding/hints.ts).
async function boot(page: Page, { welcomed = true, lang = 'en' } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(([seen, l]) => {
    if (seen) localStorage.setItem('goamp:welcomed', '1')
    localStorage.setItem('goamp:lang', l as string)
  }, [welcomed, lang] as const)
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
}
const card = (page: Page) => page.locator('#goamp-hint')

test('after the first start a card points at the menu, and the tour ends where it says', async ({ page }) => {
  await boot(page, { welcomed: false })
  await page.locator('#goamp-welcome').getByRole('button', { name: 'Skip' }).first().click()
  await expect(card(page)).toContainText('Everything else is in this menu')
  await page.screenshot({ path: 'e2e/artifacts/hint-first.png' })
  await card(page).getByRole('button', { name: 'Show me the player' }).click()
  for (const n of [1, 2, 3]) {
    await expect(card(page)).toContainText(`${n} of 4`)
    await page.screenshot({ path: `e2e/artifacts/hint-tour-${n}.png` })
    await card(page).getByRole('button', { name: 'Next step' }).click()
  }
  await card(page).getByRole('button', { name: 'Done' }).click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('#goamp-autoplay-status')).toContainText('repeat the tour in Settings')
})

for (const lang of ['en', 'ru']) {
  test(`the empty queue offers where to get music (${lang})`, async ({ page }) => {
    await boot(page, { lang })
    const empty = page.locator('#playlist-window .empty-queue')
    await expect(empty).toBeVisible()
    await expect(page.locator('#playlist-window .track-cell')).toHaveCount(0)
    const cut = await empty.locator('button').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent))
    expect(cut).toEqual([])
    await page.locator('#playlist-window').screenshot({ path: `e2e/artifacts/empty-queue-${lang}.png` })
    await empty.locator('button').first().click()
    await expect(page.locator('#yt-search-overlay')).toBeVisible()
  })
}

test('opening the menu closes the card', async ({ page }) => {
  await boot(page, { welcomed: false })
  await page.locator('#goamp-welcome').getByRole('button', { name: 'Skip' }).first().click()
  await expect(card(page)).toBeVisible()
  await page.locator('#main-window #option-context').click()
  await expect(page.locator('#goamp-context-menu')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
})

test('F1 lists the keys and finds one', async ({ page }) => {
  await boot(page, { lang: 'ru' })
  await page.keyboard.press('F1')
  const keys = page.locator('#keys-panel')
  await expect(keys).toBeVisible()
  await expect(keys.getByText('Пауза и продолжение')).toBeVisible()
  await expect(keys.getByText('Предыдущий')).toBeHidden()
  await page.screenshot({ path: 'e2e/artifacts/keys.png' })
  await keys.locator('#keys-find').fill('эквалайзер')
  await expect(keys.getByText('Окно эквалайзера')).toBeVisible()
  await expect(keys.getByText('Пауза и продолжение')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(keys).toHaveCount(0)
})

test('the player buttons speak Russian and EQ opens the rolled-up equalizer', async ({ page }) => {
  await boot(page, { lang: 'ru' })
  await page.locator('#main-window #next').hover()
  await expect(page.locator('#main-window #next')).toHaveAttribute('title', 'Следующая песня (B)')
  const eq = page.locator('#equalizer-window')
  const before = (await eq.boundingBox())!.height
  await page.locator('#main-window #equalizer-button').click()
  await expect.poll(async () => (await eq.boundingBox())?.height ?? 0).toBeGreaterThan(before * 3)
})

test('pausing with the mouse many times earns one hint about Space', async ({ page }) => {
  await boot(page)
  for (let i = 0; i < 5; i++) await page.locator('#main-window #pause').click()
  await expect(card(page)).toContainText('Space pauses and plays too')
  await card(page).getByRole('button', { name: 'Got it' }).click()
  for (let i = 0; i < 3; i++) await page.locator('#main-window #pause').click()
  await expect(card(page)).toHaveCount(0)
})

test('a letter key says what it did', async ({ page }) => {
  await boot(page)
  await page.locator('#main-window #marquee').click()
  await page.keyboard.press('s')
  await expect(page.locator('#goamp-autoplay-status')).toHaveText('Shuffle is on, key S')
})

test('the card for newcomers makes way for a window opened meanwhile', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('#goamp-welcome')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#goamp-hint')).toBeVisible()
  await page.keyboard.press('Control+i')
  await expect(page.locator('.goamp-skin-window:visible')).toHaveCount(1)
  await expect(page.locator('#goamp-hint')).toHaveCount(0)
})
