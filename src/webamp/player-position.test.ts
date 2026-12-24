import { describe, it, expect } from 'vitest'
import { usable } from './player-position'

const screen = { width: 1920, height: 1080 }

describe('usable', () => {
  it('brings the player back where it was', () => {
    const saved = { main: { x: 1500, y: 20 }, playlist: { x: 1500, y: 150 } }
    expect(usable(saved, screen)).toEqual(saved)
  })

  it('does not open the player where nobody can reach it', () => {
    expect(usable({ main: { x: 2500, y: 20 } }, screen)).toBeNull()
    expect(usable({ main: { x: 20, y: 1070 } }, screen)).toBeNull()
    expect(usable({ main: { x: -5, y: 20 } }, screen)).toBeNull()
  })

  it('ignores anything unreadable', () => {
    expect(usable(null, screen)).toBeNull()
    expect(usable({}, screen)).toBeNull()
    expect(usable({ main: { x: 'a', y: 1 } }, screen)).toBeNull()
  })
})
