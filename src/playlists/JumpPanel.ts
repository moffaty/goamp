/**
 * "Find in the queue" (J, as in Winamp): type a part of a name, Enter plays it.
 * The queue stays as it is.
 */
import { retroPanel, mountPanel, mobileStack } from '../webamp/retro-ui'
import { isMobile } from '../lib/platform'
import { wireEscape } from '../lib/ui-utils'
import { t } from '../i18n'

const LIMIT = 200

interface Row { id: number; n: number; text: string }

let close: (() => void) | null = null

/** The queue's tracks that have every typed word in their name. */
export function findInQueue(state: any, query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return ((state?.playlist?.trackOrder ?? []) as number[])
    .map((id, i) => {
      const x = state.tracks?.[id]
      return { id, n: i + 1, url: String(x?.url ?? ''), text: [x?.artist, x?.title ?? x?.defaultName].filter(Boolean).join(' - ') }
    })
    // The row an empty player shows is a hint, not music.
    .filter((r) => !r.url.startsWith('data:') && words.every((w) => r.text.toLowerCase().includes(w)))
    .map(({ id, n, text }) => ({ id, n, text }))
}

export function toggleJumpPanel(webamp: unknown) {
  if (close) return close()
  const store = (webamp as any)?.store
  if (!store) return
  const win = retroPanel({
    id: 'jump-panel',
    title: t('Find in the queue'),
    width: 340,
    onClose: () => close?.(),
    closeId: 'jump-close',
    closeLabel: t('Close Find in the queue'),
  })
  win.body.innerHTML = `
    <input id="jump-input" class="gr-input" type="text" autocomplete="off" placeholder="${t('Artist or title')}" aria-label="${t('Artist or title')}" />
    <div id="jump-list" class="gr-list" role="listbox" style="height:240px"></div>
    <div id="jump-status" class="gr-hint" role="status"></div>`
  mountPanel(win.panel)
  win.panel.style.display = 'flex'
  const input = win.body.querySelector<HTMLInputElement>('#jump-input')!
  const list = win.body.querySelector<HTMLElement>('#jump-list')!
  const status = win.body.querySelector<HTMLElement>('#jump-status')!
  let rows: Row[] = []
  let at = 0

  const mark = () => {
    ;[...list.children].forEach((el, i) => {
      el.classList.toggle('is-active', i === at)
      el.setAttribute('aria-selected', String(i === at))
    })
    list.children[at]?.scrollIntoView?.({ block: 'nearest' })
  }
  const play = (row: Row | undefined) => {
    if (!row) return
    store.dispatch({ type: 'PLAY_TRACK', id: row.id })
    close?.()
  }
  const render = () => {
    const state = store.getState()
    const all = findInQueue(state, input.value)
    rows = all.slice(0, LIMIT)
    // Opens on the track that is playing.
    at = input.value.trim() ? 0 : Math.max(0, rows.findIndex((r) => r.id === state.playlist.currentTrack))
    list.replaceChildren(...rows.map((r) => {
      const el = document.createElement('div')
      el.className = 'gr-row'
      el.setAttribute('role', 'option')
      const n = document.createElement('span')
      n.className = 'gr-row-meta'
      n.textContent = String(r.n)
      const name = document.createElement('span')
      name.className = 'gr-row-title'
      name.textContent = r.text
      el.append(n, name)
      el.addEventListener('click', () => play(r))
      return el
    }))
    status.textContent = all.length
      ? `${t('Found: {n}', { n: all.length })}${isMobile() ? '' : `. ${t('Enter plays the marked track')}`}`
      : input.value.trim() ? t('Nothing found. Try other words') : t('The queue is empty')
    mark()
  }
  input.addEventListener('input', render)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') play(rows[at])
    else if (e.key === 'ArrowDown') at = Math.min(rows.length - 1, at + 1)
    else if (e.key === 'ArrowUp') at = Math.max(0, at - 1)
    else return
    e.preventDefault()
    mark()
  })
  const stop = wireEscape(win.panel, () => close?.())
  close = () => {
    close = null
    stop()
    const el = win.panel
    el.style.display = 'none'
    mobileStack.remove('jump-panel')
    // A skin window lives in a positioned wrapper of its own.
    if (el.classList.contains('gr-skin')) el.parentElement?.remove()
    else el.remove()
  }
  render()
  input.focus()
}
