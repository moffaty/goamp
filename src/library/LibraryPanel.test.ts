import { describe, it, expect, vi, beforeEach } from 'vitest'

const lib = vi.hoisted(() => ({
  folders: vi.fn(), search: vi.fn(), addFolder: vi.fn(), removeFolder: vi.fn(), rescan: vi.fn(),
}))
vi.mock('../services/index', () => ({ library: lib }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => '/new') }))
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => `asset:${p}`, invoke: vi.fn() }))

const song = (title: string) => ({ path: `/m/${title}.mp3`, title, artist: 'Air', album: null, genre: null, duration: 61 })
const none = { added: 0, updated: 0, removed: 0, unavailable: [] }
const flush = () => new Promise((r) => setTimeout(r, 0))
const $ = (id: string) => document.getElementById(id)!

describe('LibraryPanel', () => {
  let webamp: any
  beforeEach(async () => {
    vi.resetModules()
    document.body.innerHTML = '<div id="webamp"></div>'
    webamp = { setTracksToPlay: vi.fn(), appendTracks: vi.fn() }
    lib.folders.mockResolvedValue([{ path: '/m', tracks: 2 }])
    lib.search.mockResolvedValue({ total: 2, tracks: [song('One'), song('Two')] })
    lib.rescan.mockReset().mockResolvedValue(none)
    lib.addFolder.mockResolvedValue({ ...none, added: 3 })
    lib.removeFolder.mockResolvedValue(undefined)
    const { toggleLibraryPanel } = await import('./LibraryPanel')
    toggleLibraryPanel(webamp)
    await flush(); await flush()
  })

  it('lists tracks, looks for changes once, and plays or adds them', async () => {
    expect(lib.rescan).toHaveBeenCalledTimes(1)
    expect($('lib-tracks').textContent).toContain('OneAir1:01')
    $('lib-play').click()
    expect(webamp.setTracksToPlay.mock.calls[0][0].map((x: any) => x.url)).toEqual(['asset:/m/One.mp3', 'asset:/m/Two.mp3'])
    $('lib-tracks').querySelector<HTMLButtonElement>('button')!.click()
    expect(webamp.appendTracks).toHaveBeenCalledTimes(1)
  })

  it('says what adding a folder brought', async () => {
    $('lib-add').click()
    await flush(); await flush(); await flush()
    expect(lib.addFolder).toHaveBeenCalledWith('/new')
    expect($('lib-status').textContent).toBe('Added: 3, updated: 0, removed: 0')
  })

  it('names a folder that is not there', async () => {
    lib.rescan.mockResolvedValue({ ...none, unavailable: ['/m'] })
    $('lib-rescan').click()
    await flush(); await flush()
    expect($('lib-status').textContent).toBe('Folder not available: /m')
  })

  it('shows the answer to the last query, not the slowest', async () => {
    const input = $('lib-query') as HTMLInputElement
    let slow!: (v: unknown) => void
    lib.search.mockReturnValueOnce(new Promise((r) => { slow = r }))
      .mockResolvedValueOnce({ total: 0, tracks: [] })
    for (const q of ['a', 'ab']) {
      input.value = q
      input.dispatchEvent(new Event('input'))
      await new Promise((r) => setTimeout(r, 220))
    }
    slow({ total: 1, tracks: [song('Late')] })
    await flush()
    expect($('lib-tracks').textContent).toBe('Nothing found')
  })
})
