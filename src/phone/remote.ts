/**
 * The phone as a remote for GOAMP on a computer in the same network. The
 * connection is in Rust (src-tauri/src/lan_remote); this is its screen.
 */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { applySkinColors } from '../webamp/skin-window'
import { errorText, mobileStack, mountPanel, retroPanel } from '../webamp/retro-ui'
import { formatDuration } from '../lib/ui-utils'
import { isCardOpen } from '../onboarding/hint-card'
import { t } from '../i18n'
import { openSheet } from './sheet'
import type { QueueItem } from '../remote/host'
import { askYes } from '../webamp/ask'
import { showStatus } from '../features/autoplay/autoplay-status'
import { findAll } from '../youtube/external-import'
import { findTrack, type Found } from '../youtube/find-track'
import { hasOwnQueue, onComputerOnly, playTaken, takeTracks, wantedOf } from './take-queue'
import { deckHtml, paintButtons } from './sprites'

interface Computer {
  id?: string
  name: string
  host: string
  port: number
}

interface Playing {
  title: string
  artist: string
  length: number
  position: number
  playing: boolean
  volume: number
  shuffle: boolean
  repeat: boolean
  current: number | null
}

type RemoteEvent =
  | { t: 'code'; code: string }
  | { t: 'connected'; id: string; name: string }
  | ({ t: 'state' } & Playing)
  | { t: 'queue'; items: QueueItem[] }
  | { t: 'closed'; why: string }

const PANE = 'phone-remote'
const LIST = 'phone-computers'
const DECLINED = 'goamp:remote-declined'
const PORT = 47474
/** Pauses before each new try after a lost connection, in seconds. */
const RETRY = [1, 2, 4, 8, 15]

/** `192.168.1.5` or `192.168.1.5:47474`; null for anything else. */
export function parseAddress(text: string): { host: string; port: number } | null {
  const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?\s*$/.exec(text)
  if (!m || m[1]!.split('.').some((n) => Number(n) > 255)) return null
  const port = m[2] ? Number(m[2]) : PORT
  return port > 0 && port < 65536 ? { host: m[1]!, port } : null
}

/** What to say when a connection ends. */
export function whyText(why: string, name: string): string {
  switch (why) {
    case 'refused': return t('{name} did not allow this phone', { name })
    case 'busy': return t('{name} is answering another request. Try again in half a minute', { name })
    case 'changed': return t('{name} is not the computer this phone knows. If GOAMP was installed anew there, remove it from the list and connect again', { name })
    case 'unreachable': return t('{name} does not answer. Check that GOAMP is open there and "Control from a phone" is on. The Windows firewall may also be blocking GOAMP', { name })
    default: return t('Lost connection to {name}', { name })
  }
}

let player: { pause(): void; getMediaStatus(): string | null } | null = null
let target: Computer | null = null
let live = false // the computer has answered since the last connect
let ever = false // and at least once for this target
let tries = 0
let timer = 0
let pane: HTMLElement | null = null
let playing: Playing | null = null
let queue: QueueItem[] = []
/** Ends the search for the computer's files; set while the queue is being taken over. */
let skipSearch: (() => void) | null = null
let dragging = false

const send = (c: string, v?: number) => void invoke('remote_send', { cmd: v === undefined ? { c } : { c, v } }).catch(() => {})
const declined = (): string[] => {
  try { return JSON.parse(localStorage.getItem(DECLINED) ?? '[]') } catch { return [] }
}

export function initRemote(webamp: unknown): void {
  player = webamp as typeof player
  void listen<RemoteEvent>('remote', (e) => onEvent(e.payload))
  let last = 0
  const look = () => {
    if (document.hidden) return
    if (target && !live && ever) return retry(0)
    if (target || Date.now() - last < 10 * 60_000) return
    last = Date.now()
    void offer()
  }
  document.addEventListener('visibilitychange', look)
  setTimeout(look, 2500)
}

const find = () => invoke<Required<Computer>[]>('remote_find')

/** Offers a computer found in the network, unless something else is open. */
async function offer(): Promise<void> {
  const [found, known] = await Promise.all([find().catch(() => []), invoke<Required<Computer>[]>('remote_known').catch(() => [])])
  const isKnown = (id: string) => known.some((k) => k.id === id)
  const pc = found.find((c) => isKnown(c.id)) ?? found.find((c) => !declined().includes(c.id))
  if (!pc || target || mobileStack.size > 0 || isCardOpen()) return
  openSheet(t('GOAMP is open on {name}', { name: pc.name }), [
    { label: t('Control {name}', { name: pc.name }), icon: 'peers', run: () => connect(pc, isKnown(pc.id)) },
    {
      label: t('Not now'),
      icon: 'close',
      // A new computer is offered once; "More" always has it.
      run: () => { if (!isKnown(pc.id)) localStorage.setItem(DECLINED, JSON.stringify([...declined(), pc.id].slice(-20))) },
    },
  ])
}

function connect(pc: Computer, known: boolean): void {
  target = known ? pc : { ...pc, id: undefined }
  live = false
  ever = false
  tries = 0
  playing = null
  queue = []
  openPane()
  dial()
}

function dial(): void {
  if (!target) return
  live = false
  message(t('Connecting to {name}', { name: target.name }))
  invoke('remote_connect', { host: target.host, port: target.port, id: target.id ?? null })
    .catch((e) => message(errorText(e), true))
}

function retry(after: number): void {
  clearTimeout(timer)
  timer = window.setTimeout(() => { if (target && !live && !document.hidden) dial() }, after * 1000)
}

function leave(): void {
  clearTimeout(timer)
  skipSearch = null
  target = null
  live = false
  void invoke('remote_close').catch(() => {})
  pane?.remove()
  pane = null
  mobileStack.remove(PANE)
}

function onEvent(e: RemoteEvent): void {
  // "closed": this phone ended it itself.
  if (!target || !pane || (e.t === 'closed' && e.why === 'closed')) return
  switch (e.t) {
    case 'code':
      message(t('{name} asks whether to allow this phone. Check that it shows the same number, and allow it there', { name: target.name }))
      $('.remote-code').textContent = `${e.code.slice(0, 3)} ${e.code.slice(3)}`
      break
    case 'connected':
      target = { ...target, id: e.id, name: e.name }
      live = true
      ever = true
      tries = 0
      // Webamp's pause() plays when nothing plays.
      if (player?.getMediaStatus() === 'PLAYING') player.pause()
      $('.remote-name').textContent = t('Playing on {name}', { name: e.name })
      if (!skipSearch) message('')
      break
    case 'state':
      playing = e
      draw()
      break
    case 'queue':
      queue = e.items
      drawQueue(e.items)
      break
    case 'closed': {
      const wasOn = ever && (e.why === 'lost' || e.why === 'unreachable')
      live = false
      const why = whyText(wasOn ? 'lost' : e.why, target.name)
      message(wasOn ? `${why}. ${t('Trying again')}` : why, !wasOn)
      if (wasOn) retry(RETRY[Math.min(tries++, RETRY.length - 1)]!)
      break
    }
  }
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => pane!.querySelector<T>(sel)!

/** Text in place of the controls; '' brings the controls back. */
function message(text: string, again = false): void {
  if (!pane) return
  pane.classList.toggle('is-off', !!text)
  $('.remote-text').textContent = text
  $('.remote-code').textContent = ''
  $('[data-r="again"]').hidden = !again
  $('[data-r="skip"]').hidden = true
}

function openPane(): void {
  // Whatever was open is under it no more: back leads to the player.
  while (mobileStack.size) mobileStack.back()
  pane?.remove()
  pane = document.createElement('div')
  pane.id = PANE
  pane.className = 'phone-ui goamp-skin-colors'
  pane.innerHTML = `
    <div class="remote-head"><span class="remote-name"></span><button type="button" class="gr-btn" data-r="leave">${t('Disconnect')}</button></div>
    <div class="remote-message" role="status"><div class="remote-text"></div><div class="remote-code"></div><button type="button" class="gr-btn" data-r="again" hidden>${t('Try again')}</button><button type="button" class="gr-btn" data-r="skip" hidden>${t('Go on without them')}</button></div>
    <div class="remote-on">
      <div class="remote-title"></div>
      <div class="remote-artist"></div>
      <input class="remote-range" data-r="seek" type="range" min="0" max="1" step="1" value="0" aria-label="${t('Position')}" />
      <div class="remote-times"><span></span><span></span></div>
      <div class="remote-deck">${deckHtml()}</div>
      <label class="remote-volume"><span>${t('Volume')}</span><input class="remote-range" data-r="volume" type="range" min="0" max="100" value="0" /></label>
      <button type="button" class="gr-btn gr-btn--primary" data-r="take" disabled>${t('Continue on this phone')}</button>
    </div>
    <div class="phone-queue-list remote-queue" role="list"></div>`
  $('.remote-name').textContent = target!.name
  pane.addEventListener('click', (e) => {
    const at = e.target as Element
    const r = at.closest<HTMLElement>('[data-r]')?.dataset.r
    if (r === 'leave') return leave()
    if (r === 'again') return dial()
    if (r === 'skip') return skipSearch?.()
    if (r === 'take') return void take()
    const act = at.closest<HTMLElement>('[data-act]')?.dataset.act
    if (act === 'toggle') send(playing?.playing ? 'pause' : 'play')
    else if (act) send(act === 'previous' ? 'prev' : act)
    const id = at.closest<HTMLElement>('[data-id]')?.dataset.id
    if (id) send('item', Number(id))
  })
  const seek = $<HTMLInputElement>('[data-r="seek"]')
  seek.addEventListener('input', () => { dragging = true; $('.remote-times > span').textContent = formatDuration(Number(seek.value)) })
  seek.addEventListener('change', () => { dragging = false; send('seek', Number(seek.value)) })
  const volume = $<HTMLInputElement>('[data-r="volume"]')
  let sent = 0
  volume.addEventListener('input', () => {
    dragging = true
    if (Date.now() - sent < 100) return
    sent = Date.now()
    send('volume', Number(volume.value))
  })
  volume.addEventListener('change', () => { dragging = false; send('volume', Number(volume.value)) })
  applySkinColors(pane)
  document.body.append(pane)
  mobileStack.push({ id: PANE, close: leave })
}

function draw(): void {
  if (!pane || !playing) return
  $('.remote-title').textContent = playing.title || t('Nothing is playing')
  $('.remote-artist').textContent = playing.artist
  if (!dragging) {
    const seek = $<HTMLInputElement>('[data-r="seek"]')
    seek.max = String(Math.max(1, Math.round(playing.length)))
    seek.value = String(Math.round(playing.position))
    // Radio has no end to move to.
    seek.disabled = !(playing.length > 0)
    $<HTMLInputElement>('[data-r="volume"]').value = String(playing.volume)
    $('.remote-times > span').textContent = formatDuration(playing.position)
  }
  $('.remote-times > span:last-child').textContent = playing.length > 0 ? formatDuration(playing.length) : ''
  paintButtons(pane, playing)
  for (const row of pane.querySelectorAll<HTMLElement>('[data-id]')) {
    row.classList.toggle('is-current', Number(row.dataset.id) === playing.current)
  }
}

/** Moves the queue here: the phone plays on, the computer pauses. */
async function take(): Promise<void> {
  if (skipSearch || !queue.length || !player) return
  const from = target
  if (hasOwnQueue(player) && !(await askYes(t('The queue on this phone will be replaced. Continue?'), t('Replace')))) return
  if (!pane || target !== from || skipSearch) return
  const items = queue
  const files = items.filter(onComputerOnly)
  const found = new Map<number, Found>()
  let skipped = false
  const enough = new Promise<void>((resolve) => { skipSearch = () => { skipped = true; resolve() } })
  if (files.length) {
    const search = findAll(files.map(wantedOf), ({ done, total }) => {
      if (skipped || !skipSearch || !pane) return
      message(t('Looking on YouTube for songs that are only on the computer: {done} of {total}', { done, total }))
      $('[data-r="skip"]').hidden = false
    }, (want) => (skipped || target !== from ? Promise.resolve(null) : findTrack(want)), async (i, f) => { if (!skipped) found.set(files[i]!.id, f) })
    // Not one could be asked about: the rest still goes over.
    await Promise.race([search.catch(() => {}), enough])
    skipped = true
  }
  // Left while it searched.
  if (!pane || target?.id !== from?.id || !skipSearch) return
  skipSearch = null
  const tracks = takeTracks(items, found)
  if (!tracks.length) {
    message('')
    showStatus(t('None of the tracks were found'))
    return
  }
  const now = playing
  if (now?.playing) await invoke('remote_send', { cmd: { c: 'pause' } }).catch(() => {})
  leave()
  playTaken(player, tracks, now?.current ?? null, now?.position ?? 0, true)
  const lost = items.length - tracks.length
  showStatus(t('Moved to this phone: {n}', { n: tracks.length }) + (lost ? '. ' + t('Stayed on the computer: {n}', { n: lost }) : ''))
}

function drawQueue(items: QueueItem[]): void {
  $<HTMLButtonElement>('[data-r="take"]').disabled = !items.length
  $('.remote-queue').replaceChildren(...items.map((x) => {
    const row = document.createElement('div')
    row.className = 'phone-row'
    row.dataset.id = String(x.id)
    row.setAttribute('role', 'listitem')
    const text = document.createElement('span')
    text.className = 'phone-row-text'
    text.textContent = x.title
    row.append(text)
    return row
  }))
  draw()
}

// --- "More" → "Control a computer" ---
let list: { panel: HTMLElement; body: HTMLElement } | null = null

export function openComputers(): void {
  if (!list) {
    list = retroPanel({ id: LIST, title: t('Computers'), width: 300, onClose: () => { list!.panel.style.display = 'none' } })
    mountPanel(list.panel)
  }
  list.body.innerHTML = `
    <div class="gr-hint">${t('On the computer, open Settings → Data in GOAMP and turn on "Control from a phone". Both must be in the same Wi-Fi network')}</div>
    <div class="remote-found"></div>
    <div class="gr-msg" role="status"></div>
    <button type="button" class="gr-btn" data-c="find">${t('Search again')}</button>
    <form class="gr-row-inline"><input class="gr-input gr-grow" inputmode="decimal" placeholder="192.168.1.5" aria-label="${t('Address of the computer')}" /><button class="gr-btn">${t('Connect')}</button></form>
    <div class="gr-hint">${t('Not in the list? Type the address the computer shows next to that setting')}</div>`
  const body = list.body
  const msg = body.querySelector<HTMLElement>('.gr-msg')!
  body.querySelector('form')!.addEventListener('submit', (e) => {
    e.preventDefault()
    const at = parseAddress(body.querySelector('input')!.value)
    if (at) connect({ name: at.host, ...at }, false)
    else msg.textContent = t('Type an address like 192.168.1.5')
  })
  const search = async () => {
    msg.textContent = t('Searching the network')
    const rows = body.querySelector<HTMLElement>('.remote-found')!
    const known = await invoke<Required<Computer>[]>('remote_known').catch(() => [])
    const show = (found: Required<Computer>[]) => rows.replaceChildren(
      ...found.map((c) => row(c, known.some((k) => k.id === c.id))),
      ...known.filter((k) => !found.some((c) => c.id === k.id)).map((c) => row(c, true)),
    )
    show([])
    try {
      const found = await find()
      show(found)
      msg.textContent = found.length ? '' : t('No computers found')
    } catch (e) {
      msg.textContent = errorText(e)
    }
  }
  const row = (c: Required<Computer>, known: boolean) => {
    const r = document.createElement('div')
    r.className = 'phone-row'
    const name = document.createElement('span')
    name.className = 'phone-row-text'
    name.textContent = c.name
    r.append(name)
    if (known) {
      const forget = document.createElement('button')
      forget.className = 'gr-btn'
      forget.textContent = t('Remove')
      forget.addEventListener('click', async (e) => {
        e.stopPropagation()
        await invoke('remote_forget', { id: c.id }).catch((err) => { msg.textContent = errorText(err) })
        void search()
      })
      r.append(forget)
    }
    r.addEventListener('click', () => connect(c, known))
    return r
  }
  body.querySelector('[data-c="find"]')!.addEventListener('click', () => void search())
  list.panel.style.display = 'flex'
  void search()
}
