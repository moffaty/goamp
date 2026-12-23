// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { dockedTo, freeSpot, overlaps, snapTo, snapToAny, titleLetters, touches, webampLayer, isSkinWindow, growInPlace } from './skin-window'
import { retroPanel, mountPanel, bringToFront } from './retro-ui'

const room = { x: 0, y: 0, width: 1200, height: 900 }
const main = { x: 300, y: 100, width: 275, height: 116 }
const playlist = { x: 300, y: 216, width: 275, height: 232 }

describe('snapping', () => {
  it('snaps an edge within 15 px to a neighbour, like Webamp', () => {
    expect(snapTo({ x: 585, y: 110, width: 200, height: 100 }, main)).toEqual({ x: 575, y: 100 })
    expect(snapTo({ x: 700, y: 400, width: 200, height: 100 }, main)).toEqual({ x: undefined, y: undefined })
  })

  it('takes the closest snap per axis', () => {
    expect(snapToAny({ x: 578, y: 205, width: 200, height: 100 }, [main, playlist])).toEqual({ x: 575, y: 216 })
  })
})

describe('freeSpot', () => {
  it('opens beside the player, not over it', () => {
    const spot = freeSpot({ width: 320, height: 300 }, [main, playlist], room)!
    expect(spot).toEqual({ x: 575, y: 100 })
    expect(overlaps({ ...spot, width: 320, height: 300 }, main)).toBe(false)
  })

  it('goes to the next side when the right is taken', () => {
    const welcome = { x: 575, y: 100, width: 320, height: 300 }
    const spot = freeSpot({ width: 280, height: 200 }, [main, playlist, welcome], room)!
    for (const t of [main, playlist, welcome]) {
      expect(overlaps({ ...spot, width: 280, height: 200 }, t)).toBe(false)
    }
  })

  it('stays inside the visible room', () => {
    const spot = freeSpot({ width: 320, height: 300 }, [{ x: 900, y: 0, width: 275, height: 116 }], room)!
    expect(spot.x + 320).toBeLessThanOrEqual(room.width)
    expect(spot.y).toBeGreaterThanOrEqual(0)
  })

  it('covers as little as possible when nothing is free', () => {
    const tiny = { x: 0, y: 0, width: 400, height: 300 }
    const blocker = { x: 0, y: 0, width: 400, height: 300 }
    const spot = freeSpot({ width: 400, height: 300 }, [blocker], tiny)
    expect(spot).not.toBeNull()
  })

  it('has nothing to say when nothing is open', () => {
    expect(freeSpot({ width: 100, height: 100 }, [], room)).toBeNull()
  })
})

describe('docking', () => {
  const main = { x: 0, y: 100, width: 275, height: 116 }
  it('touching means edge to edge with some overlap', () => {
    expect(touches({ x: 0, y: 0, width: 400, height: 100 }, main)).toBe(true)
    expect(touches({ x: 275, y: 150, width: 100, height: 50 }, main)).toBe(true)
    expect(touches({ x: 0, y: 0, width: 400, height: 90 }, main)).toBe(false)
    expect(touches({ x: 275, y: 0, width: 100, height: 100 }, main)).toBe(false)
  })
  it('follows chains of docked windows and leaves loose ones', () => {
    const above = { x: 0, y: 0, width: 400, height: 100 }
    const onAbove = { x: 400, y: 0, width: 100, height: 100 }
    const loose = { x: 600, y: 600, width: 100, height: 100 }
    expect(dockedTo([main], [loose, onAbove, above])).toEqual([1, 2])
  })
})

describe('freeSpot order', () => {
  it('tries the preferred side first', () => {
    const main = { x: 100, y: 300, width: 275, height: 116 }
    const room = { x: 0, y: 0, width: 1000, height: 1000 }
    expect(freeSpot({ width: 400, height: 200 }, [main], room, ['above', 'right'])).toEqual({ x: 100, y: 100 })
    expect(freeSpot({ width: 400, height: 200 }, [main], room)).toEqual({ x: 375, y: 300 })
  })
})

describe('titleLetters', () => {
  it('draws letters and spaces from the skin font and skips the rest', () => {
    const html = titleLetters('P2P Peers!')
    expect(html.match(/gen-text-letter/g)).toHaveLength(8)
    expect(html).toContain('gen-text-space')
    expect(html).not.toContain('gen-text-2')
  })
})

/** A stand-in for the layer Webamp renders its windows into. */
function fakeWebamp() {
  document.body.innerHTML = `
    <div id="webamp"><div class="layer">
      <div style="position:absolute;transform:translate(300px, 100px)"><div id="main-window" class="window"></div></div>
    </div></div>`
}

describe('retroPanel inside Webamp', () => {
  beforeEach(() => {
    localStorage.clear()
    fakeWebamp()
  })

  it('is drawn by the skin in the layer Webamp uses', () => {
    const closed: string[] = []
    const { panel, body } = retroPanel({
      id: 'demo-panel',
      title: 'Demo',
      width: 300,
      onClose: () => closed.push('x'),
      closeId: 'demo-close',
    })
    expect(isSkinWindow(panel)).toBe(true)
    expect(panel.parentElement!.parentElement).toBe(webampLayer())
    expect(panel.querySelector('.gen-top-title')).not.toBeNull()
    expect(body.classList.contains('gr-body')).toBe(true)
    expect(panel.style.display).toBe('none')

    mountPanel(panel)
    expect(panel.parentElement!.parentElement).toBe(webampLayer())

    document.getElementById('demo-close')!.click()
    expect(closed).toEqual(['x'])
  })

  it('brings its wrapper to the front', () => {
    const { panel } = retroPanel({ id: 'demo-panel', title: 'Demo', width: 300, onClose: () => {} })
    const before = Number(panel.parentElement!.style.zIndex)
    bringToFront(panel)
    expect(Number(panel.parentElement!.style.zIndex)).toBeGreaterThan(before)
  })

  it('falls back to a retro window before Webamp renders', () => {
    document.body.innerHTML = ''
    const { panel } = retroPanel({ id: 'demo-panel', title: 'Demo', width: 300, onClose: () => {} })
    expect(isSkinWindow(panel)).toBe(false)
    mountPanel(panel)
    expect(panel.parentElement).toBe(document.body)
  })
})

describe('growInPlace', () => {
  const room = { x: 0, y: 0, width: 1000, height: 800 }
  const player = { x: 300, y: 300, width: 275, height: 300 }

  it('keeps the top edge while there is space below', () => {
    expect(growInPlace({ x: 575, y: 300, width: 300, height: 100 }, 400, [player], room)).toEqual({ y: 300, maxHeight: 800 })
  })
  it('grows upwards when it sits on the player', () => {
    expect(growInPlace({ x: 300, y: 200, width: 275, height: 100 }, 250, [player], room)).toEqual({ y: 50, maxHeight: 300 })
  })
  it('stops at the player and scrolls', () => {
    expect(growInPlace({ x: 300, y: 200, width: 275, height: 100 }, 900, [player], room)).toEqual({ y: 0, maxHeight: 300 })
  })
  it('gives up when squeezed or already covering a window', () => {
    const above = { x: 300, y: 0, width: 275, height: 200 }
    expect(growInPlace({ x: 300, y: 200, width: 275, height: 100 }, 400, [player, above], room)).toBeNull()
    expect(growInPlace({ x: 300, y: 350, width: 275, height: 100 }, 400, [player], room)).toBeNull()
  })
})
