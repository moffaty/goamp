/** "Keyboard shortcuts" (F1). The commands come from the menu, so they cannot differ from it. */
import { retroPanel, mountPanel } from '../webamp/retro-ui'
import { wireEscape, escapeHtml } from '../lib/ui-utils'
import { shownKeys } from '../onboarding/hints'
import { isDevMode } from './InterfaceSettings'
import { t } from '../i18n'

type Key = [keys: string, what: string]
interface Command { label: string; shortcut?: string }

const main = (): Key[] => [
  [t('Space'), t('Pause and play')],
  ['← →', t('5 seconds back and forward')],
  ['↑ ↓', t('Volume')],
  ['Ctrl+Y', t('Search')],
  ['J', t('Find in the queue')],
  ['L', t('I like it')],
  ['D', t('Not for me, never suggest it again')],
  ['F1', t('This list')],
]
const winamp = (): Key[] => [
  ['Z', t('Previous')],
  ['X', t('Play')],
  ['C', t('Pause')],
  ['V', t('Stop')],
  ['B', t('Next')],
  ['S', t('Shuffle')],
  ['R', t('Repeat')],
  ['N', t('No opinion on the song')],
  ['Alt+W', t('Player window')],
  ['Alt+E', t('Queue window')],
  ['Alt+G', t('Equalizer window')],
]

let win: { panel: HTMLElement; close: () => void } | null = null

export function toggleKeysPanel(commands: Command[]): void {
  if (win) return win.close()
  const { panel, body } = retroPanel({
    id: 'keys-panel',
    title: t('Keyboard shortcuts'),
    width: 340,
    onClose: () => win?.close(),
    closeId: 'keys-close',
  })
  const taken = new Set(main().map(([k]) => k))
  const windows = commands
    .filter((c) => c.shortcut && !taken.has(c.shortcut) && (isDevMode() || !c.shortcut.endsWith('`')))
    .map((c): Key => [c.shortcut!, c.label])
  const groups: [string, Key[], string?][] = [
    [t('Main'), main()],
    [t('Windows'), windows],
    [t('Winamp keys'), winamp(), t('If you used Winamp, they work as before. If not, you can do without them.')],
  ]
  body.innerHTML = `
    <input id="keys-find" class="gr-input" type="text" autocomplete="off" placeholder="${t('Find an action or a key')}" aria-label="${t('Find an action or a key')}" />
    ${groups.map(([name, keys, note], i) => `
      <details class="gr-details" ${i === 0 ? 'open' : ''}>
        <summary>${name}</summary>
        ${note ? `<div class="gr-hint" style="margin-bottom:8px">${note}</div>` : ''}
        ${keys.map(([k, what]) => `<div class="gr-row" data-find="${escapeHtml(`${k} ${what}`.toLowerCase())}" style="cursor:default"><span class="gr-row-title">${escapeHtml(what)}</span><span class="gr-row-meta">${escapeHtml(shownKeys(k))}</span></div>`).join('')}
      </details>`).join('')}
    <div id="keys-none" class="gr-hint" hidden>${t('Nothing found. Try other words')}</div>`
  const find = body.querySelector<HTMLInputElement>('#keys-find')!
  find.addEventListener('input', () => {
    const q = find.value.trim().toLowerCase()
    let any = false
    body.querySelectorAll<HTMLDetailsElement>('details').forEach((d, i) => {
      let here = false
      d.querySelectorAll<HTMLElement>('[data-find]').forEach((r) => {
        const hit = r.dataset.find!.includes(q)
        r.style.display = hit ? '' : 'none'
        here ||= hit
      })
      d.style.display = here ? '' : 'none'
      d.open = q ? here : i === 0
      any ||= here
    })
    body.querySelector<HTMLElement>('#keys-none')!.hidden = any
  })
  mountPanel(panel)
  panel.style.display = 'flex'
  const stop = wireEscape(panel, () => win?.close())
  win = {
    panel,
    close: () => {
      win = null
      stop()
      if (panel.classList.contains('gr-skin')) panel.parentElement?.remove()
      else panel.remove()
    },
  }
  find.focus()
}
