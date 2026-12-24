import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => '/music') }))
vi.mock('../services/index', () => ({ settings: { scanDirectory: vi.fn() } }))

import { settings } from '../services/index'
import { openFolder } from './file-actions'

const status = () => document.querySelector('#goamp-autoplay-status')?.textContent
const webamp = { setTracksToPlay: vi.fn() } as any

describe('openFolder', () => {
  beforeEach(() => webamp.setTracksToPlay.mockClear())

  it('says why a folder did not open', async () => {
    vi.mocked(settings.scanDirectory).mockRejectedValue('Permission denied (os error 13)')
    await openFolder(webamp)
    expect(status()).toBe('Could not open the folder. No access to this file or folder')
  })

  it('says when there is no music in it', async () => {
    vi.mocked(settings.scanDirectory).mockResolvedValue([])
    await openFolder(webamp)
    expect(status()).toBe('No music in this folder')
    expect(webamp.setTracksToPlay).not.toHaveBeenCalled()
  })
})
