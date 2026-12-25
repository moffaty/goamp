/** Pictures of the genre and artist screens: photos, small pixel icons and the falling-code texture. */
import { escapeHtml } from '../lib/ui-utils'

const px = (rows: string[], cls: string) =>
  `<svg class="${cls}" viewBox="0 0 ${rows[0].length} ${rows.length}" aria-hidden="true" shape-rendering="crispEdges">${rows
    .flatMap((r, y) => [...r].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ''))).join('')}</svg>`
export const CHECK = px(['.......#', '......##', '#....##.', '##..##..', '.####...', '..##....'], 'tw-check')
export const CROSS = px(['##...##', '.##.##.', '..###..', '.##.##.', '##...##'], 'tw-cross')
export const PLAY = px(['#....', '##...', '###..', '####.', '#####', '####.', '###..', '##...', '#....'], 'tw-play')

/** A square picture; a missing one becomes a tile with initials. */
export function pic(src: string | null, name: string, eager = false, under = ''): string {
  const ini = name.replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0].toUpperCase()).join('')
  return `<span class="tw-pic"><span class="tw-ini" aria-hidden="true">${escapeHtml(ini)}</span>${
    under ? `<img src="${escapeHtml(under)}" alt="" draggable="false">` : ''}${
    src ? `<img src="${escapeHtml(src)}" alt="" ${eager ? '' : 'loading="lazy"'} draggable="false">` : ''}</span>`
}

/** Falling-code texture in the skin's own colour. Laid over a grey photo with
 *  "multiply", so the photo shows through as if it were made of glyphs. */
export function codeTexture(color: string, cell: number, head0 = '#fff'): string {
  const glyphs = 'ｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ0123456789Z:=*+'
  const cols = 32, rows = 32, k = 2
  const c = document.createElement('canvas')
  c.width = cols * cell * k; c.height = rows * (cell + 1) * k
  const g = c.getContext('2d')!
  g.scale(k, k)
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = color; g.globalAlpha = 0.42; g.fillRect(0, 0, c.width, c.height)
  g.font = `bold ${cell + 1}px "MS Gothic", "Lucida Console", monospace`
  g.textBaseline = 'top'
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let x = 0; x < cols; x++) {
    const head = Math.floor(rnd() * rows), len = 10 + Math.floor(rnd() * 14)
    for (let y = 0; y < rows; y++) {
      const behind = (head - y + rows) % rows
      g.globalAlpha = behind < len ? 1 - (0.45 * behind) / len : 0.5
      g.fillStyle = behind === 0 ? head0 : color
      g.fillText(glyphs[Math.floor(rnd() * glyphs.length)], x * cell, y * (cell + 1))
    }
  }
  return `url(${c.toDataURL()})`
}

