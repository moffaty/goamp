/**
 * GOAMP on a phone: labelled tabs at the bottom, the Winamp main window as the
 * display of the Player tab with finger-sized buttons under it, the queue, and
 * a small player on every other tab. GOAMP's windows open full screen between
 * the top and the tabs (retro-ui.ts), and back returns to the player.
 */
import { applySkinColors, ensureSkinStyles, PHONE_HEAD } from '../webamp/skin-window'
import { ensureRetroStyles, mobileStack, onStackChange, retroPanel, mountPanel } from '../webamp/retro-ui'
import { retroIcon } from '../webamp/retro'
import { toggleSearchOverlay } from '../youtube/SearchOverlay'
import { togglePlaylistPanel } from '../playlists/PlaylistPanel'
import { toggleRadioPanel } from '../radio/RadioPanel'
import { toggleLyricsPanel } from '../lyrics/LyricsPanel'
import { toggleMilkdrop } from '../webamp/milkdrop-controller'
import { ratePlaying } from '../features/autoplay/AutoplayFeature'
import { phoneMenuItems, type MenuItem } from '../webamp/goamp-menu'
import { closeCard } from '../onboarding/hint-card'
import { t } from '../i18n'
import { TITLE_HEIGHT, playerTop } from '../webamp/mobile-layout'
import { paintBars } from './bars'
import { ACTIONS_HEIGHT, DECK_HEIGHT, ensurePhoneStyles } from './styles'
import { deckHtml, paintButtons } from './sprites'
import { initRemote, openComputers } from './remote'
import { mountQueue, nameOf, type Store } from './queue'

type Tab = 'player' | 'search' | 'music' | 'radio' | 'more'

/** Which tab each window belongs to; any other keeps the tab it was opened from. */
const TAB_OF: Record<string, Tab> = {
  'yt-search-overlay': 'search',
  'playlist-panel-overlay': 'music',
  'radio-panel-overlay': 'radio',
  'phone-more': 'more',
}
const FIRST_RUN = 'goamp-welcome'

/** The main window's own small buttons start here; the big ones cover them. */
const DECK_TOP = 86 - TITLE_HEIGHT
/** The equalizer, its title bar behind the buttons above it. */
const EQ_HEIGHT = 116 - TITLE_HEIGHT

const el = (id: string, html = ''): HTMLElement => {
  const e = document.createElement('div')
  e.id = id
  e.className = 'phone-ui goamp-skin-colors'
  e.innerHTML = html
  document.body.append(e)
  return e
}

export function initPhoneShell(webamp: unknown): void {
  const store = (webamp as { store?: Store }).store
  if (!store) return
  ensureRetroStyles()
  ensureSkinStyles()
  ensurePhoneStyles()
  const root = document.documentElement

  const names: [Tab, string, string][] = [
    ['player', t('Player'), 'play'],
    ['search', t('Search'), 'search'],
    ['music', t('My music'), 'note'],
    ['radio', t('Radio'), 'radio'],
    ['more', t('More'), 'menu'],
  ]
  const tabs = el('phone-tabs', names.map(([id, label, icon]) => `<button type="button" data-tab="${id}"><span class="phone-icon">${retroIcon(icon)}</span><span>${label}</span></button>`).join(''))
  tabs.setAttribute('role', 'navigation')
  const mini = el('phone-mini', `
    <div class="phone-mini-line"></div>
    <button type="button" class="phone-mini-name" aria-label="${t('Player')}"><span></span><small></small></button>
    <button type="button" data-sprite="play" data-act="toggle"></button>
    <button type="button" data-sprite="next" data-act="next" aria-label="${t('Next')}"></button>`)
  const deck = el('phone-deck', deckHtml())
  const actions = el('phone-actions', [
    ['like', t('Like'), 'up'],
    ['dislike', t('Not mine'), 'down'],
    ['lyrics', t('Lyrics'), 'note'],
    ['eq', t('Equalizer'), 'charts'],
    ['visual', t('Visuals'), 'star'],
  ].map(([id, text, icon]) => `<button type="button" data-do="${id}"><span class="phone-icon">${retroIcon(icon!)}</span><span>${text}</span></button>`).join(''))
  const queue = el('phone-queue')
  mountQueue(queue, webamp)
  // In #webamp, where the skin's pictures are.
  const head = document.createElement('div')
  head.id = 'phone-head'
  head.className = 'selected goamp-skin-colors'
  head.innerHTML = `${PHONE_HEAD}<span class="goamp-phone-title">GOAMP</span><button type="button" aria-label="${t('Control a computer')}"><span class="phone-icon">${retroIcon('peers')}</span></button>`
  head.querySelector('button')!.addEventListener('click', () => openComputers())
  document.getElementById('webamp')!.append(head)
  const all = [head, tabs, mini, deck, actions, queue]

  // --- tabs ---
  let tab: Tab = 'player'
  const closeAll = () => { while (mobileStack.size) mobileStack.back() }
  const open: Record<Tab, () => void> = {
    player: () => {},
    search: () => toggleSearchOverlay(),
    music: () => togglePlaylistPanel(),
    radio: () => toggleRadioPanel(),
    more: () => openMore(),
  }
  tabs.addEventListener('click', (e) => {
    const next = (e.target as Element).closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined
    if (!next) return
    closeCard()
    closeAll()
    tab = next
    open[next]()
    show()
  })
  const show = () => {
    const windows = mobileStack.ids().filter((id) => document.getElementById(id)?.classList.contains('gr-skin') || id === 'milkdrop')
    if (!windows.length) tab = 'player'
    else tab = TAB_OF[windows[0]!] ?? tab
    root.classList.toggle('phone-window-open', windows.length > 0)
    root.classList.toggle('phone-first-run', windows.includes(FIRST_RUN))
    tabs.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => {
      const on = b.dataset.tab === tab
      b.classList.toggle('is-on', on)
      if (on) b.setAttribute('aria-current', 'page')
      else b.removeAttribute('aria-current')
    })
  }
  onStackChange(() => { show(); bars() })

  const bars = () => paintBars(tabs, head, root.classList.contains('phone-first-run') || !!document.getElementById('phone-remote'))

  // --- playing ---
  const player = webamp as { nextTrack(): void; previousTrack(): void }
  const act = (name: string) => {
    if (name === 'toggle') store.dispatch({ type: store.getState().media.status === 'PLAYING' ? 'PAUSE' : 'PLAY' })
    else if (name === 'next') player.nextTrack()
    else if (name === 'previous') player.previousTrack()
    else if (name === 'shuffle') store.dispatch({ type: 'TOGGLE_SHUFFLE' })
    else if (name === 'repeat') store.dispatch({ type: 'TOGGLE_REPEAT' })
  }
  for (const box of [deck, mini]) {
    box.addEventListener('click', (e) => {
      const name = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act
      if (name) act(name)
    })
  }
  mini.querySelector('.phone-mini-name')!.addEventListener('click', () => { closeAll(); show() })

  const eqOpen = () => !!store.getState().windows.genWindows.equalizer?.open
  actions.addEventListener('click', (e) => {
    switch ((e.target as Element).closest<HTMLElement>('[data-do]')?.dataset.do) {
      case 'like': ratePlaying('l'); break
      case 'dislike': ratePlaying('d'); break
      case 'lyrics': toggleLyricsPanel(); break
      case 'eq': store.dispatch({ type: 'TOGGLE_WINDOW', windowId: 'equalizer' }); break
      case 'visual': toggleMilkdrop(); break
    }
  })

  // --- drawing ---
  const paint = () => {
    const { status, shuffle, repeat } = store.getState().media
    for (const box of [deck, mini]) paintButtons(box, { playing: status === 'PLAYING', shuffle: !!shuffle, repeat: !!repeat })
    actions.querySelector('[data-do="eq"]')!.setAttribute('aria-pressed', String(eqOpen()))
  }
  /** The main window is at the top (mobile-layout.ts). Not measured: older
   * WebViews measure inside a zoomed page in other units than newer ones. */
  const place = () => {
    const zoom = Number(root.style.getPropertyValue('--phone-zoom')) || 1
    const top = playerTop(zoom, devicePixelRatio)
    const deckTop = (top + DECK_TOP) * zoom
    // Whole screen pixels for the buttons too, where the screen is fine enough.
    const k = Math.min(2.6, Math.max(1.9, document.documentElement.clientWidth / 170))
    root.style.setProperty('--phone-k', String(Math.max(1, Math.floor(k * devicePixelRatio)) / devicePixelRatio))
    deck.style.top = `${deckTop}px`
    actions.style.top = `${deckTop + DECK_HEIGHT}px`
    const under = deckTop + DECK_HEIGHT + ACTIONS_HEIGHT
    queue.style.top = `${under + (eqOpen() ? EQ_HEIGHT * zoom : 0)}px`
    if (!eqOpen()) return
    const { x, y } = store.getState().windows.genWindows.main.position
    store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', absolute: false, positions: { equalizer: { x, y: y - top + Math.round(under / zoom) } } })
  }
  const colors = () => { all.forEach((e) => applySkinColors(e)); bars() }
  let last: unknown[] = []
  const update = () => {
    const s = store.getState()
    const x = s.tracks[s.playlist.currentTrack]
    const { title, artist } = x && !String(x.url ?? '').startsWith('data:') ? nameOf(x) : { title: t('Nothing is playing'), artist: '' }
    const length = Number(x?.duration ?? 0)
    mini.querySelector<HTMLElement>('.phone-mini-line')!.style.width = length > 0 ? `${Math.min(100, (100 * s.media.timeElapsed) / length)}%` : '0'
    const now = [title, artist, s.media.status, s.media.shuffle, s.media.repeat, eqOpen(), s.display.skinPlaylistStyle, s.display.skinImages]
    if (now.every((v, i) => v === last[i])) return
    last = now
    mini.querySelector('.phone-mini-name > span')!.textContent = title
    mini.querySelector('.phone-mini-name > small')!.textContent = artist
    // Webamp draws the change first.
    requestAnimationFrame(() => { colors(); paint(); place() })
  }
  store.subscribe(update)
  initRemote(webamp)
  colors()
  update()
  show()
  window.addEventListener('resize', () => requestAnimationFrame(() => requestAnimationFrame(place)))
}

// --- "More": everything that has no tab ---
let more: { panel: HTMLElement; body: HTMLElement } | null = null

function openMore(): void {
  if (!more) {
    more = retroPanel({ id: 'phone-more', title: t('More'), width: 300, onClose: () => { more!.panel.style.display = 'none' }, bodyClass: 'gr-body--flush' })
    mountPanel(more.panel)
  }
  drawMore()
  more.panel.style.display = 'flex'
}

function drawMore(): void {
  more!.body.replaceChildren(...[...phoneMenuItems(), { label: t('Control a computer'), icon: 'peers', action: openComputers }].map((item: MenuItem) => {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'phone-row'
    if (item.checked !== undefined) row.setAttribute('aria-pressed', String(item.checked))
    const icon = document.createElement('span')
    icon.className = 'phone-icon'
    const name = item.checked ? 'check' : item.icon
    if (name) icon.innerHTML = retroIcon(name)
    const text = document.createElement('span')
    text.className = 'phone-row-text'
    text.textContent = item.label
    row.append(icon, text)
    row.addEventListener('click', () => {
      item.action()
      if (item.checked !== undefined) drawMore()
    })
    return row
  }))
}
