/** Names of the player's own buttons, in the interface language. */
import { isMobile } from '../lib/platform'
import { t } from '../i18n'

const tips = (): Record<string, string> => ({
  previous: t('Previous song (Z)'),
  play: t('Play (X)'),
  pause: t('Pause (C or Space)'),
  stop: t('Stop (V)'),
  next: t('Next song (B)'),
  eject: t('Open files'),
  shuffle: t('Shuffle (S)'),
  repeat: t('Repeat (R)'),
  'equalizer-button': t('Equalizer'),
  'playlist-button': t('Queue'),
  volume: t('Volume'),
  balance: t('Balance: left and right channel'),
  position: t('Move through the song'),
  minimize: t('Minimize'),
  shade: t('Roll up into a strip'),
  close: t('Hide to the tray, music plays on'),
  'button-d': t('Double size'),
  'option-context': t('GOAMP menu'),
})

/** Webamp draws its buttons anew now and then, so each is named when pointed at. */
export function initSkinTips(): void {
  const names = tips()
  const name = (el: Element | null | undefined) => {
    const hit = el?.closest?.('#main-window [id]')
    const text = hit && names[hit.id]
    if (!hit || !text) return
    // The window that has the button carries the title for the whole of it.
    for (const e of [hit, ...hit.querySelectorAll('[title]')]) if (e.getAttribute('title') !== text) e.setAttribute('title', text)
    hit.setAttribute('aria-label', text)
  }
  document.querySelectorAll('#main-window [id]').forEach(name)
  if (isMobile()) return
  document.addEventListener('mouseover', (e) => name(e.target as Element), true)
}
