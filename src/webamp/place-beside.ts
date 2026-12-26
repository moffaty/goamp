const GAP = 12

/**
 * Put the card to the right of the player windows, or to their left when the
 * right side has no room. In a window too narrow for either, it goes under
 * the first anchor (the main window) and scrolls, so the player's own
 * controls stay reachable. With no visible anchor it keeps the default spot.
 */
export function placeBeside(panel: HTMLElement, anchors: Element[]): void {
  if (panel.classList.contains('gr-skin')) return
  const rects = anchors.map((a) => a.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
  if (rects.length === 0) return
  const left = Math.min(...rects.map((r) => r.left))
  const right = Math.max(...rects.map((r) => r.right))
  const top = Math.min(...rects.map((r) => r.top))
  const width = panel.offsetWidth || 320
  let x: number
  let y = Math.max(8, top)
  if (right + GAP + width <= window.innerWidth) x = right + GAP
  else if (left - GAP - width >= 0) x = left - GAP - width
  else {
    const main = rects[0]
    x = Math.max(8, Math.min(main.left, window.innerWidth - width - 8))
    y = main.bottom + GAP / 2
    panel.style.maxHeight = `${Math.max(120, Math.round(window.innerHeight - y - 8))}px`
  }
  panel.style.left = `${Math.round(x)}px`
  panel.style.top = `${Math.round(y)}px`
}
