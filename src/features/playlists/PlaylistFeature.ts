import type Webamp from 'webamp'
import type { IFeature } from '../../core/IFeature'
import type { ITransport } from '../../services/transport'
import { PlaylistService } from '../../services/PlaylistService'
import { initSession } from '../../playlists/session'

export class PlaylistFeature implements IFeature {
  readonly id = 'playlists'

  private svc: PlaylistService
  private stop: () => void = () => {}

  constructor(transport: ITransport, private readonly webamp: Webamp) {
    this.svc = new PlaylistService(transport)
  }

  async init(): Promise<void> {
    this.stop = await initSession(this.webamp, this.svc)
  }

  destroy(): void {
    this.stop()
  }

  get service(): PlaylistService {
    return this.svc
  }
}
