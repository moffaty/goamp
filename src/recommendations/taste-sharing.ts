import { invoke } from '@tauri-apps/api/core'
import { t } from '../i18n'
import { askYes } from '../webamp/ask'

/** Whether the taste profile goes to GOAMP users on your local network (off by default). */
export async function getTasteSharing(): Promise<boolean> {
  return !!(await invoke('get_taste_sharing'))
}

export async function setTasteSharing(enabled: boolean): Promise<void> {
  await invoke('set_taste_sharing', { enabled })
}

/** Asks before the first profile leaves this computer. */
export function askTasteSharing(): Promise<boolean> {
  return askYes(
    t('Your liked and most played tracks, with their names, will be sent to GOAMP users on your local network. In return you get recommendations from people with similar taste. Share them?'),
    t('Share'),
  )
}
