import type Webamp from 'webamp'

export type PlayerStatus = 'PLAYING' | 'PAUSED' | 'STOPPED'

export interface TrackInfo {
  url: string
  duration?: number
  metaData?: { artist?: string; title?: string }
}

export interface RawTrack {
  id: string
  url: string
  title?: string
  artist?: string
  duration?: number
  defaultName?: string
}

export interface PlayerAction {
  type: string
  [key: string]: unknown
}

export class PlayerStore {
  constructor(private webamp: Webamp) {}

  private get store(): any {
    return (this.webamp as any).store
  }

  private get state(): any {
    return this.store?.getState() ?? {}
  }

  getStatus(): PlayerStatus {
    return this.state?.media?.status ?? 'STOPPED'
  }

  getTimeElapsed(): number {
    return this.state?.media?.timeElapsed ?? 0
  }

  getTracks(): RawTrack[] {
    const tracks = this.state?.playlist?.tracks ?? {}
    const order: string[] = this.state?.playlist?.trackOrder ?? []
    return order
      .filter((id) => tracks[id] != null)
      .map((id: string) => ({ id, ...tracks[id] }))
  }

  /** Id of the currently selected/playing track, or null. */
  getCurrentTrackId(): string | null {
    return this.state?.playlist?.currentTrack ?? null
  }

  /** Next track in the playlist, through Webamp's own API. */
  next(): void {
    this.webamp.nextTrack()
  }

  /** Previous track in the playlist, through Webamp's own API. */
  previous(): void {
    this.webamp.previousTrack()
  }

  dispatch(action: PlayerAction): void {
    this.store?.dispatch(action)
  }

  /** Where every window of the player is. */
  windowPositions(): Record<string, { x: number; y: number }> {
    const windows: Record<string, any> = this.state?.windows?.genWindows ?? {}
    return Object.fromEntries(Object.entries(windows).map(([id, w]) => [id, { ...w.position }]))
  }

  isMilkdropOpen(): boolean {
    return this.state?.windows?.genWindows?.milkdrop?.open ?? false
  }

  toggleMilkdrop(): void {
    if (this.state?.windows?.genWindows?.milkdrop) {
      // Already initialized — just flip open flag without reinitializing butterchurn
      this.dispatch({ type: 'TOGGLE_WINDOW', windowId: 'milkdrop' })
    } else {
      // First open — must initialize
      this.dispatch({ type: 'ENABLE_MILKDROP', open: true })
    }
  }

  getMilkdropPresets(): string[] {
    return (this.state?.milkdrop?.presets as Array<{ name: string }> | undefined)
      ?.map((p) => p.name) ?? []
  }

  getMilkdropPresetIndex(): number | null {
    return this.state?.milkdrop?.currentPresetIndex ?? null
  }

  /** `blend` melts one preset into the other; without it the change is instant. */
  selectMilkdropPreset(index: number, blend = false): void {
    // Webamp's TransitionType: 0 is immediate, 1 the 2.7 s blend.
    this.dispatch({ type: 'SELECT_PRESET_AT_INDEX', index, transitionType: blend ? 1 : 0 })
  }

  /** Webamp's own 15 s timer, replaced by preset-switch.ts. */
  isWebampCycling(): boolean {
    return this.state?.milkdrop?.cycling ?? false
  }

  stopWebampCycling(): void {
    if (this.isWebampCycling()) this.dispatch({ type: 'TOGGLE_PRESET_CYCLING' })
  }

  isMilkdropFullscreen(): boolean {
    return this.state?.milkdrop?.display === 'FULLSCREEN'
  }

  setMilkdropFullscreen(enabled: boolean): void {
    this.dispatch({ type: 'SET_MILKDROP_FULLSCREEN', enabled })
  }

  subscribe(cb: () => void): () => void {
    return this.store?.subscribe(cb) ?? (() => {})
  }

  onMilkdropChange(cb: (open: boolean) => void): () => void {
    let lastOpen = this.isMilkdropOpen()
    return this.store?.subscribe(() => {
      const open = this.isMilkdropOpen()
      if (open !== lastOpen) {
        lastOpen = open
        cb(open)
      }
    }) ?? (() => {})
  }

  onStatusChange(cb: (status: PlayerStatus) => void): () => void {
    let last = this.getStatus()
    return this.store?.subscribe(() => {
      const current = this.getStatus()
      if (current !== last) { last = current; cb(current) }
    }) ?? (() => {})
  }

  onTrackChange(cb: (track: TrackInfo | null) => void): () => void {
    return this.webamp.onTrackDidChange(cb)
  }
}
