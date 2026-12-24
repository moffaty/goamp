import { describe, it, expect, vi } from 'vitest'
import { PlaylistFeature } from './PlaylistFeature'
import { MockTransport } from '../../services/transport'

describe('PlaylistFeature', () => {
  it('has an id and a service', () => {
    const feature = new PlaylistFeature(new MockTransport(), {} as any)
    expect(feature.id).toBe('playlists')
    expect(feature.service).toBeDefined()
  })

  it('watches the queue from init to destroy', async () => {
    const transport = new MockTransport()
    transport.setResponse('load_session', [])
    const stop = vi.fn()
    const store = { getState: () => ({}), dispatch: vi.fn(), subscribe: vi.fn(() => stop) }
    const feature = new PlaylistFeature(transport, { store } as any)
    await feature.init()
    expect(store.subscribe).toHaveBeenCalled()
    feature.destroy()
    expect(stop).toHaveBeenCalled()
  })
})
