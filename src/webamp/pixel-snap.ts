// The skin is pixel art. At a fractional display scale such as 125% one skin
// pixel would cover 1.25 screen pixels, so some come out one screen pixel wide
// and some two, and the art looks chewed. Zooming the player so a skin pixel
// covers a whole number of screen pixels keeps every pixel the same size:
// 1 at 125%, 2 at 150% and 200%. The packaged Windows app already renders at
// 1x, where this does nothing.

/** The zoom that makes one skin pixel cover a whole number of screen pixels. */
export function snapZoom(devicePixelRatio: number): number {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1
  return Math.max(1, Math.round(dpr)) / dpr
}

/**
 * Keeps `el` at the snapped zoom, following the display scale when the
 * window moves to another screen or the browser zoom changes.
 */
export function applyPixelSnap(el: HTMLElement, win: Window = window): () => void {
  let query: MediaQueryList | null = null
  const update = () => {
    const zoom = snapZoom(win.devicePixelRatio)
    el.style.zoom = Math.abs(zoom - 1) < 0.001 ? '' : String(zoom)
    query?.removeEventListener('change', update)
    query = win.matchMedia?.(`(resolution: ${win.devicePixelRatio}dppx)`) ?? null
    query?.addEventListener('change', update)
  }
  update()
  return () => query?.removeEventListener('change', update)
}
