import type Webamp from 'webamp'
import { retroPanel, mountPanel, setTone, errorText } from '../webamp/retro-ui'
import { wireDismiss, escapeHtml } from '../lib/ui-utils'
import { t } from '../i18n'
import { loadSkin } from '../webamp/file-actions'
import { trackError } from '../lib/analytics'
import { isZip, keepSkinFile, skinBlobUrl } from './skin-file'
import {
  FEATURED, BASE_SKIN, MUSEUM_SITE, skinUrl, randomMuseumSkin, rememberSkin, savedSkin, type SkinChoice,
} from './skin-museum'

let panel: HTMLDivElement | null = null
let visible = false
let webampRef: Webamp | null = null

/** `drawn`: Webamp already started with the skin chosen last time. */
export function initSkins(webamp: Webamp, drawn: boolean): void {
  webampRef = webamp
  const saved = savedSkin()
  if (saved && !drawn) void applySkin(saved)
}

let turn = 0

/** Switches to `skin` and keeps it, with its file, for the next start. False if it could not. */
export async function applySkin(skin: SkinChoice | null, file?: ArrayBuffer): Promise<boolean> {
  if (!webampRef) return false
  const mine = ++turn
  const url = skin?.url ?? skinUrl(BASE_SKIN.md5)
  const status = panel?.querySelector<HTMLElement>('#skins-status')
  if (status) setTone(status, t('Loading the skin'), 'info')
  try {
    const bytes = file ?? (await download(url))
    if (mine !== turn) return true // another skin was picked meanwhile
    if (!isZip(bytes)) throw new Error('not a skin file')
    webampRef.setSkinFromUrl(skinBlobUrl(bytes))
    rememberSkin(skin)
    render()
    await keepSkinFile(url, bytes).catch(() => {}) // it is downloaded again then
    return true
  } catch (e) {
    trackError(e, { action: 'load_skin' })
    if (mine === turn && status) setTone(status, errorText(e), 'error')
    return false
  }
}

async function download(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`The skin's address answered ${res.status}`)
  return res.arrayBuffer()
}

export function toggleSkinsPanel(): void {
  if (!panel) createPanel()
  if (!panel) return
  visible = !visible
  panel.style.display = visible ? 'flex' : 'none'
  if (visible) render()
}

function createPanel(): void {
  const win = retroPanel({
    id: 'skins-panel',
    title: t('Skins'),
    width: 300,
    onClose: toggleSkinsPanel,
    closeId: 'skins-close',
    closeLabel: t('Close Skins'),
  })
  panel = win.panel
  win.body.innerHTML = `
    <span class="gr-hint">${t('From the Winamp Skin Museum, downloaded when you pick one')}</span>
    <div id="skins-featured" class="gr-chips">
      ${FEATURED.map((s) => `<button class="gr-btn gr-btn--sm" data-md5="${s.md5}">${escapeHtml(s.name)}</button>`).join('')}
    </div>
    <div class="gr-chips">
      <button id="skins-random" class="gr-btn gr-btn--primary gr-btn--sm">${t('Random skin')}</button>
      <button id="skins-file" class="gr-btn gr-btn--sm">${t('From file…')}</button>
      <button id="skins-base" class="gr-btn gr-btn--sm">${t('Default skin')}</button>
    </div>
    <div class="gr-row-inline">
      <span id="skins-status" class="gr-msg gr-grow"></span>
      <a class="gr-link" href="${MUSEUM_SITE}" target="_blank" rel="noopener">skins.webamp.org</a>
    </div>
  `
  win.body.querySelectorAll<HTMLButtonElement>('#skins-featured button').forEach((b) => {
    b.addEventListener('click', () => {
      const s = FEATURED.find((f) => f.md5 === b.dataset.md5)
      if (s) void applySkin({ url: skinUrl(s.md5), name: s.name })
    })
  })
  const status = win.body.querySelector<HTMLElement>('#skins-status')!
  const random = win.body.querySelector<HTMLButtonElement>('#skins-random')!
  random.addEventListener('click', async () => {
    random.disabled = true
    setTone(status, t('Picking a skin'), 'info')
    try {
      const s = await randomMuseumSkin()
      await applySkin({ url: skinUrl(s.md5), name: s.name })
    } catch (e) {
      setTone(status, errorText(e), 'error')
    } finally {
      random.disabled = false
    }
  })
  win.body.querySelector('#skins-file')!.addEventListener('click', () => void loadSkin())
  win.body.querySelector('#skins-base')!.addEventListener('click', () => void applySkin(null))
  mountPanel(panel)
  wireDismiss(panel, () => { if (visible) toggleSkinsPanel() })
}

function render(): void {
  const status = panel?.querySelector<HTMLElement>('#skins-status')
  if (!status) return
  const s = savedSkin()
  setTone(status, s ? t('Skin: {name}', { name: s.name }) : t('Default skin'), 'muted')
}
