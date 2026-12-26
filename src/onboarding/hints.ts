/**
 * Help for people who never used Winamp: one card after the first start, a
 * short tour on request, and rare hints that follow from what was just done.
 * A hint comes at most once a day and twice in all, and never again once its
 * action was found or "Got it" was pressed.
 */
import { isMobile } from '../lib/platform'
import { t } from '../i18n'
import { showStatus } from '../features/autoplay/autoplay-status'
import { closeCard, isCardOpen, showCard } from './hint-card'

const KEY = 'goamp:hints'
const HIDE_AFTER = 12_000
const PAUSE_CLICKS = 5
const MENU_REPEATS = 4
const LONG_QUEUE = 30
const HEARD_TO_RATE = 3

export type HintId = 'tray' | 'like' | 'space' | 'queue' | 'menu-key'

interface Saved {
  off?: boolean
  /** The day the first card was shown: no more hints that day. */
  first?: string
  last?: string
  shown?: Partial<Record<HintId, number>>
  done?: Partial<Record<HintId, boolean>>
  counts?: Record<string, number>
}

function load(): Saved {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function change(edit: (s: Saved) => void): void {
  const s = load()
  edit(s)
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage blocked: the hint may come again */
  }
}

const today = () => new Date().toISOString().slice(0, 10)

export const hintsOn = () => !load().off
export function setHintsOn(on: boolean): void {
  change((s) => { s.off = !on })
  if (!on) closeCard()
}

/** May this hint come now? Pure, for the tests. */
export function mayShow(s: Saved, id: HintId, day: string): boolean {
  return !s.off && s.first !== day && s.last !== day && !s.done?.[id] && (s.shown?.[id] ?? 0) < 2
}

/** Counts one use; true from the given number on. */
function counted(name: string, enough: number): boolean {
  let n = 0
  change((s) => {
    s.counts = { ...s.counts }
    n = s.counts[name] = (s.counts[name] ?? 0) + 1
  })
  return n >= enough
}

/** The action was found: no need to tell about it. */
export function learned(id: HintId): void {
  if (!load().done?.[id]) change((s) => { s.done = { ...s.done, [id]: true } })
}

/** Something else has the user's attention. */
function busy(): boolean {
  if (isCardOpen() || document.fullscreenElement || document.querySelector('dialog[open], #goamp-context-menu')) return true
  const visible = (el: HTMLElement) => el.style.display !== 'none' && el.getClientRects().length > 0
  return [...document.querySelectorAll<HTMLElement>('.goamp-skin-window, .gr-panel')].some(visible)
}

export function offerHint(id: HintId, opts: { text: string; target?: string; action?: { label: string; run: () => void } }): boolean {
  if (busy() || !mayShow(load(), id, today())) return false
  change((s) => {
    s.last = today()
    s.shown = { ...s.shown, [id]: (s.shown?.[id] ?? 0) + 1 }
  })
  const hide = setTimeout(closeCard, HIDE_AFTER)
  const end = (run?: () => void) => () => {
    clearTimeout(hide)
    learned(id)
    run?.()
  }
  showCard({
    target: opts.target ?? '#main-window',
    text: opts.text,
    buttons: [
      { label: t('No more hints'), run: () => { clearTimeout(hide); setHintsOn(false) } },
      ...(opts.action ? [{ label: opts.action.label, primary: true, run: end(opts.action.run) }] : [{ label: t('Got it'), primary: true, run: end() }]),
    ],
    onDismiss: () => clearTimeout(hide),
  })
  return true
}

const MENU_BUTTON = '#main-window #option-context'

/** After the first start: where everything is. */
export function showFirstCard(): void {
  change((s) => { s.first = today() })
  const phone = isMobile()
  showCard({
    target: phone ? '#phone-tabs' : MENU_BUTTON,
    title: phone ? t('Everything is down here') : t('Everything else is in this menu'),
    text: phone
      ? t('Search, your music, radio and settings open from these buttons. Back returns to the player.')
      : t('Search, radio, playlists and settings open with this button or a right click on the player.'),
    buttons: [{ label: t('Show me the player'), run: showTour }, { label: t('Got it'), primary: true }],
  })
}

/** Nothing is played or switched by the tour. */
export function showTour(): void {
  const steps = isMobile()
    ? [
        { target: '#phone-deck', text: t('Play, pause and change songs here.') },
        { target: '#phone-actions', text: t('Like a song to keep it. Lyrics and the equalizer are here too.') },
        { target: '#phone-queue', text: t('This is the queue. Tap a song to play it, the dots show what else you can do.') },
        { target: '#phone-tabs', text: t('And here is everything else: search, your music, radio and settings.') },
      ]
    : [
        { target: '#main-window .actions', text: t('Play, pause and change songs here. Space pauses too.') },
        { target: '#main-window #position', text: t('The long bar moves through the song. The short one under the display sets the volume.') },
        { target: '#playlist-window', text: t('This is the queue. Double-click a song to play it.') },
        { target: MENU_BUTTON, text: t('And here is everything else: search, radio, playlists, skins and settings.') },
      ]
  const go = (i: number) => {
    const end = () => showStatus(t('You can repeat the tour in Settings, on the Interface tab'))
    showCard({
      target: steps[i].target,
      title: t('{n} of {total}', { n: i + 1, total: steps.length }),
      text: steps[i].text,
      buttons: i + 1 < steps.length
        ? [{ label: t('Finish'), run: end }, { label: t('Next step'), primary: true, run: () => go(i + 1) }]
        : [{ label: t('Done'), primary: true, run: end }],
    })
  }
  go(0)
}

/** "Show the player again" in Settings: the hints start over as well. */
export function restartHelp(): void {
  change((s) => {
    s.off = false
    s.shown = {}
    s.done = {}
    s.counts = {}
  })
  showTour()
}

/** A command was chosen in the menu: the fourth time, tell its key. */
export function menuUsed(label: string, keys?: string): void {
  if (isMobile() || !keys) return
  if (counted(`menu:${keys}`, MENU_REPEATS)) {
    setTimeout(() => offerHint('menu-key', { text: t('{command}: quicker with {keys}.', { command: label, keys: shownKeys(keys) }) }), 600)
  }
}

/** Keys the way this computer names them. */
export function shownKeys(keys: string): string {
  return /Mac/.test(navigator.userAgent) ? keys.replace('Ctrl', 'Cmd') : keys
}

interface Store { getState(): any; subscribe(cb: () => void): () => void }

export function initHints(webamp: unknown, rate: () => void): void {
  const store = (webamp as { store?: Store } | null)?.store
  if (!store) return

  document.addEventListener('goamp:rated', () => learned('like'))
  let heard = 0
  let last: number | null = null
  store.subscribe(() => {
    const { playlist, media, tracks } = store.getState()
    const id = playlist?.currentTrack ?? null
    if (id === last) return
    const was = last
    last = id
    if (was === null || media?.status !== 'PLAYING' || String(tracks?.[id]?.url ?? '').startsWith('data:')) return
    if (++heard >= HEARD_TO_RATE) {
      offerHint('like', {
        text: t('Do you like this song? Press Like, and it goes to Liked songs.'),
        action: { label: t('Like'), run: rate },
      })
    }
  })
  if (isMobile()) return

  document.addEventListener('click', (e) => {
    if ((e.target as Element | null)?.closest?.('#main-window #play, #main-window #pause') && counted('pause', PAUSE_CLICKS)) {
      offerHint('space', { text: t('Space pauses and plays too.') })
    }
  })
  document.addEventListener('wheel', (e) => {
    if (!(e.target as Element | null)?.closest?.('#playlist-window')) return
    if ((store.getState().playlist?.trackOrder?.length ?? 0) >= LONG_QUEUE) {
      offerHint('queue', { target: '#playlist-window', text: t('Looking for one song? Press J and start typing its name.') })
    }
  }, { passive: true })

  // The window goes away with ✕ while music plays on: say so when it is back.
  let hidden = false
  document.addEventListener('goamp:hidden', () => { hidden = true })
  window.addEventListener('focus', () => {
    if (!hidden) return
    hidden = false
    offerHint('tray', { text: t('The cross hides GOAMP to the tray, and music plays on. To close it for good, choose Quit GOAMP in the menu.') })
  })

  explainKeys(store)
}

/** Whoever types over the player learns which key did what. Twice for each. */
function explainKeys(store: Store): void {
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
    if (e.code === 'Space') learned('space')
    if (e.code === 'KeyJ') learned('queue')
    if (!['KeyS', 'KeyR', 'KeyV'].includes(e.code) || (e.target as Element | null)?.closest?.('input, textarea, select')) return
    const before = store.getState().media ?? {}
    setTimeout(() => {
      const now = store.getState().media ?? {}
      const text = e.code === 'KeyS' && now.shuffle !== before.shuffle
        ? (now.shuffle ? t('Shuffle is on, key S') : t('Shuffle is off, key S'))
        : e.code === 'KeyR' && now.repeat !== before.repeat
          ? (now.repeat ? t('Repeat is on, key R') : t('Repeat is off, key R'))
          : e.code === 'KeyV' && before.status === 'PLAYING' && now.status !== 'PLAYING' ? t('Music stopped, key V') : ''
      if (text && !counted(`key:${e.code}`, 3)) showStatus(text)
    })
  }, true)
}
