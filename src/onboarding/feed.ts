/** A long list that keeps only the part near the screen in the page, and is walked with the arrow keys. */
export interface Chunk { ids: string[]; note?: string; el: HTMLElement; on: boolean; h: number }
export class Feed {
  chunks: Chunk[] = []
  private over = false
  constructor(private scroll: HTMLElement, private host: HTMLElement, private next: () => Pick<Chunk, 'ids' | 'note'> | null, private html: (c: Chunk) => string, private mounted: (c: Chunk) => void = () => {}) {
    scroll.addEventListener('scroll', () => this.fill(), { passive: true })
    // One Tab stop for the whole list, so the buttons after it stay reachable.
    host.addEventListener('focusin', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button')
      if (t) { host.querySelectorAll('[tabindex="0"]').forEach((x) => x.setAttribute('tabindex', '-1')); t.tabIndex = 0 }
    })
    host.addEventListener('keydown', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button')
      if (!t || !e.key.startsWith('Arrow')) return
      e.preventDefault()
      e.stopPropagation()
      const all = [...host.querySelectorAll<HTMLElement>('button')]
      const i = all.indexOf(t)
      let to: HTMLElement | undefined
      if (e.key === 'ArrowRight') to = all[i + 1]
      else if (e.key === 'ArrowLeft') to = all[i - 1]
      else {
        const down = e.key === 'ArrowDown'
        const a = t.getBoundingClientRect()
        let best = Infinity
        for (const x of all) {
          const b = x.getBoundingClientRect()
          const dy = down ? b.top - a.top : a.top - b.top
          const n = dy * 10 + Math.abs(b.left + b.width / 2 - a.left - a.width / 2)
          if (dy > 4 && n < best) { best = n; to = x }
        }
      }
      to?.focus({ preventScroll: true })
      to?.scrollIntoView({ block: 'nearest' })
    })
  }
  reset(): void {
    this.host.replaceChildren()
    this.chunks = []
    this.over = false
    this.scroll.scrollTop = 0
    this.fill()
  }
  private mount(c: Chunk): void { c.el.innerHTML = this.html(c); c.el.style.height = ''; c.on = true; this.mounted(c) }
  redraw(c: Chunk): void { if (c.on) this.mount(c); else c.h = 0 }
  chunkOf(el: Element): Chunk { const box = el.closest('.tw-chunk'); return this.chunks.find((c) => c.el === box)! }
  fill(): void {
    let guard = 6
    while (!this.over && guard-- && this.scroll.scrollHeight - this.scroll.scrollTop - this.scroll.clientHeight < 700) {
      const n = this.next()
      if (!n) { this.over = true; break }
      const c: Chunk = { ...n, el: document.createElement('div'), on: false, h: 0 }
      c.el.className = 'tw-chunk'
      this.host.append(c.el)
      this.chunks.push(c)
      this.mount(c)
    }
    // Far chunks become empty boxes of the same height, and come back when near.
    const a = this.scroll.scrollTop - 1200, b = this.scroll.scrollTop + this.scroll.clientHeight + 1200
    const change: [Chunk, number][] = []
    for (const c of this.chunks) {
      const top = c.el.offsetTop, h = c.el.offsetHeight
      const close = top + h > a && top < b
      if (close !== c.on && (close || !c.el.contains(document.activeElement))) change.push([c, h])
    }
    for (const [c, h] of change) {
      if (c.on) { c.h = h; c.el.style.height = `${h}px`; c.el.replaceChildren(); c.on = false } else this.mount(c)
    }
    if (!this.host.querySelector('[tabindex="0"]')) {
      const view = this.scroll.getBoundingClientRect().top
      ;[...this.host.querySelectorAll<HTMLElement>('button')].find((x) => x.getBoundingClientRect().top >= view)?.setAttribute('tabindex', '0')
    }
  }
  /** Runs `change` with `el` staying where it is on the screen. */
  hold(el: HTMLElement, change: () => void): void {
    const was = el.getBoundingClientRect().top
    change()
    if (el.isConnected) this.scroll.scrollTop += el.getBoundingClientRect().top - was
  }
}

