/**
 * Small on-screen status line for the infinite-playlist (Autoplay) feature.
 *
 * Production builds have no devtools, so without this the user cannot tell
 * whether autoplay is enabled, working, or silently failing. Every refill
 * cycle reports here.
 */

import { t } from '../../i18n'
import { ensureRetroStyles } from '../../webamp/retro-ui'

let el: HTMLElement | null = null
let hideTimer: ReturnType<typeof setTimeout> | null = null

function ensureEl(): HTMLElement {
  // Re-create when the cached reference has been detached from the DOM.
  if (el && el.isConnected) return el
  el = document.createElement('div')
  ensureRetroStyles()
  el.id = 'goamp-autoplay-status'
  el.className = 'gr-lcd'
  el.setAttribute('role', 'status')
  Object.assign(el.style, {
    position: 'fixed',
    left: '8px',
    bottom: '8px',
    padding: '4px 8px',
    zIndex: '999990',
    pointerEvents: 'none',
    maxWidth: '340px',
  })
  document.body.appendChild(el)
  return el
}

/** Under the player's windows, or over them when there is no room below. */
function placeByPlayer(e: HTMLElement): void {
  const boxes = ['main-window', 'equalizer-window', 'playlist-window']
    .map((id) => document.getElementById(id)?.getBoundingClientRect())
    .filter((r): r is DOMRect => !!r && r.width > 0)
  if (boxes.length === 0) return
  const main = boxes[0]!
  const under = Math.max(...boxes.map((r) => r.bottom)) + 4
  const over = Math.min(...boxes.map((r) => r.top)) - e.offsetHeight - 4
  const top = under + e.offsetHeight <= window.innerHeight ? under : Math.max(4, over)
  e.style.bottom = 'auto'
  e.style.top = `${Math.round(top)}px`
  e.style.left = `${Math.round(Math.max(4, Math.min(main.left, window.innerWidth - e.offsetWidth - 4)))}px`
}

/**
 * Show an autoplay status message. `sticky` keeps it visible (e.g. while a
 * refill is in progress); otherwise it auto-hides after a few seconds.
 */
export function showAutoplayStatus(text: string, sticky = false): void {
  showStatus(t("Autoplay: {text}", { text }), sticky)
}

/**
 * Show a message in the status line, without the autoplay prefix. An `action`
 * is a button beside it, and the message stays long enough to press it.
 */
export function showStatus(text: string, sticky = false, action?: { label: string; run: () => void }): void {
  const e = ensureEl()
  const old = e.querySelector('button')
  // Progress changes the text many times: a click must not miss the button.
  if (action && old?.textContent === action.label && old.previousSibling) {
    old.previousSibling.textContent = text
    old.onclick = press(action.run)
  } else {
    e.textContent = text
    if (action) {
      const b = document.createElement('button')
      b.className = 'gr-btn gr-btn--sm'
      b.style.cssText = 'display:block;margin-top:4px;'
      b.textContent = action.label
      b.onclick = press(action.run)
      e.append(b)
    }
  }
  e.style.pointerEvents = action ? 'auto' : 'none'
  e.style.display = 'block'
  placeByPlayer(e)
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
  if (!sticky) {
    hideTimer = setTimeout(() => {
      if (el) el.style.display = 'none'
    }, action ? 15_000 : 5000)
  }
}

const press = (run: () => void) => () => {
  hideAutoplayStatus()
  run()
}

export function hideAutoplayStatus(): void {
  if (el) el.style.display = 'none'
}
