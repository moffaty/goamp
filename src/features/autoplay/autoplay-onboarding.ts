/**
 * One-time onboarding card shown the first time the user enables Autoplay.
 * Explains the L / D / N rating hotkeys. Dismissed via the button or by
 * pressing one of those keys. Persistence flag is in localStorage so it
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
    width: '360px',
  })

  const body = document.createElement('div')
  body.className = 'gr-body'
  body.innerHTML = `
    <div>${t("When your album or playlist ends, similar music keeps playing. Rate it and GOAMP learns your taste.")}</div>
    <div class="gr-list">
      <div class="gr-row"><span class="gr-btn gr-btn--sm gr-mono" style="width:24px;justify-content:center">L</span><span class="gr-row-title">${t("Like: more tracks like this")}</span></div>
      <div class="gr-row"><span class="gr-btn gr-btn--sm gr-mono" style="width:24px;justify-content:center">D</span><span class="gr-row-title">${t("Dislike: this track never comes back")}</span></div>
      <div class="gr-row"><span class="gr-btn gr-btn--sm gr-mono" style="width:24px;justify-content:center">N</span><span class="gr-row-title">${t("Normal: no opinion, stops the prompt")}</span></div>
    </div>
    <div class="gr-hint">${t("Every few tracks a prompt with these buttons asks about the current one.")}</div>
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
