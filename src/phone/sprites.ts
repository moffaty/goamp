/** The skin's own button pictures on GOAMP's big buttons. */
import { t } from '../i18n'

export interface ButtonState {
  playing: boolean
  shuffle: boolean
  repeat: boolean
}

export const deckHtml = (): string => {
  const names: Record<string, string> = { shuffle: t('Shuffle'), previous: t('Previous'), play: t('Play'), next: t('Next'), repeat: t('Repeat') }
  return Object.entries(names)
    .map(([id, name]) => `<button type="button" data-sprite="${id}" data-act="${id === 'play' ? 'toggle' : id}" aria-label="${name}"></button>`)
    .join('')
}

export function paintButtons(root: HTMLElement, now: ButtonState): void {
  for (const b of root.querySelectorAll<HTMLElement>('[data-sprite]')) {
    const id = b.dataset.act === 'toggle' ? (now.playing ? 'pause' : 'play') : b.dataset.sprite!
    if (b.dataset.act === 'toggle') b.setAttribute('aria-label', now.playing ? t('Pause') : t('Play'))
    if (id === 'shuffle' || id === 'repeat') b.setAttribute('aria-pressed', String(now[id]))
    const own = document.querySelector<HTMLElement>(`#main-window #${id}`)
    if (!own) continue
    const css = getComputedStyle(own)
    b.style.setProperty('--w', String(own.offsetWidth || 23))
    b.style.setProperty('--h', String(own.offsetHeight || 18))
    b.style.setProperty('--sprite', css.backgroundImage)
  }
}
