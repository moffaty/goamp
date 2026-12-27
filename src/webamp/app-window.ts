/**
 * The player's own window buttons. Webamp's ✕ would unmount the whole player
 * and leave an empty transparent window behind, so ✕ hides GOAMP to the tray
 * (music goes on), and the minimize button minimizes the app window.
 */
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { exit } from '@tauri-apps/plugin-process'
import { logEvent } from '../lib/event-log'
import { saveSessionNow } from '../playlists/session'
import { t } from '../i18n'

const failed = (action: string) => (error: unknown) => {
  logEvent('error', `window.${action}`, { error })
}

export function hideToTray(): void {
  // The tray's Quit and a crash both leave the queue as it was here.
  void saveSessionNow()
  document.dispatchEvent(new Event('goamp:hidden'))
  getCurrentWindow().hide().catch(failed('hide'))
}

export async function quitApp(): Promise<void> {
  await saveSessionNow()
  await exit(0).catch(failed('quit'))
}

interface WindowButtons {
  onMinimize?(cb: () => void): unknown
}

export function initWindowButtons(webamp: WindowButtons): void {
  webamp.onMinimize?.(() => void getCurrentWindow().minimize().catch(failed('minimize')))
}

/** The tray menu speaks the interface language. */
export function labelTray(): void {
  const labels = {
    show: t('Show GOAMP'),
    play_pause: t('Play/Pause'),
    next: t('Next'),
    prev: t('Previous'),
    toggle_aot: t('Keep above other windows'),
    toggle_bottom: t('Send behind other windows'),
    quit: t('Quit GOAMP'),
  }
  invoke('set_tray_labels', { labels }).catch(failed('tray_labels'))
}
