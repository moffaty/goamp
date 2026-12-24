/**
 * First-run card: the one place a new user sees what GOAMP can do without
 * knowing the hotkeys. Search YouTube, start a radio from a few styles, or
 * open a folder. The card goes away for good after the first action or the
 * close button (flag in localStorage).
 *
 * It also explains the L / D / N rating keys, so starting the radio from here
 * replaces the separate "Autoplay is on" card (see autoplay-onboarding.ts).
 *
 * The card is UI only: what each action does is passed in, which keeps it
 * testable without Webamp or the backend.
 */
import { isMobile } from '../lib/platform'
import { retroPanel, setTone, errorText, mountPanel } from '../webamp/retro-ui'
import { escapeHtml, wireEscape } from '../lib/ui-utils'
import { t } from '../i18n'

export const WELCOME_KEY = 'goamp:welcomed'
export const WELCOME_ID = 'goamp-welcome'

/** Styles offered as radio seeds. Broad, well-covered on YouTube. */
export const STARTER_GENRES = [
  'Synthwave', 'Lo-fi', 'Jazz', 'House', 'Rock',
  'Hip-hop', 'Ambient', 'Metal', 'Indie', 'Classical',
] as const

/** At most this many styles seed the radio; more makes it vague. */
export const MAX_PICKS = 5

const WIDTH = 320
const GAP = 12

export interface WelcomeActions {
  /** Open real search with this query. */
  search(query: string): void
  /** Queue seed tracks for these terms and turn autoplay on. Rejects with a
   *  message the card shows when nothing could be found. */
  startRadio(seeds: string[]): Promise<void>
  /** Open local music: a folder on desktop, files on a phone. */
  openFolder(): void
}

export function isWelcomed(): boolean {
  return localStorage.getItem(WELCOME_KEY) === '1'
}

/**
 * Show the card only on a fresh start: never seen before, and the playlist
 * holds nothing real (only the data: placeholder row, or nothing at all).
 */
export function shouldShowWelcome(playlistUrls: string[]): boolean {
  if (isWelcomed()) return false
  return playlistUrls.every((u) => u.startsWith('data:'))
}

/** Mark the card as seen and remove it. */
export function dismissWelcome(): void {
  localStorage.setItem(WELCOME_KEY, '1')
  document.getElementById(WELCOME_ID)?.remove()
}

/**
 * Render the card. `anchors` are the player windows it should sit beside;
 * with no room beside them it falls back to the retro panel's default spot.
 * Returns the card, or null if it is already shown or was dismissed before.
 */
export function showWelcomeCard(actions: WelcomeActions, anchors: Element[] = []): HTMLElement | null {
  if (isWelcomed() || document.getElementById(WELCOME_ID)) return null

  const { panel, body } = retroPanel({
    id: WELCOME_ID,
    title: t('Welcome to GOAMP'),
    width: WIDTH,
    onClose: () => dismissWelcome(),
    closeId: `${WELCOME_ID}-close`,
    closeLabel: t("Close welcome"),
  })
  panel.setAttribute('role', 'dialog')
  wireEscape(panel, dismissWelcome)
  panel.setAttribute('aria-label', t("Welcome to GOAMP"))

  body.innerHTML = `
    <section class="gr-section">
      <label class="gr-section-title" for="${WELCOME_ID}-query">${t("Find something to play")}</label>
      <form id="${WELCOME_ID}-search" class="gr-row-inline">
        <input id="${WELCOME_ID}-query" class="gr-input" type="text" autocomplete="off"
               placeholder="${t("Artist, song or album URL")}" />
        <button type="submit" class="gr-btn">${t("Search")}</button>
      </form>
    </section>
    <section class="gr-section">
      <span class="gr-section-title">${t("Or start a radio from styles you like")}</span>
      <div class="gr-chips" role="group" aria-label="${t("Styles")}">
        ${STARTER_GENRES.map((g) => `<button type="button" class="gr-btn gr-btn--sm" data-genre="${escapeHtml(g)}" aria-pressed="false">${escapeHtml(g)}</button>`).join('')}
      </div>
      <button id="${WELCOME_ID}-radio" type="button" class="gr-btn gr-btn--primary gr-btn--block">${t("Start radio for my taste")}</button>
      <span class="gr-hint">${t("While it plays, rate tracks with L (like), D (dislike) or N (no opinion) and the radio learns.")}</span>
      <div id="${WELCOME_ID}-msg" class="gr-msg" role="status"></div>
    </section>
    <div class="gr-row-inline">
      <span class="gr-meta">${t("Have your own files?")}</span>
      <button id="${WELCOME_ID}-folder" type="button" class="gr-link">${isMobile() ? t('Open files') : t('Open a folder (Ctrl+O)')}</button>
    </div>
  `

  const input = body.querySelector<HTMLInputElement>(`#${WELCOME_ID}-query`)!
  const msg = body.querySelector(`#${WELCOME_ID}-msg`)
  const radioBtn = body.querySelector<HTMLButtonElement>(`#${WELCOME_ID}-radio`)!
  const picked = (): string[] =>
    [...body.querySelectorAll<HTMLElement>('[data-genre][aria-pressed="true"]')].map((b) => b.dataset.genre!)

  body.querySelector(`#${WELCOME_ID}-search`)!.addEventListener('submit', (e) => {
    e.preventDefault()
    const q = input.value.trim()
    if (!q) {
      input.focus()
      return
    }
    dismissWelcome()
    actions.search(q)
  })

  body.querySelectorAll<HTMLButtonElement>('[data-genre]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const on = btn.getAttribute('aria-pressed') !== 'true'
      if (on && picked().length >= MAX_PICKS) {
        setTone(msg, t("Up to {MAX_PICKS} styles", { MAX_PICKS }), 'muted')
        return
      }
      btn.setAttribute('aria-pressed', String(on))
      btn.classList.toggle('is-on', on)
      setTone(msg, '', 'info')
    })
  })

  radioBtn.addEventListener('click', async () => {
    // Styles first; a typed artist works as a seed too.
    const seeds = picked()
    const typed = input.value.trim()
    if (seeds.length === 0 && typed) seeds.push(typed)
    if (seeds.length === 0) {
      setTone(msg, t("Pick at least one style, or type an artist above"), 'muted')
      return
    }
    radioBtn.disabled = true
    setTone(msg, t("Finding tracks"), 'info')
    try {
      await actions.startRadio(seeds)
      dismissWelcome()
    } catch (e) {
      radioBtn.disabled = false
      setTone(msg, errorText(e), 'error')
    }
  })

  body.querySelector(`#${WELCOME_ID}-folder`)!.addEventListener('click', () => {
    dismissWelcome()
    actions.openFolder()
  })

  mountPanel(panel)
  placeBeside(panel, anchors)
  panel.style.display = 'flex'
  return panel
}

/**
 * Put the card to the right of the player windows, or to their left when the
 * right side has no room. In a window too narrow for either, it goes under
 * the first anchor (the main window) and scrolls, so the player's own
 * controls stay reachable. With no visible anchor it keeps the default spot.
 */
export function placeBeside(panel: HTMLElement, anchors: Element[]): void {
  if (panel.classList.contains('gr-skin')) return
  const rects = anchors.map((a) => a.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
  if (rects.length === 0) return
  const left = Math.min(...rects.map((r) => r.left))
  const right = Math.max(...rects.map((r) => r.right))
  const top = Math.min(...rects.map((r) => r.top))
  let x: number
  let y = Math.max(8, top)
  if (right + GAP + WIDTH <= window.innerWidth) x = right + GAP
  else if (left - GAP - WIDTH >= 0) x = left - GAP - WIDTH
  else {
    const main = rects[0]
    x = Math.max(8, Math.min(main.left, window.innerWidth - WIDTH - 8))
    y = main.bottom + GAP / 2
    panel.style.maxHeight = `${Math.max(120, Math.round(window.innerHeight - y - 8))}px`
  }
  panel.style.left = `${Math.round(x)}px`
  panel.style.top = `${Math.round(y)}px`
}
