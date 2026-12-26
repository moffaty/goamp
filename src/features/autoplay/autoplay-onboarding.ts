/**
 * One-time onboarding card shown the first time the user enables Autoplay.
 * Says what it does. Dismissed via the button or by rating a song. Persistence flag is in localStorage so it
 * never re-appears.
 */

const ONBOARDED_KEY = 'autoplay:onboarded'
const OVERLAY_ID = 'goamp-autoplay-onboarding'

import { retroWindow } from '../../webamp/retro'
import { t } from '../../i18n'

/** Show the onboarding once. Subsequent calls are no-ops. */
export function showOnboardingOnce(): void {
  if (localStorage.getItem(ONBOARDED_KEY) === '1') return
  if (document.getElementById(OVERLAY_ID)) return
  render()
}

function render(): void {
  const card = document.createElement('div')
  card.id = OVERLAY_ID
  card.className = 'gr-panel'
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-label', t("Autoplay is on"))
  Object.assign(card.style, {
    position: 'fixed',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    zIndex: '999995',
    width: '320px',
    maxWidth: 'calc(100vw - 16px)',
  })

  const body = document.createElement('div')
  body.className = 'gr-body'
  body.innerHTML = `
    <div>${t("When the queue ends, similar music plays. Mark what you like, and it fits you better.")}</div>
    <div class="gr-row-inline" style="justify-content:flex-end">
      <button id="${OVERLAY_ID}-ok" class="gr-btn gr-btn--primary">${t("Got it")}</button>
    </div>
  `
  card.appendChild(retroWindow({ title: t('Autoplay is on'), onClose: () => dismissOnboarding(), dragTarget: card }, body))

  card.querySelector(`#${OVERLAY_ID}-ok`)?.addEventListener('click', () => dismissOnboarding())
  document.body.appendChild(card)
}

/** Mark onboarding as seen and remove the overlay (if present). */
export function dismissOnboarding(): void {
  localStorage.setItem(ONBOARDED_KEY, '1')
  document.getElementById(OVERLAY_ID)?.remove()
}

/** True when the user has seen and dismissed the onboarding card. */
export function isOnboarded(): boolean {
  return localStorage.getItem(ONBOARDED_KEY) === '1'
}
