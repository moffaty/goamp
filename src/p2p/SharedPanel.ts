// "What is shared": the tracks other users can get, with a way to take each of
// them out, and the library folders that go along.
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { retroPanel, mountPanel, setTone, errorText, showLoadError } from '../webamp/retro-ui'
import { retroIcon } from '../webamp/retro'
import { wireDismiss } from '../lib/ui-utils'
import { logError } from '../lib/errors'
import { t } from '../i18n'
import { megabytes } from './network'
import { getChoices } from './choices'

export interface SharedPage {
  total: number
  bytes: number
  /** Files without an artist or a title. */
  nameless: number
  tracks: { path: string; artist: string; title: string; size: number }[]
  folders: { path: string; tracks: number; shared: boolean }[]
}

const LIMIT = 200
const FORMATS = ['aac', 'flac', 'm4a', 'mp3', 'ogg', 'opus', 'wav', 'webm']

export const sharedList = (query = '', limit = 0) => invoke<SharedPage>('p2p_shared_list', { query, limit })

let panel: HTMLDivElement | null = null
let visible = false
let changed: () => void = () => {}
let turn = 0

const el = <T extends HTMLElement>(id: string) => panel!.querySelector<T>(`#${id}`)!

/** `onChange` hears of every change of the list. */
export function toggleSharedPanel(onChange: () => void = () => {}): void {
  changed = onChange
  if (!panel) create()
  visible = !visible
  panel!.style.display = visible ? 'flex' : 'none'
  if (visible) void draw()
}

/** The choices changed elsewhere: the window must not say what was before. */
export function refreshSharedPanel(): void {
  if (visible) void draw()
}

function create(): void {
  const close = () => { if (visible) toggleSharedPanel(changed) }
  const win = retroPanel({
    id: 'shared-panel',
    title: t('What is shared'),
    width: 400,
    onClose: close,
    closeId: 'shared-close',
    closeLabel: t('Close the list of shared tracks'),
  })
  panel = win.panel
  win.body.innerHTML = `
    <span id="shared-state" class="gr-hint"></span>
    <input id="shared-query" class="gr-input" type="text" placeholder="${t('Artist or title')}" aria-label="${t('Search the shared tracks')}" />
    <div id="shared-tracks" class="gr-list" style="height:200px"></div>
    <div id="shared-status" class="gr-msg" role="status"></div>
    <div class="gr-chips">
      <button id="shared-add" class="gr-btn gr-btn--sm">${t('Add files…')}</button>
    </div>
    <div id="shared-folders-box" class="gr-section">
      <div class="gr-section-title">${t('Library folders')}</div>
      <div id="shared-folders"></div>
    </div>
    <span class="gr-hint">${t('Downloads join the list by themselves. Tracks that came from the network do not')}</span>
  `
  let timer: ReturnType<typeof setTimeout> | undefined
  el('shared-query').addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => void draw(), 200)
  })
  el('shared-add').addEventListener('click', async () => {
    const picked = await open({ multiple: true, title: t('Files to share'), filters: [{ name: t('Music'), extensions: FORMATS }] })
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : []
    if (paths.length) await change(() => invoke('p2p_share_files', { paths, on: true }))
  })
  mountPanel(panel)
  wireDismiss(panel, close)
}

/** Does a change and shows the list as it is then. */
async function change(run: () => Promise<unknown>): Promise<void> {
  let failed = ''
  try {
    await run()
  } catch (e) {
    logError(e, 'p2p.shared')
    failed = errorText(e)
  }
  await draw()
  if (failed) setTone(el('shared-status'), failed, 'error')
  changed()
}

async function draw(): Promise<void> {
  const mine = ++turn
  const list = el('shared-tracks')
  try {
    const [page, choices] = await Promise.all([sharedList(el<HTMLInputElement>('shared-query').value, LIMIT), getChoices()])
    if (mine !== turn) return
    el('shared-state').textContent = {
      none: t('Sharing is off: nobody gets these tracks yet'),
      lan: t('GOAMP users on your local network can get these tracks'),
      all: t('Anybody can get these tracks'),
    }[choices.share]
    list.replaceChildren(...page.tracks.map((s) => {
      const row = document.createElement('div')
      row.className = 'gr-row'
      row.title = s.path
      const name = document.createElement('span')
      name.className = 'gr-grow gr-ellipsis'
      name.textContent = [s.artist, s.title].filter(Boolean).join(' - ')
      const size = document.createElement('span')
      size.className = 'gr-row-meta'
      size.textContent = t('{n} MB', { n: megabytes(s.size) })
      const out = document.createElement('button')
      out.className = 'gr-btn gr-btn--icon'
      out.title = t('Do not share')
      out.setAttribute('aria-label', `${t('Do not share')}: ${name.textContent}`)
      out.innerHTML = `<span class="gr-icon">${retroIcon('close')}</span>`
      out.addEventListener('click', () => void change(() => invoke('p2p_share_files', { paths: [s.path], on: false })))
      row.append(name, size, out)
      return row
    }))
    if (!page.tracks.length) {
      const empty = document.createElement('div')
      empty.className = 'gr-empty'
      empty.textContent = page.total ? t('Nothing found. Try other words') : t('Empty. Download a track, add files or tick a folder')
      list.append(empty)
    }
    const more = page.tracks.length === LIMIT ? ' ' + t('The first {n} are shown', { n: LIMIT }) : ''
    const nameless = page.nameless ? ' ' + t('Without an artist or a title, so nobody can find them: {n}', { n: page.nameless }) : ''
    setTone(el('shared-status'), `${t('Tracks: {n}', { n: page.total })} · ${t('{n} MB', { n: megabytes(page.bytes) })}.${more}${nameless}`)
    el('shared-folders-box').style.display = page.folders.length ? '' : 'none'
    el('shared-folders').replaceChildren(...page.folders.map((f) => {
      const row = document.createElement('label')
      row.className = 'gr-row-inline'
      row.title = f.path
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = f.shared
      box.addEventListener('change', () => void change(() => invoke('p2p_share_folder', { path: f.path, on: box.checked })))
      const path = document.createElement('span')
      path.className = 'gr-grow gr-ellipsis'
      path.textContent = f.path
      const count = document.createElement('span')
      count.className = 'gr-row-meta'
      count.textContent = String(f.tracks)
      row.append(box, path, count)
      return row
    }))
  } catch (e) {
    if (mine !== turn) return
    showLoadError(list, { what: t('Could not load the list'), error: e, context: 'p2p.shared_list', retry: () => draw() })
  }
}
