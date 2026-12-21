import type Webamp from 'webamp'
import { retroPanel, mountPanel, setTone, errorText } from '../webamp/retro-ui'
import { wireDismiss, escapeHtml } from '../lib/ui-utils'
import { t } from '../i18n'
import { loadSkin } from '../webamp/file-actions'
import {
  FEATURED, BASE_SKIN, MUSEUM_SITE, skinUrl, randomMuseumSkin, rememberSkin, savedSkin, type SkinChoice,
} from './skin-museum'

let panel: HTMLDivElement | null = null
let visible = false
let webampRef: Webamp | null = null

/** Loads the skin chosen last time, once Webamp is on screen. */
export function initSkins(webamp: Webamp): void {
  webampRef = webamp
  const saved = savedSkin()
  if (saved) webamp.setSkinFromUrl(saved.url)
}

/** Switches to `skin` and keeps it for the next start. */
export function applySkin(skin: SkinChoice | null): void {
  if (!webampRef) return
  webampRef.setSkinFromUrl(skin?.url ?? skinUrl(BASE_SKIN.md5))
  rememberSkin(skin)
  render()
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
      if (s) applySkin({ url: skinUrl(s.md5), name: s.name })
    })
  })
  const status = win.body.querySelector<HTMLElement>('#skins-status')!
  const random = win.body.querySelector<HTMLButtonElement>('#skins-random')!
  random.addEventListener('click', async () => {
    random.disabled = true
    setTone(status, t('Picking a skin'), 'info')
    try {
      const s = await randomMuseumSkin()
      applySkin({ url: skinUrl(s.md5), name: s.name })
    } catch (e) {
      setTone(status, errorText(e), 'error')
    } finally {
      random.disabled = false
    }
  })
  win.body.querySelector('#skins-file')!.addEventListener('click', () => { if (webampRef) loadSkin(webampRef) })
  win.body.querySelector('#skins-base')!.addEventListener('click', () => applySkin(null))
  mountPanel(panel)
  wireDismiss(panel, () => { if (visible) toggleSkinsPanel() })
}

function render(): void {
  const status = panel?.querySelector<HTMLElement>('#skins-status')
  if (!status) return
  const s = savedSkin()
  setTone(status, s ? t('Skin: {name}', { name: s.name }) : t('Default skin'), 'muted')
}
