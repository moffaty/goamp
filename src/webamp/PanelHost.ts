import type { UIRegistry } from '../core/UIRegistry'
import type { IKVStorage } from '../core/KVStorage'
import { retroWindow, prettifyPanelId } from './retro'
import { bringToFront, retroPanel, mountPanel } from './retro-ui'
import { webampLayer } from './skin-window'

/** Keep at least this much of a panel on-screen so its titlebar stays grabbable. */
const MARGIN = 40
type Pos = { left: number; top: number }

/**
 * Generic host for panels registered via `ctx.ui.registerPanel(id, render)`.
 * Lazy: the render fn runs on first open; later toggles just flip visibility.
 * Reads `registry.panels` live, so panels registered after the host is created
 * (any feature init order) still resolve.
 */
export class PanelHost {
  private mounted = new Map<string, HTMLElement>()

  constructor(
    private readonly registry: UIRegistry,
    private readonly storage?: IKVStorage,
  ) {}

  toggle(id: string): void {
    const existing = this.mounted.get(id)
    if (existing) {
      const shown = existing.closest('[data-goamp-skin]') ? 'flex' : ''
      const opening = existing.style.display === 'none'
      // Built anew each time it opens: what it lists has changed since.
      const body = opening ? existing.querySelector('.goamp-skin-body') : null
      const render = this.registry.panels.get(id)
      if (body && render) {
        const content = render()
        content.style.width = ''
        body.replaceChildren(content)
      }
      existing.style.display = opening ? shown : 'none'
      return
    }

    const render = this.registry.panels.get(id)
    if (!render) return // unknown id — silently ignore

    // Once Webamp is on screen, the panel is a skin window like the others:
    // the skin's frame, snapping, and free space beside the player.
    if (webampLayer()) {
      const content = render()
      const width = parseInt(content.style.width, 10) || 320
      content.style.width = ''
      const win = retroPanel({
        id: `panel-${id}`,
        title: prettifyPanelId(id),
        width,
        onClose: () => this.toggle(id),
        bodyClass: 'gr-body--flush',
      })
      win.panel.classList.add('goamp-dynamic-panel')
      win.panel.dataset.panelId = id
      win.body.appendChild(content)
      mountPanel(win.panel)
      win.panel.style.display = 'flex'
      this.mounted.set(id, win.panel)
      return
    }

    const container = document.createElement('div')
    container.className = 'goamp-dynamic-panel'
    container.dataset.panelId = id
    // Restore the last dragged position (clamped on-screen), else default.
    const saved = this.storage?.get<Pos>(this.posKey(id))
    const pos = this.clamp(saved ?? { left: 120, top: 120 })
    container.style.cssText = `position:fixed;left:${pos.left}px;top:${pos.top}px;`
    // Click anywhere on the panel raises it above the others.
    container.addEventListener('mousedown', () => this.bringToFront(container))
    // Wrap the panel body in retro Winamp chrome (draggable titlebar + close).
    const frame = retroWindow(
      {
        title: prettifyPanelId(id),
        onClose: () => this.toggle(id),
        dragTarget: container,
        onDragEnd: (left, top) => {
          const clamped = this.clamp({ left, top })
          this.storage?.set(this.posKey(id), clamped)
        },
      },
      render(),
    )
    container.appendChild(frame)
    document.body.appendChild(container)
    this.mounted.set(id, container)
    this.bringToFront(container)
  }

  private posKey(id: string): string {
    return `panel-pos:${id}`
  }

  private bringToFront(container: HTMLElement): void {
    // One z-order for every GOAMP window, hosted here or not.
    bringToFront(container)
  }

  /** Keep the titlebar inside the viewport (never fully off-screen). */
  private clamp(pos: Pos): Pos {
    return {
      left: Math.min(Math.max(0, pos.left), Math.max(0, window.innerWidth - MARGIN)),
      top: Math.min(Math.max(0, pos.top), Math.max(0, window.innerHeight - MARGIN)),
    }
  }

  destroy(): void {
    for (const el of this.mounted.values()) (el.closest('[data-goamp-skin]') ?? el).remove()
    this.mounted.clear()
  }
}
