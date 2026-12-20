/**
 * Small persistent prompt asking the user to rate the currently playing track.
 *
 * Lives in its own DOM element so the busy autoplay-status line can't
 * overwrite it. The buttons do what the L / D / N keys do, so rating does not
 * depend on knowing the keys. Stays visible until the user rates the track
 * (or hideRateNudge is called explicitly).
 */

import { ensureRetroStyles } from '../../webamp/retro-ui'
import { retroIcon } from '../../webamp/retro'
import { t } from '../../i18n'

export type RateKey = 'l' | 'd' | 'n'

let el: HTMLElement | null = null
let onRate: ((k: RateKey) => void) | null = null

function ensureEl(): HTMLElement {
  // The cached node may have been detached by tests or external clearing —
  // re-create when the cached reference is no longer in the DOM.
  if (el && el.isConnected) return el
  ensureRetroStyles()
  el = document.createElement('div')
  el.id = 'goamp-autoplay-nudge'
  el.className = 'gr-panel gr-row-inline'
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', t("Rate this track"))
  Object.assign(el.style, {
    position: 'fixed',
    left: '8px',
    bottom: '40px',
    padding: '4px 8px',
    zIndex: '999991',
    maxWidth: '360px',
  })
  el.innerHTML = `
    <span class="gr-label">${t("Rate this track")}</span>
    <button class="gr-btn gr-btn--sm" data-rate="l" title="${t("Like (L)")}"><span class="gr-icon">${retroIcon('up')}</span>${t("Like")}</button>
    <button class="gr-btn gr-btn--sm" data-rate="d" title="${t("Never play again (D)")}"><span class="gr-icon">${retroIcon('down')}</span>${t("Dislike")}</button>
    <button class="gr-btn gr-btn--sm" data-rate="n" title="${t("No opinion (N)")}">${t("Skip")}</button>
  `
  el.addEventListener('click', (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-rate]')?.dataset.rate as RateKey | undefined
    if (k && onRate) onRate(k)
  })
  document.body.appendChild(el)
  return el
}

/** Show the prompt. `rate` runs when a button is clicked. */
export function showRateNudge(rate?: (k: RateKey) => void): void {
  onRate = rate ?? null
  const e = ensureEl()
  e.style.display = 'flex'
}

export function hideRateNudge(): void {
  if (el) el.style.display = 'none'
}
