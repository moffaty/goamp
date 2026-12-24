import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.unmock('./analytics')
vi.mock('@aptabase/web', () => ({ init: vi.fn(), trackEvent: vi.fn() }))

import { trackEvent } from '@aptabase/web'
import { anonymize, setAnalyticsEnabled, track, trackError } from './analytics'

describe('analytics', () => {
  beforeEach(() => { localStorage.clear(); vi.mocked(trackEvent).mockClear() })

  it('sends counts and kinds, never names or searches', () => {
    track('x', { source: 'youtube', count: 3, title: 'Song', artist: 'A', query: 'q', name: 'My list', video_id: 'v' })
    expect(trackEvent).toHaveBeenCalledWith('x', { source: 'youtube', count: 3 })
  })

  it('sends nothing once turned off', () => {
    setAnalyticsEnabled(false)
    track('x')
    trackError(new Error('boom'))
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('cleans error texts and drops the rest of the context', () => {
    trackError(new Error('Cannot open C:\\Music\\My Song.mp3'), { action: 'open_files', video_id: 'v' })
    expect(trackEvent).toHaveBeenCalledWith('error', { message: 'Cannot open <path>', action: 'open_files' })
    expect(anonymize('GET https://youtube.com/watch?v=1 failed')).toBe('GET <url> failed')
    expect(anonymize('No file /home/me/Music/a b.mp3')).toBe('No file <path>')
    expect(anonymize('Playlist "Secret" is empty')).toBe('Playlist <name> is empty')
  })
})
