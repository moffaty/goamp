import { t } from '../i18n'

const LETTERS: Record<string, string[]> = {
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'], O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
}
/** Falling code settles into GOAMP in about two seconds, then runs off the screen beneath. */
export function intro(host: HTMLElement, ready: Promise<unknown>, done: () => void): () => void {
  const c = document.createElement('canvas')
  c.className = 'tw-intro'
  c.setAttribute('role', 'img')
  c.setAttribute('aria-label', 'GOAMP')
  c.title = t('Click to skip')
  host.append(c)
  const W = host.clientWidth, H = host.clientHeight, k = Math.max(1, Math.min(2, devicePixelRatio))
  c.width = W * k; c.height = H * k
  const g = c.getContext('2d')!
  g.scale(k, k)
  const glyphs = 'ｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ0123456789Z:=*+'
  const any = () => glyphs[Math.floor(Math.random() * glyphs.length)]
  const cols = 35, cell = W / cols, rows = Math.ceil(H / cell)
  const top = Math.round((rows - 7) / 2) - 1
  const lock = new Map<number, number>() // cell -> when it stops
  ;[...'GOAMP'].forEach((l, n) => LETTERS[l].forEach((line, y) => [...line].forEach((p, x) => {
    if (p === '#') lock.set((top + y) * cols + 3 + n * 6 + x, 700 + Math.random() * 750)
  })))
  const drops = Array.from({ length: cols }, () => ({ at: -Math.random() * rows * 1.1, v: 26 + Math.random() * 26, len: 8 + Math.random() * 16 }))
  const chars = Array.from({ length: cols * rows }, any)
  g.textBaseline = 'middle'; g.textAlign = 'center'
  g.font = `bold ${Math.round(cell)}px "MS Gothic", "Lucida Console", monospace`
  const from = performance.now()
  let loaded = false, wipe = 0, frame = 0, over = false
  ready.finally(() => { loaded = true }).catch(() => {})
  const end = () => {
    if (over) return
    over = true
    cancelAnimationFrame(frame)
    clearInterval(late)
    window.removeEventListener('keydown', key_, true)
    window.removeEventListener('pointerdown', press, true)
    c.remove()
    done()
  }
  const draw = () => {
    if (over) return
    const t = performance.now() - from
    if (!wipe && t > 1900 && loaded) wipe = t
    g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H)
    const rain = t < 1300 ? 1 : Math.max(loaded ? 0 : 0.35, 1 - (t - 1300) / 450)
    for (let i = 0; i < 40; i++) chars[Math.floor(Math.random() * chars.length)] = any()
    drops.forEach((d, x) => {
      const head = d.at + (d.v * t) / 1000
      const y0 = Math.floor(head % (rows + d.len + 6))
      for (let j = 0; j < d.len; j++) {
        const y = y0 - j
        if (y < 0 || y >= rows) continue
        g.globalAlpha = rain * (1 - j / d.len)
        g.fillStyle = j ? '#00ff00' : '#c4ffc4'
        g.fillText(chars[y * cols + x], (x + 0.5) * cell, (y + 0.5) * cell)
      }
    })
    lock.forEach((at, i) => {
      if (t < at) return
      const x = (i % cols) * cell, y = Math.floor(i / cols) * cell
      // A fresh cell is a bright glyph, then it hardens into a block of the letter.
      const solid = Math.min(1, Math.max(0, (t - at - 120) / 260))
      g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(x, y, cell, cell)
      g.globalAlpha = solid; g.fillStyle = '#00ff00'; g.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1)
      if (solid < 1) { g.globalAlpha = 1 - solid; g.fillStyle = '#c4ffc4'; g.fillText(chars[i], x + cell / 2, y + cell / 2) }
    })
    if (wipe) {
      const p = (t - wipe) / 380
      if (p >= 1.4) return end()
      drops.forEach((d, x) => g.clearRect(x * cell - 0.5, 0, cell + 1, Math.max(0, p - (d.v - 26) / 65) * H * 1.02))
    }
    frame = requestAnimationFrame(draw)
  }
  const key_ = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); end() }
  const press = (e: PointerEvent) => { if (e.target !== c) end() }
  window.addEventListener('keydown', key_, true)
  window.addEventListener('pointerdown', press, true)
  c.addEventListener('click', (e) => { e.stopPropagation(); end() })
  // A hidden page gets no frames: do not keep it waiting.
  const late = setInterval(() => { if (loaded && performance.now() - from > 3000) end() }, 300)
  draw()
  return end
}

