import { test, expect } from '@playwright/test'

test('the computer asks about a phone, then does what it wants', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('goamp:welcomed', '1'))
  await page.goto('/')
  await expect(page.locator('#main-window')).toBeVisible({ timeout: 15_000 })
  const emit = (event: string, payload: unknown) =>
    page.evaluate(([e, p]) => (window as any).__E2E_EMIT__(e, p), [event, payload] as const)
  const sent = (command: string) =>
    page.evaluate((c) => (window as any).__E2E_CALLS__.filter((x: any) => x.command === c).map((x: any) => x.args), command)

  await emit('lan-remote-ask', { id: 7, name: 'Pixel 8', code: '482913' })
  const ask = page.locator('dialog.goamp-ask')
  await expect(ask).toContainText('Pixel 8')
  await expect(ask.locator('.goamp-ask-code')).toHaveText('482 913')
  // It comes unasked: Enter must not let anyone in.
  await expect(ask.getByRole('button', { name: 'Do not allow' })).toBeFocused()
  await page.screenshot({ path: 'e2e/artifacts/remote-ask.png' })
  await ask.getByRole('button', { name: 'Allow', exact: true }).click()
  expect(await sent('lan_remote_answer')).toEqual([{ id: 7, allow: true }])

  // The phone gives up: the question goes with it.
  await emit('lan-remote-ask', { id: 8, name: 'Pixel 8', code: '111222' })
  await expect(ask).toBeVisible()
  await emit('lan-remote-ask-over', 8)
  await expect(ask).toHaveCount(0)

  await emit('lan-remote-connected', ['Pixel 8'])
  await expect.poll(async () => (await sent('lan_remote_state')).length).toBeGreaterThan(0)
  await emit('lan-remote-cmd', { c: 'volume', v: 13 })
  await expect.poll(async () => (await sent('lan_remote_state')).at(-1).playing.volume).toBe(13)
})
