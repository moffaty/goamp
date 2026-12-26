/**
 * What an empty queue shows: where to get music, as buttons. It is not a
 * track, so it has no number or length, and it goes when music comes.
 */
import { t } from '../i18n'
import { isMobile } from '../lib/platform'
import { retroIcon } from '../webamp/retro'
import { ensureRetroStyles } from '../webamp/retro-ui'
import { applySkinColors, ensureSkinStyles } from '../webamp/skin-window'
import { toggleSearchOverlay } from '../youtube/SearchOverlay'
import { toggleRadioPanel } from '../radio/RadioPanel'
import { togglePlaylistPanel } from '../playlists/PlaylistPanel'
import { openFiles } from '../webamp/file-actions'

interface Store {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(cb: () => void): () => void
}

const STYLES = `
.empty-queue { display: flex; flex-direction: column; align-items: stretch; justify-content: center; gap: 8px; padding: 8px; box-sizing: border-box; background: var(--gr-deep); color: var(--gr-text); font: 11px/14px var(--gr-font); text-align: center; overflow: hidden; }
.empty-queue-buttons { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
.empty-queue .gr-btn { justify-content: flex-start; gap: 4px; min-width: 0; padding: 0 4px; overflow: hidden; white-space: nowrap; font-size: 11px; }
#webamp .playlist-middle-center { position: relative; }
#webamp .playlist-middle-center > .empty-queue { position: absolute; inset: 0; z-index: 1; }
.phone-queue-list > .empty-queue { min-height: 100%; padding: 16px; gap: 16px; font-size: 15px; line-height: 20px; }
.phone-queue-list > .empty-queue .gr-btn { height: 52px; font-size: 14px; padding: 0 12px; gap: 8px; }
`

export function emptyQueue(webamp: any): HTMLElement {
  ensureRetroStyles()
  ensureSkinStyles()
  if (!document.getElementById('goamp-empty-queue-styles')) {
    const style = document.createElement('style')
    style.id = 'goamp-empty-queue-styles'
    style.textContent = STYLES
    document.head.append(style)
  }
  const box = document.createElement('div')
  box.className = 'empty-queue goamp-skin-colors'
  const text = document.createElement('div')
  text.textContent = t('Your music will be here')
  const buttons = document.createElement('div')
  buttons.className = 'empty-queue-buttons'
  // On a phone these are tabs.
  const tab = (name: string, open: () => void) => () =>
    isMobile() ? document.querySelector<HTMLElement>(`#phone-tabs [data-tab="${name}"]`)?.click() : open()
  for (const [label, icon, run] of [
    [t('Find music'), 'search', tab('search', () => toggleSearchOverlay())],
    [t('Open Files'), 'folder', () => void openFiles(webamp)],
    [t('Radio'), 'radio', tab('radio', () => toggleRadioPanel())],
    [t('Playlists'), 'note', tab('music', () => void togglePlaylistPanel())],
  ] as [string, string, () => void][]) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'gr-btn'
    b.innerHTML = `<span class="gr-icon">${retroIcon(icon)}</span>`
    b.append(label)
    // Webamp moves a pressed window in the page, and the browser then drops the
    // click: the end of the press counts. A click without one is the keyboard.
    // Later, because a window that opens now would take this for one outside.
    b.addEventListener('pointerup', (e) => { if (e.button === 0) setTimeout(run) })
    b.addEventListener('click', (e) => { if (e.detail === 0) setTimeout(run) })
    buttons.append(b)
  }
  box.append(text, buttons)
  // Not a click on the player's own list.
  for (const type of ['mousedown', 'dblclick', 'contextmenu']) box.addEventListener(type, (e) => e.stopPropagation())
  applySkinColors(box)
  return box
}

export function initEmptyQueue(webamp: unknown): () => void {
  const store = (webamp as { store?: Store } | null)?.store
  if (!store) return () => {}
  let box: HTMLElement | null = null
  let waiting = false
  const draw = () => {
    waiting = false
    const { playlist } = store.getState()
    if (playlist.trackOrder.length > 0) {
      box?.remove()
      box = null
      // Load the first track, so that Play plays it.
      if (playlist.currentTrack == null) store.dispatch({ type: 'BUFFER_TRACK', id: playlist.trackOrder[0] })
      return
    }
    if (isMobile()) return // src/phone/queue.ts
    const list = document.querySelector('#playlist-window .playlist-middle-center')
    if (!list) return
    box ??= emptyQueue(webamp)
    // Webamp makes the window anew when it is opened again.
    if (box.parentElement !== list) list.append(box)
  }
  // Webamp adds tracks one by one, starts one, and draws after that.
  const later = () => {
    if (waiting) return
    waiting = true
    setTimeout(draw)
  }
  later()
  return store.subscribe(later)
}
