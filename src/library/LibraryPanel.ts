// The music on this computer: folders to watch, and a search over their tags.
import { listKeys } from '../lib/list-keys'
import type Webamp from 'webamp'
import { open } from '@tauri-apps/plugin-dialog'
import { listen } from '@tauri-apps/api/event'
import { t } from '../i18n'
import { retroPanel, mountPanel, setTone, showLoadError, errorText } from '../webamp/retro-ui'
import { wireDismiss } from '../lib/ui-utils'
import { logError } from '../lib/errors'
import { library } from '../services/index'
import type { ScanResult } from '../services/LibraryService'
import type { TrackMeta } from '../lib/tauri-ipc'
import { toWebampTrack, toWebampTracks } from '../webamp/tracks'
import { playNow } from '../player/play-next'

const SEARCH_DELAY = 200

let panel: HTMLDivElement | null = null
let visible = false
let webampRef: Webamp | null = null
let scanning = false
/** Files change while GOAMP is closed: the first opening looks for that. */
let checked = false
let shown: TrackMeta[] = []
let turn = 0

const el = <T extends HTMLElement>(id: string) => panel!.querySelector<T>(`#${id}`)!

export function toggleLibraryPanel(webamp: Webamp): void {
  webampRef = webamp
  if (!panel) createPanel()
  if (!panel) return
  visible = !visible
  panel.style.display = visible ? 'flex' : 'none'
  if (!visible) return
  el<HTMLInputElement>('lib-query').focus()
  void refresh().then((folders) => {
    if (checked || !folders) return
    checked = true
    void scan(() => library.rescan(), true)
  })
}

function createPanel(): void {
  const close = () => { if (visible && webampRef) toggleLibraryPanel(webampRef) }
  const win = retroPanel({
    id: 'library-panel',
    title: t('Library'),
    width: 400,
    onClose: close,
    closeId: 'lib-close',
    closeLabel: t('Close Library'),
  })
  panel = win.panel
  win.body.innerHTML = `
    <div class="gr-row-inline">
      <input id="lib-query" class="gr-input" type="text" placeholder="${t('Artist, album or title')}" aria-label="${t('Search the library')}" />
      <button id="lib-play" class="gr-btn gr-btn--primary">${t('Play all')}</button>
    </div>
    <div id="lib-tracks" class="gr-list" style="height:260px"></div>
    <div id="lib-status" class="gr-msg" role="status"></div>
    <div class="gr-section-title">${t('Folders')}</div>
    <div id="lib-folders"></div>
    <div class="gr-chips">
      <button id="lib-add" class="gr-btn gr-btn--sm">${t('Add folder…')}</button>
      <button id="lib-rescan" class="gr-btn gr-btn--sm">${t('Look for changes')}</button>
    </div>
  `
  let timer: ReturnType<typeof setTimeout> | undefined
  el('lib-query').addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => void loadTracks(), SEARCH_DELAY)
  })
  el('lib-play').addEventListener('click', () => {
    if (shown.length) webampRef?.setTracksToPlay(toWebampTracks(shown))
  })
  el('lib-add').addEventListener('click', () => void addFolder())
  el('lib-rescan').addEventListener('click', () => void scan(() => library.rescan()))
  void listen<{ done: number; total: number }>('library-progress', ({ payload }) => {
    if (scanning && payload.total > 0) {
      setTone(el('lib-status'), t('Reading files: {done} of {total}', payload), 'info')
    }
  })
  mountPanel(panel)
  wireDismiss(panel, close)
}

async function addFolder(): Promise<void> {
  const path = await open({ directory: true, multiple: false, title: t('Select music folder') })
  if (typeof path === 'string') await scan(() => library.addFolder(path))
}

/** Runs a scan and says what it changed. A quiet one speaks only of changes. */
async function scan(run: () => Promise<ScanResult>, quiet = false): Promise<void> {
  if (scanning) return
  scanning = true
  setBusy(true)
  if (!quiet) setTone(el('lib-status'), t('Looking for music'), 'info')
  let message = ''
  let tone: 'info' | 'error' = 'info'
  try {
    const r = await run()
    if (r.unavailable.length) {
      message = t('Folder not available: {path}', { path: r.unavailable.join(', ') })
      tone = 'error'
    } else if (r.added || r.updated || r.removed) {
      message = t('Added: {added}, updated: {updated}, removed: {removed}', {
        added: r.added, updated: r.updated, removed: r.removed,
      })
    } else if (!quiet) {
      message = t('No changes')
    }
  } catch (e) {
    logError(e, 'library.scan')
    message = errorText(e)
    tone = 'error'
  }
  scanning = false
  setBusy(false)
  await refresh()
  if (message) setTone(el('lib-status'), message, tone)
}

function setBusy(busy: boolean): void {
  for (const id of ['lib-add', 'lib-rescan']) el<HTMLButtonElement>(id).disabled = busy
}

/** Redraws folders and tracks; returns the number of folders. */
async function refresh(): Promise<number> {
  const [folders] = await Promise.all([loadFolders(), loadTracks()])
  return folders
}

async function loadFolders(): Promise<number> {
  const box = el('lib-folders')
  try {
    const folders = await library.folders()
    box.replaceChildren(...folders.map((f) => {
      const row = document.createElement('div')
      row.className = 'gr-row-inline'
      const path = document.createElement('span')
      path.className = 'gr-grow gr-ellipsis'
      path.textContent = f.path
      path.title = f.path
      const count = document.createElement('span')
      count.className = 'gr-row-meta'
      count.textContent = String(f.tracks)
      const remove = document.createElement('button')
      remove.className = 'gr-btn gr-btn--sm'
      remove.textContent = t('Remove')
      remove.title = t('Remove from the library; the files stay on disk')
      remove.addEventListener('click', async () => {
        try { await library.removeFolder(f.path) }
        catch (e) { logError(e, 'library.remove'); setTone(el('lib-status'), errorText(e), 'error'); return }
        await refresh()
      })
      row.append(path, count, remove)
      return row
    }))
    el('lib-rescan').style.display = folders.length ? '' : 'none'
    return folders.length
  } catch (e) {
    showLoadError(box, { what: t('Could not load the folders'), error: e, context: 'library.folders', retry: () => void refresh() })
    return 0
  }
}

async function loadTracks(): Promise<void> {
  const mine = ++turn
  const list = el('lib-tracks')
  const query = el<HTMLInputElement>('lib-query').value.trim()
  try {
    const page = await library.search(query)
    // A slower answer to an older query must not replace this one.
    if (mine !== turn) return
    shown = page.tracks
    list.scrollTop = 0
    if (shown.length) {
      list.replaceChildren(...shown.map(trackRow))
      listKeys(list, '.gr-row')
    } else {
      const empty = document.createElement('div')
      empty.className = 'gr-msg'
      empty.style.padding = '8px'
      empty.textContent = query ? t('Nothing found') : t('Add a folder with music, and its tracks show here')
      list.replaceChildren(empty)
    }
    el<HTMLButtonElement>('lib-play').disabled = shown.length === 0
    if (!scanning) {
      setTone(el('lib-status'), page.total > shown.length
        ? t('Showing {n} of {total}. Search to narrow it down', { n: shown.length, total: page.total })
        : t('Tracks: {n}', { n: page.total }), 'muted')
    }
  } catch (e) {
    if (mine !== turn) return
    shown = []
    el<HTMLButtonElement>('lib-play').disabled = true
    showLoadError(list, { what: t('Could not load the library'), error: e, context: 'library.search', retry: () => void loadTracks() })
  }
}

function trackRow(m: TrackMeta): HTMLElement {
  const row = document.createElement('div')
  row.className = 'gr-row'
  row.title = m.path
  const main = document.createElement('div')
  main.className = 'gr-grow'
  const title = document.createElement('span')
  title.className = 'gr-row-title'
  title.style.display = 'block'
  title.textContent = m.title ?? ''
  const meta = document.createElement('span')
  meta.className = 'gr-meta'
  meta.textContent = [m.artist, m.album].filter(Boolean).join(' · ') || t('No tags')
  main.append(title, meta)
  const length = document.createElement('span')
  length.className = 'gr-row-meta'
  length.textContent = clock(m.duration)
  const add = document.createElement('button')
  add.className = 'gr-btn gr-btn--sm'
  add.textContent = '+'
  add.title = t('Add to the playlist')
  add.setAttribute('aria-label', add.title)
  add.addEventListener('click', (e) => {
    e.stopPropagation()
    webampRef?.appendTracks([toWebampTrack(m)])
    setTone(el('lib-status'), t('Added to the playlist: {title}', { title: m.title ?? '' }), 'ok')
  })
  row.append(main, length, add)
  // The window stays open, so the second half of a double click comes here too.
  row.addEventListener('click', (e) => { if (e.detail < 2) playNow(webampRef, toWebampTrack(m)) })
  return row
}

function clock(seconds: number): string {
  const s = Math.round(seconds)
  return s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : ''
}
