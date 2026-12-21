/**
 * Skin authors pick playlist colors by eye, and some put text on a background
 * of nearly the same color. GOAMP windows keep the skin's hue but move the
 * text toward white or black until it can be read.
 */

type RGB = [number, number, number]

function parse(color: string): RGB | null {
  const hex = color.trim().replace(/^#/, '')
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
  if (!/^[0-9a-f]{6}$/i.test(full)) return null
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as RGB
}

const hex = (c: RGB) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()

function luminance([r, g, b]: RGB): number {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast ratio of two colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const ca = parse(a)
  const cb = parse(b)
  if (!ca || !cb) return 21
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** `fg`, or the nearest shade of it toward white or black that reads on `bg`. */
export function readable(fg: string, bg: string, min = 4.5): string {
  const f = parse(fg)
  const b = parse(bg)
  if (!f || !b || contrast(fg, bg) >= min) return fg
  const target: RGB = luminance(b) < 0.18 ? [255, 255, 255] : [0, 0, 0]
  let best = fg
  for (let step = 1; step <= 10; step++) {
    const mix = f.map((v, i) => v + (target[i] - v) * (step / 10)) as RGB
    best = hex(mix)
    if (contrast(best, bg) >= min) return best
  }
  return best
}
