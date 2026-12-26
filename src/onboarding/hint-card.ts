/**
 * A small card that points at a part of the player. Not a window: it neither
 * dims the player nor takes the keyboard, and there is only ever one.
 */
import { dressPopup } from '../webamp/retro-ui'

export interface CardButton {
  label: string
  primary?: boolean
  run?: () => void
}

export interface CardOptions {
  /** Where to point; the card stands in the middle when it is not on screen. */
  target?: string
  title?: string
  text: string
  buttons: CardButton[]
  /** Escape, or a card put in its place. */
  onDismiss?: () => void
}

const GAP = 10
let shown: { box: HTMLElement; frame: HTMLElement; stop: () => void } | null = null

export const isCardOpen = () => shown !== null

export function closeCard(): void {
  shown?.stop()
  shown?.box.remove()
  shown?.frame.remove()
  shown = null
}

export function showCard(opts: CardOptions): void {
  closeCard()
  const box = document.createElement('div')
  box.id = 'goamp-hint'
  box.setAttribute('role', 'status')
  dressPopup(box)
  box.style.cssText += 'position:fixed;z-index:19990;width:280px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:10px 12px;display:flex;flex-direction:column;gap:8px;color:var(--gr-text);'
  if (opts.title) {
    const title = document.createElement('strong')
    title.textContent = opts.title
    box.append(title)
  }
  const text = document.createElement('div')
  text.textContent = opts.text
  const row = document.createElement('div')
  row.className = 'gr-row-inline'
  row.style.justifyContent = 'flex-end'
  for (const b of opts.buttons) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = `gr-btn${b.primary ? ' gr-btn--primary' : ''}`
    el.textContent = b.label
    el.addEventListener('click', () => {
      closeCard()
      b.run?.()
    })
    row.append(el)
  }
  box.append(text, row)

  const frame = document.createElement('div')
  frame.className = 'goamp-hint-frame goamp-skin-colors'
  frame.style.cssText = 'position:fixed;z-index:19989;pointer-events:none;box-sizing:border-box;border:2px solid var(--gr-lcd);'
  // The colors come from the skin, as in the card.
  for (const name of ['--skin-bg', '--skin-text', '--skin-current']) frame.style.setProperty(name, box.style.getPropertyValue(name))

  // Whoever opens a window has found the way, and the card would cover it.
  const windows = () => [...document.querySelectorAll<HTMLElement>('.goamp-skin-window')].filter((w) => w.style.display !== 'none' && w !== box).length
  let open = windows()
  const place = () => {
    const now = windows()
    if (now > open) {
      closeCard()
      return
    }
    open = now
    const r = opts.target ? document.querySelector(opts.target)?.getBoundingClientRect() : undefined
    const on = !!r && r.width > 0
    frame.style.display = on ? 'block' : 'none'
    const w = box.offsetWidth
    const h = box.offsetHeight
    let left = (window.innerWidth - w) / 2
    let top = (window.innerHeight - h) / 2
    if (on) {
      Object.assign(frame.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` })
      // Beside the player when there is room, so that it covers nothing.
      const player = document.querySelector('#main-window')?.getBoundingClientRect()
      if (player && player.left - GAP - w >= 8) [left, top] = [player.left - GAP - w, r.top]
      else if (player && player.right + GAP + w <= window.innerWidth - 8) [left, top] = [player.right + GAP, r.top]
      else [left, top] = [r.left, r.bottom + GAP + h <= window.innerHeight ? r.bottom + GAP : r.top - GAP - h]
    }
    box.style.left = `${Math.round(Math.max(8, Math.min(left, window.innerWidth - w - 8)))}px`
    box.style.top = `${Math.round(Math.max(8, Math.min(top, window.innerHeight - h - 8)))}px`
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopImmediatePropagation()
    closeCard()
    opts.onDismiss?.()
  }
  document.body.append(frame, box)
  place()
  // The player can be dragged or scaled while the card points at it.
  const follow = setInterval(place, 250)
  document.addEventListener('keydown', onKey, true)
  shown = {
    box,
    frame,
    stop: () => {
      clearInterval(follow)
      document.removeEventListener('keydown', onKey, true)
    },
  }
}
