// "Search the network": looks for one song at other GOAMP users and downloads
// the file the user picks.
import type Webamp from 'webamp'
import { retroPanel, mountPanel, setTone, errorText } from '../webamp/retro-ui'
import { retroIcon } from '../webamp/retro'
import { formatDuration, wireEscape } from '../lib/ui-utils'
import { listKeys } from '../lib/list-keys'
import { rawMessage, logError } from '../lib/errors'
import { track } from '../lib/analytics'
import { localAudioSrc } from '../lib/audio-src'
import { playNow } from '../player/play-next'
import type { Wanted } from '../youtube/match'
import { t } from '../i18n'
import { askInternet, choose, getChoices, mayAsk } from './choices'
import { download, findInNetwork, megabytes, nothingFound, stopDownload, type Offer } from './network'

const SECONDS = 60

let panel: HTMLDivElement | null = null
let webampRef: Webamp | null = null
let want: Wanted = { artist: '', title: '', duration: 0 }
let onGot: ((path: string) => unknown) | undefined
/** An answer to an older question is not shown. */
let turn = 0
let going: Offer | null = null

export function initNetworkPanel(webamp: Webamp): void {
  webampRef = webamp
}

const el = <T extends HTMLElement>(id: string) => panel!.querySelector<T>(`#${id}`)!
const say = (text: string, tone: 'ok' | 'error' | 'info' = 'info') => panel && setTone(el('net-status'), text, tone)

/**
 * Opens the window for a song. `got` puts the file where it was missing;
 * without it the track is played.
 */
export function openNetworkSearch(song: Partial<Wanted> = {}, got?: (path: string) => unknown): void {
  if (!panel) create()
  if (going) {
    say(t('A track is still being downloaded. Stop it or wait'))
    return
  }
  // An answer for the song before is not for this one.
  turn++
  el<HTMLButtonElement>('net-go').disabled = false
  want = { artist: '', title: '', duration: 0, ...song }
  onGot = got
  el<HTMLInputElement>('net-artist').value = want.artist
  el<HTMLInputElement>('net-title').value = want.title
  el('net-list').replaceChildren()
  say('')
  if (want.artist && want.title) void search()
  else el(want.artist ? 'net-title' : 'net-artist').focus()
}

function close(): void {
  turn++
  if (going) void stopDownload(going).catch(() => {})
  panel?.remove()
  panel = null
}

function create(): void {
  const win = retroPanel({
    id: 'network-panel',
    title: t('Search the network'),
    width: 400,
    onClose: close,
    closeId: 'net-close',
    closeLabel: t('Close the network search'),
  })
  panel = win.panel
  win.body.innerHTML = `
    <form id="net-form" class="gr-section">
      <div class="gr-row-inline">
        <input id="net-artist" class="gr-input gr-grow" type="text" placeholder="${t('Artist')}" aria-label="${t('Artist')}" />
        <input id="net-title" class="gr-input gr-grow" type="text" placeholder="${t('Track title')}" aria-label="${t('Track title')}" />
        <button id="net-go" type="submit" class="gr-btn gr-btn--primary">${t('Search')}</button>
      </div>
      <span class="gr-hint">${t('Asks other GOAMP users. They send the files: GOAMP checks that it is music, but only you can hear whether it is the right song')}</span>
    </form>
    <div id="net-status" class="gr-msg" role="status"></div>
    <div id="net-list" class="gr-list" style="max-height:220px"></div>
  `
  el<HTMLFormElement>('net-form').addEventListener('submit', (e) => {
    e.preventDefault()
    const artist = el<HTMLInputElement>('net-artist').value.trim()
    const title = el<HTMLInputElement>('net-title').value.trim()
    // Another song may have another length.
    want = { artist, title, duration: artist === want.artist && title === want.title ? want.duration : 0 }
    void search()
  })
  panel.style.display = 'flex'
  mountPanel(panel)
  wireEscape(panel, close)
}

async function search(): Promise<void> {
  if (going) return
  if (!want.artist || !want.title) {
    say(t('Enter the artist and the title'))
    return
  }
  const mine = ++turn
  const go = el<HTMLButtonElement>('net-go')
  el('net-list').replaceChildren()
  try {
    let allowed = await getChoices()
    if (!mayAsk(allowed)) {
      if (!(await askInternet())) {
        if (mine === turn) say(t('The search is off until you allow it'))
        return
      }
      allowed = await choose({ internet: true })
    }
    if (mine !== turn) return
    go.disabled = true
    say(t('Looking in the network. This can take up to a minute'))
    const r = await findInNetwork(want, SECONDS)
    if (mine !== turn) return
    track('p2p_search', { results: r.offers.length })
    if (r.offers.length) say(t('Found: {n}', { n: r.offers.length }))
    else say(nothingFound(r, allowed.internet))
    draw(r.offers)
  } catch (e) {
    logError(e, 'p2p.search')
    if (mine === turn) say(t('Search failed') + '. ' + errorText(e), 'error')
  } finally {
    if (mine === turn && panel) go.disabled = false
  }
}

function draw(offers: Offer[]): void {
  const list = el('net-list')
  list.replaceChildren(...offers.map((o) => {
    const row = document.createElement('div')
    row.className = 'gr-row net-row'
    const names = document.createElement('span')
    names.className = 'gr-grow'
    const title = document.createElement('span')
    title.className = 'gr-row-title'
    title.style.display = 'block'
    title.textContent = o.title
    const artist = document.createElement('span')
    artist.className = 'gr-meta'
    artist.textContent = o.artist
    names.append(title, artist)
    const about = document.createElement('span')
    about.className = 'gr-row-meta'
    about.textContent = `${o.duration ? formatDuration(o.duration) : '?'} · ${o.format.toUpperCase()} · ${t('{n} MB', { n: megabytes(o.size) })}`
    const get = document.createElement('button')
    get.className = 'gr-btn gr-btn--icon'
    get.title = t('Download')
    get.setAttribute('aria-label', t('Download'))
    get.innerHTML = `<span class="gr-icon">${retroIcon('down')}</span>`
    // Only the button stops, and not by the second click of a double one.
    get.addEventListener('click', (e) => { e.stopPropagation(); if (!going || e.detail < 2) void take(o, get) })
    row.addEventListener('click', () => { if (!going) void take(o, get) })
    row.append(names, about, get)
    return row
  }))
  listKeys(list, '.net-row')
}

async function take(offer: Offer, button: HTMLButtonElement): Promise<void> {
  if (going) {
    // The same button stops it.
    if (going === offer) void stopDownload(offer).catch(() => {})
    return
  }
  going = offer
  const song = want
  const got = onGot
  const icon = button.innerHTML
  button.innerHTML = `<span class="gr-icon">${retroIcon('close')}</span>`
  button.title = t('Stop')
  button.setAttribute('aria-label', t('Stop'))
  say(t('Downloading: {n} %', { n: 0 }))
  try {
    const path = await download(offer, song, (n) => say(t('Downloading: {n} %', { n })))
    track('p2p_download', { count: 1 })
    if (got) await got(path)
    else {
      playNow(webampRef, {
        url: localAudioSrc(path),
        duration: offer.duration || undefined,
        metaData: { artist: song.artist, title: song.title },
      })
    }
    say(t('Saved to {path}', { path }), 'ok')
  } catch (e) {
    if (rawMessage(e) === 'stopped') say(t('Stopped. What came is kept for the next time'))
    else {
      logError(e, 'p2p.download')
      say(t('Could not download the track. {v}', { v: errorText(e) }), 'error')
    }
  } finally {
    going = null
    button.innerHTML = icon
    button.title = t('Download')
    button.setAttribute('aria-label', t('Download'))
  }
}
