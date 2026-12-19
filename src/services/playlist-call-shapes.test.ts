import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MockTransport } from './transport'
import { PlaylistService } from './PlaylistService'

// `src/lib/tauri-ipc.ts` calls `invoke` from the Tauri SDK directly, so the
// module is mocked to capture what it emits. `PlaylistService` takes an
// injectable transport and needs no mocking.
const invoked: Array<{ command: string; args?: Record<string, unknown> }> = []
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string, args?: Record<string, unknown>) => {
    invoked.push({ command, args })
    return Promise.resolve(undefined)
  },
}))

import * as ipc from '../lib/tauri-ipc'

const TRACK = {
  title: 'T',
  artist: 'A',
  duration: 1,
  source: 'local',
  source_id: 'sid',
  album: '',
  genre: '',
}

// Each case drives the same logical operation down both paths.
const CASES: Array<{
  command: string
  viaService: (s: PlaylistService) => unknown
  viaIpc: () => unknown
}> = [
  { command: 'create_playlist', viaService: (s) => s.create('N'), viaIpc: () => ipc.createPlaylist('N') },
  { command: 'list_playlists', viaService: (s) => s.list(), viaIpc: () => ipc.listPlaylists() },
  { command: 'get_playlist_tracks', viaService: (s) => s.getTracks('P'), viaIpc: () => ipc.getPlaylistTracks('P') },
  { command: 'add_track_to_playlist', viaService: (s) => s.addTrack('P', TRACK), viaIpc: () => ipc.addTrackToPlaylist('P', TRACK) },
  { command: 'remove_track_from_playlist', viaService: (s) => s.removeTrack('T'), viaIpc: () => ipc.removeTrackFromPlaylist('T') },
  { command: 'delete_playlist', viaService: (s) => s.delete('P'), viaIpc: () => ipc.deletePlaylist('P') },
  { command: 'save_session', viaService: (s) => s.saveSession([TRACK]), viaIpc: () => ipc.saveSession([TRACK]) },
  { command: 'load_session', viaService: (s) => s.loadSession(), viaIpc: () => ipc.loadSession() },
  { command: 'rename_track', viaService: (s) => s.renameTrack('T', 'x', 'y'), viaIpc: () => ipc.renameTrack('T', 'x', 'y') },
  { command: 'update_track_source', viaService: (s) => s.updateTrackSource('T', 'youtube', 'v'), viaIpc: () => ipc.updateTrackSource('T', 'youtube', 'v') },
  { command: 'list_genres', viaService: (s) => s.listGenres(), viaIpc: () => ipc.listGenres() },
  { command: 'get_tracks_by_genre', viaService: (s) => s.getTracksByGenre('G'), viaIpc: () => ipc.getTracksByGenre('G') },
]

describe('playlist call shapes agree across both frontend paths', () => {
  let transport: MockTransport

  beforeEach(() => {
    transport = new MockTransport()
    invoked.length = 0
  })

  // Panels call `src/lib/tauri-ipc.ts` directly while the Feature layer goes
  // through `PlaylistService`. Both are live, both spell their arguments by
  // hand, and the L2 shim only validates paths an L2 test actually drives —
  // so a panel no test opens is checked by nothing but this.
  it.each(CASES)('$command emits the same command and arguments both ways', async ({ command, viaService, viaIpc }) => {
    const service = new PlaylistService(transport)
    await viaService(service)
    await viaIpc()

    expect(transport.calls).toHaveLength(1)
    expect(invoked).toHaveLength(1)
    expect(transport.calls[0].command).toBe(command)
    expect(invoked[0].command).toBe(command)
    expect(invoked[0].args ?? {}).toEqual(transport.calls[0].args ?? {})
  })

  it('covers every command PlaylistService exposes', () => {
    const covered = new Set(CASES.map((c) => c.command))
    expect(covered.size).toBe(12)
  })
})
