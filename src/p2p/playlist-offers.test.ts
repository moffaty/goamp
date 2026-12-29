import { describe, it, expect, vi } from 'vitest'
import { takeOffers, type PlaylistOffer } from './playlist-offers'

const item = (n: number): PlaylistOffer => ({
  trackId: `t${n}`,
  want: { artist: 'A', title: `S${n}`, duration: 200 },
  offer: { file: `f${n}`, artist: 'A', title: `S${n}`, duration: 200, format: 'mp3', size: 5 * 1024 * 1024, peers: 1 },
})
const others = { found: 3, missing: 1 }

describe('tracks only the network has', () => {
  it('downloads nothing without a yes', async () => {
    const deps = { ask: vi.fn(async () => false), download: vi.fn(), update: vi.fn() }
    expect(await takeOffers([item(1), item(2)], others, () => {}, deps as any)).toBe(0)
    expect(String(deps.ask.mock.calls[0])).toContain('10 MB')
    expect(deps.download).not.toHaveBeenCalled()
  })

  it('does not ask about nothing', async () => {
    const ask = vi.fn()
    expect(await takeOffers([], others, () => {}, { ask } as any)).toBe(0)
    expect(ask).not.toHaveBeenCalled()
  })

  it('goes on after a file that did not come', async () => {
    const update = vi.fn(async () => {})
    const download = vi.fn(async (o: { file: string }) => {
      if (o.file === 'f1') throw 'nobody in the network gives this track now'
      return `/d/${o.file}.mp3`
    })
    expect(await takeOffers([item(1), item(2)], others, () => {}, { ask: async () => true, download, update } as any)).toBe(1)
    expect(update.mock.calls).toEqual([['t2', 'network', '/d/f2.mp3']])
  })
})
