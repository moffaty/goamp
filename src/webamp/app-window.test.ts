import { describe, it, expect, vi, beforeEach } from 'vitest'

const win = vi.hoisted(() => ({ hide: vi.fn(async () => {}), minimize: vi.fn(async () => {}) }))
const calls = vi.hoisted(() => [] as string[])
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => {}) }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => win }))
vi.mock('@tauri-apps/plugin-process', () => ({ exit: vi.fn(async () => { calls.push('exit') }) }))
vi.mock('../playlists/session', () => ({ saveSessionNow: vi.fn(async () => { calls.push('save') }) }))

import { hideToTray, initWindowButtons, quitApp } from './app-window'

describe('app window', () => {
  beforeEach(() => { calls.length = 0 })

  it('hides to the tray and saves the queue', () => {
    hideToTray()
    expect(win.hide).toHaveBeenCalled()
    expect(calls).toEqual(['save'])
  })

  it('saves the queue before it quits', async () => {
    await quitApp()
    expect(calls).toEqual(['save', 'exit'])
  })

  it('wires the minimize button', () => {
    let press = () => {}
    initWindowButtons({ onMinimize: (cb) => { press = cb } })
    press()
    expect(win.minimize).toHaveBeenCalled()
  })
})
