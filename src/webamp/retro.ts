/**
 * Retro Winamp-style window chrome + pixel icon pack for GOAMP dynamic panels.
 *
 * Panels register bare DOM (`ctx.ui.registerPanel`); PanelHost wraps each in a
 * `retroWindow()` so every panel gets an authentic beveled title bar, draggable
 * header and a pixel close button — without each feature reinventing chrome.
 */
import { t } from '../i18n'
import { ensureRetroStyles } from './retro-ui'

// ── Pixel icon pack (inline SVG, no assets) ──────────────────────────────────
// 8×8 crisp-edges glyphs. Grows as consumers appear — only what's used ships.
// fill=currentColor: a glyph takes the colour of the text around it.
const SVG = '<svg viewBox="0 0 8 8" width="8" height="8" shape-rendering="crispEdges" fill="currentColor">'
const ICONS: Record<string, string> = {
  // classic Winamp titlebar close: an X in the corner.
  close:
    SVG +
    '<rect x="1" y="1" width="1" height="1"/><rect x="6" y="1" width="1" height="1"/>' +
    '<rect x="2" y="2" width="1" height="1"/><rect x="5" y="2" width="1" height="1"/>' +
    '<rect x="3" y="3" width="2" height="2"/>' +
    '<rect x="2" y="5" width="1" height="1"/><rect x="5" y="5" width="1" height="1"/>' +
    '<rect x="1" y="6" width="1" height="1"/><rect x="6" y="6" width="1" height="1"/></svg>',
  // ascending bar-chart columns.
  charts:
    SVG +
    '<rect x="1" y="5" width="1" height="2"/>' +
    '<rect x="3" y="3" width="1" height="4"/>' +
    '<rect x="5" y="1" width="1" height="6"/></svg>',
  // two peers linked by a bar.
  peers:
    SVG +
    '<rect x="1" y="2" width="2" height="2"/><rect x="5" y="2" width="2" height="2"/>' +
    '<rect x="3" y="2" width="2" height="1"/>' +
    '<rect x="1" y="5" width="2" height="1"/><rect x="5" y="5" width="2" height="1"/></svg>',
  // classic folder with a tab.
  folder:
    SVG +
    '<rect x="1" y="2" width="3" height="1"/>' +
    '<rect x="0" y="3" width="8" height="4"/></svg>',
  // eighth note.
  note:
    SVG +
    '<rect x="5" y="1" width="1" height="5"/>' +
    '<rect x="6" y="1" width="1" height="2"/>' +
    '<rect x="2" y="5" width="3" height="2"/></svg>',
  // plus sign.
  plus: SVG + '<rect x="3" y="1" width="2" height="6"/><rect x="1" y="3" width="6" height="2"/></svg>',
  // pencil, on the diagonal.
  edit:
    SVG +
    '<rect x="5" y="1" width="2" height="1"/><rect x="4" y="2" width="2" height="1"/>' +
    '<rect x="3" y="3" width="2" height="1"/><rect x="2" y="4" width="2" height="1"/>' +
    '<rect x="1" y="5" width="2" height="1"/><rect x="1" y="6" width="1" height="1"/></svg>',
  // play triangle.
  play:
    SVG +
    '<rect x="2" y="1" width="1" height="6"/><rect x="3" y="2" width="1" height="4"/>' +
    '<rect x="4" y="3" width="1" height="2"/></svg>',
  // magnifying glass.
  search:
    SVG +
    '<rect x="2" y="0" width="3" height="1"/><rect x="1" y="1" width="1" height="1"/><rect x="5" y="1" width="1" height="1"/>' +
    '<rect x="0" y="2" width="1" height="3"/><rect x="6" y="2" width="1" height="3"/>' +
    '<rect x="1" y="5" width="1" height="1"/><rect x="5" y="5" width="1" height="1"/><rect x="2" y="6" width="3" height="1"/>' +
    '<rect x="6" y="6" width="1" height="1"/><rect x="7" y="7" width="1" height="1"/></svg>',
  // radio set with an aerial.
  radio:
    SVG +
    '<rect x="5" y="0" width="1" height="1"/><rect x="4" y="1" width="1" height="1"/><rect x="3" y="2" width="1" height="1"/>' +
    '<rect x="0" y="3" width="8" height="1"/><rect x="0" y="7" width="8" height="1"/><rect x="0" y="4" width="1" height="3"/><rect x="7" y="4" width="1" height="3"/>' +
    '<rect x="2" y="5" width="2" height="1"/><rect x="5" y="5" width="1" height="1"/></svg>',
  // three lines.
  menu: SVG + '<rect x="1" y="1" width="6" height="1"/><rect x="1" y="4" width="6" height="1"/><rect x="1" y="7" width="6" height="1"/></svg>',
  // filled star: a favourite.
  star:
    SVG +
    '<rect x="3" y="0" width="2" height="2"/><rect x="0" y="2" width="8" height="2"/>' +
    '<rect x="1" y="4" width="6" height="1"/><rect x="1" y="5" width="2" height="2"/>' +
    '<rect x="5" y="5" width="2" height="2"/></svg>',
  // outlined star: not a favourite yet.
  'star-off':
    SVG +
    '<rect x="3" y="0" width="2" height="1"/><rect x="2" y="1" width="1" height="1"/>' +
    '<rect x="5" y="1" width="1" height="1"/><rect x="0" y="2" width="3" height="1"/>' +
    '<rect x="5" y="2" width="3" height="1"/><rect x="1" y="3" width="1" height="4"/>' +
    '<rect x="6" y="3" width="1" height="4"/><rect x="3" y="5" width="2" height="1"/></svg>',
  // square loop: refresh.
  refresh:
    SVG +
    '<rect x="1" y="1" width="5" height="1"/><rect x="1" y="2" width="1" height="3"/>' +
    '<rect x="2" y="6" width="5" height="1"/><rect x="6" y="3" width="1" height="3"/>' +
    '<rect x="5" y="0" width="1" height="3"/><rect x="2" y="5" width="1" height="3"/></svg>',
  // solid dot: live status.
  dot: SVG + '<rect x="2" y="2" width="4" height="4"/></svg>',
  // check mark: an option that is on.
  check:
    SVG +
    '<rect x="1" y="4" width="1" height="1"/><rect x="2" y="5" width="1" height="1"/>' +
    '<rect x="3" y="4" width="1" height="2"/><rect x="4" y="3" width="1" height="1"/>' +
    '<rect x="5" y="2" width="1" height="1"/><rect x="6" y="1" width="1" height="1"/></svg>',
  // thumb down, drawn as a down arrow: less like this.
  down:
    SVG +
    '<rect x="3" y="1" width="2" height="4"/><rect x="1" y="4" width="6" height="1"/>' +
    '<rect x="2" y="5" width="4" height="1"/><rect x="3" y="6" width="2" height="1"/></svg>',
  // up arrow: more like this.
  up:
    SVG +
    '<rect x="3" y="1" width="2" height="1"/><rect x="2" y="2" width="4" height="1"/>' +
    '<rect x="1" y="3" width="6" height="1"/><rect x="3" y="4" width="2" height="3"/></svg>',
}

/** Returns the inline SVG markup for a pixel icon, or '' if unknown. */
export function retroIcon(name: keyof typeof ICONS | string): string {
  return ICONS[name] ?? ''
}

/** 'p2p-peers' → 'P2P Peers'. Best-effort prettify for titlebars. */
export function prettifyPanelId(id: string): string {
  if (id === 'charts') return t('My stats')
  const acronyms = new Set(['p2p', 'ui'])
  return t(id
    .split(/[-_]/)
    .map((w) => (acronyms.has(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' '))
}

/**
 * Wraps `body` in a retro Winamp window frame. The returned element carries the
 * title bar (draggable, moves `dragTarget`) and a close button (calls onClose).
 * `dragTarget` is the positioned container PanelHost mounts (defaults to the
 * frame itself if the frame is positioned).
 */
export function retroWindow(
  opts: {
    title: string
    onClose: () => void
    dragTarget?: HTMLElement
    /** Called when a drag ends, with the target's final left/top in px. */
    onDragEnd?: (left: number, top: number) => void
    /** Optional id and accessible name for the close button. */
    closeId?: string
    closeLabel?: string
  },
  body: HTMLElement,
): HTMLElement {
  // Every look lives in the shared stylesheet (retro-ui.ts), not inline.
  ensureRetroStyles()
  const win = document.createElement('div')
  win.className = 'goamp-retro-window'

  const bar = document.createElement('div')
  bar.className = 'goamp-retro-titlebar'

  const titleEl = document.createElement('span')
  titleEl.className = 'goamp-retro-title'
  titleEl.textContent = opts.title
  bar.appendChild(titleEl)

  const close = document.createElement('button')
  close.className = 'goamp-retro-close'
  if (opts.closeId) close.id = opts.closeId
  close.setAttribute('aria-label', opts.closeLabel ?? 'Close')
  close.innerHTML = retroIcon('close')
  // A press on the close button must not start a drag of the window.
  close.addEventListener('mousedown', (e) => e.stopPropagation())
  close.addEventListener('click', (e) => {
    e.stopPropagation()
    opts.onClose()
  })
  bar.appendChild(close)

  win.appendChild(bar)
  win.appendChild(body)

  // Windowshade: double-click the titlebar collapses to titlebar-only, again restores.
  bar.addEventListener('dblclick', () => {
    body.style.display = body.style.display === 'none' ? '' : 'none'
  })

  // Drag the whole window by its title bar.
  const target = opts.dragTarget ?? win
  bar.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    const rect = target.getBoundingClientRect()
    const offX = e.clientX - rect.left
    const offY = e.clientY - rect.top
    const move = (ev: MouseEvent) => {
      target.style.left = `${ev.clientX - offX}px`
      target.style.top = `${ev.clientY - offY}px`
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      opts.onDragEnd?.(parseFloat(target.style.left) || 0, parseFloat(target.style.top) || 0)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  })

  return win
}
