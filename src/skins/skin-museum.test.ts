import { describe, it, expect, vi, beforeEach } from 'vitest'
import { randomMuseumSkin, skinName, skinUrl, savedSkin, rememberSkin, RANDOM_POOL } from './skin-museum'

describe('skin museum', () => {
  beforeEach(() => localStorage.clear())

  it('names a skin from its file name', () => {
    expect(skinName('Fallout - Pip_Boy_2000_1.2.wsz')).toBe('Fallout - Pip Boy 2000 1.2')
    expect(skinName('ascii.zip')).toBe('ascii')
  })

  it('asks the museum for one skin at a random place among the best ones', async () => {
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(String(init?.body)).toContain(`offset: ${Math.floor(0.5 * RANDOM_POOL)}`)
      return new Response(JSON.stringify({ data: { skins: { nodes: [{ md5: 'abc', filename: 'Cool_Amp.wsz' }] } } }))
    })
    const skin = await randomMuseumSkin(fetchFn as unknown as typeof fetch, () => 0.5)
    expect(skin).toEqual({ md5: 'abc', name: 'Cool Amp' })
    expect(skinUrl(skin.md5)).toBe('https://r2.webampskins.org/skins/abc.wsz')
  })

  it('fails clearly when the museum sends nothing', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ data: { skins: { nodes: [] } } })))
    await expect(randomMuseumSkin(fetchFn as unknown as typeof fetch)).rejects.toThrow('no skin')
  })

  it('remembers the chosen skin for the next start', () => {
    expect(savedSkin()).toBeNull()
    rememberSkin({ url: 'https://x/a.wsz', name: 'A' })
    expect(savedSkin()).toEqual({ url: 'https://x/a.wsz', name: 'A' })
    rememberSkin(null)
    expect(savedSkin()).toBeNull()
  })
})
