import { describe, it, expect, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (p: string, scheme = 'asset') => `${scheme}://localhost/${encodeURIComponent(p)}`,
}))
import { savedTrackUrl } from './track-url'

describe('savedTrackUrl', () => {
  it('streams a bare YouTube id instead of looking for a file with that name', () => {
    expect(savedTrackUrl('youtube', 'dQw4w9WgXcQ')).toBe('goampaudio://localhost/dQw4w9WgXcQ')
  })
  it('opens paths as files, also a downloaded YouTube track', () => {
    expect(savedTrackUrl('local', '/m/a.mp3')).toBe('asset://localhost/%2Fm%2Fa.mp3')
    expect(savedTrackUrl('youtube', '/c/audio_cache/dQw4w9WgXcQ.m4a')).toContain('asset://')
  })
  it('leaves an address as it is', () => {
    for (const url of ['https://radio.example/live', 'http://asset.localhost/x', 'asset://localhost/x', 'goampaudio://localhost/x', '']) {
      expect(savedTrackUrl('local', url)).toBe(url)
    }
  })
})
