import { beforeEach, describe, expect, it, vi } from 'vitest'

const values = new Map<string, unknown>()
vi.mock('../lib/big-storage', () => ({
  getStored: async (k: string) => values.get(k),
  putStored: async (k: string, v: unknown) => void values.set(k, v),
}))
import { isZip, keepSkinFile, keptSkinUrl } from './skin-file'
import { rememberSkin } from './skin-museum'

describe('the kept skin file', () => {
  const made: Blob[] = []
  beforeEach(() => {
    localStorage.clear()
    values.clear()
    made.length = 0
    URL.createObjectURL = (b) => { made.push(b as Blob); return `blob:${made.length}` }
  })

  it('is there at the next start', async () => {
    rememberSkin({ url: 'file:content://x/1', name: 'Mine' })
    await keepSkinFile('file:content://x/1', new Uint8Array([1, 2, 3]).buffer)
    expect(await keptSkinUrl()).toBe('blob:1')
    expect(made[0]!.size).toBe(3)
  })

  it('is a zip', () => {
    expect(isZip(new TextEncoder().encode('PK\x03\x04').buffer as ArrayBuffer)).toBe(true)
    expect(isZip(new TextEncoder().encode('ID3').buffer as ArrayBuffer)).toBe(false)
    expect(isZip(new ArrayBuffer(0))).toBe(false)
  })

  it('is not used for another skin, or after going back to the default', async () => {
    await keepSkinFile('https://x/a.wsz', new ArrayBuffer(1))
    expect(await keptSkinUrl()).toBeNull()
    rememberSkin({ url: 'https://x/b.wsz', name: 'B' })
    expect(await keptSkinUrl()).toBeNull()
  })
})
