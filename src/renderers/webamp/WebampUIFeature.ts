import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { IFeature } from '../../core/IFeature'
import type { ModuleContext } from '../../core/ModuleContext'
import type { Track } from '../../core/types'
import { EVENTS } from '../../core/events'
import type { UIRegistry } from '../../core/UIRegistry'
import { PanelHost } from '../../webamp/PanelHost'
import { track as analyticsTrack } from '../../lib/analytics'
import { setupWindowDrag, setupClickThrough } from '../../webamp/window-drag'
import { registerSkinSource } from '../../webamp/skin-window'
import { applyOnTop, isOnTop, setOnTop, sendToBack } from '../../webamp/window-layer'
import { initSearchOverlay } from '../../youtube/SearchOverlay'
import { initPlaylistPanel } from '../../playlists/PlaylistPanel'
import { initAudioDevicePanel, restoreAudioDevice } from '../../settings/AudioDevicePanel'
import { initGoampMenu } from '../../webamp/goamp-menu'
import { initVisualizerPanel } from '../../webamp/VisualizerPanel'
import { initMilkdropController } from '../../webamp/milkdrop-controller'
import { initGenrePanel } from '../../settings/GenrePanel'
import { initRadioPanel } from '../../radio/RadioPanel'
import { initRecommendationPanel } from '../../recommendations/RecommendationPanel'
import { checkForUpdates } from '../../updater/UpdateNotification'
import { renderMoodTabs } from '../../webamp/bridge'
import { isMobile } from '../../lib/platform'
import { syncExternalPauses } from '../../webamp/media-element-sync'
import type { WebampRenderer } from './WebampRenderer'
import type Webamp from 'webamp'

export class WebampUIFeature implements IFeature {
  readonly id = 'webamp-ui'

  private cleanups: Array<() => void> = []

  constructor(
    private readonly renderer: WebampRenderer,
    private readonly webamp: Webamp,
  ) {}

  async init(ctx: ModuleContext): Promise<void> {
    const store = this.renderer.playerStore

    // ctx.ui IS the UIRegistry instance GoampCore built (same ctx for every
    // module), so this cast is safe. Wire the panel host + dynamic menu items —
    // read live at right-click / panel-open time so module init order is irrelevant.
    const registry = ctx.ui as UIRegistry
    const panelHost = new PanelHost(registry, ctx.storage)
    registry.setPanelHost(panelHost)
    this.cleanups.push(() => panelHost.destroy())
    // TODO: bind a keydown listener over registry.shortcuts when a module first
    // registers one (deferred — no module registers shortcuts yet, YAGNI).

    // Desktop window behaviour: none of it exists on a phone.
    const mobile = isMobile()

    // Restore the persistent On-Top toggle.
    if (!mobile) applyOnTop()

    // UI panels — all need the Webamp instance
    initSearchOverlay(this.webamp)
    initPlaylistPanel(this.webamp)
    initAudioDevicePanel(this.webamp)
    initVisualizerPanel(this.webamp, store)
    initGenrePanel(this.webamp)
    initRadioPanel(this.webamp)
    initRecommendationPanel(this.webamp)
    registerSkinSource(this.webamp)
    initGoampMenu(this.webamp, registry)
    initMilkdropController(store)
    renderMoodTabs().catch(() => {})
    restoreAudioDevice()

    if (!mobile) {
      setupWindowDrag()
      this.cleanups.push(setupClickThrough())
    } else {
      // The WebView pauses and resumes the audio itself on audio-focus
      // changes (calls, other players); keep Webamp's state in step.
      this.cleanups.push(
        syncExternalPauses({
          getStatus: () => store.getStatus(),
          dispatch: (a) => store.dispatch(a),
        }),
      )
    }

    // Track analytics on track start
    this.cleanups.push(
      ctx.events.on<Track>(EVENTS.TRACK_START, (t) => {
        const url = t.streamUrl ?? t.sourceId
        const ext = url.split('.').pop()?.toLowerCase() || 'unknown'
        analyticsTrack('track_played', { source: t.source, format: t.source === 'local' ? ext : 'stream' })
        const artist = t.artist.slice(0, 100)
        const title = t.title.slice(0, 100)
        analyticsTrack('track_info', { artist, title, source: t.source })
        invoke('update_tray_tooltip', { text: `${artist} — ${title}` }).catch(() => {})
        // artwork and durationMs feed the Android notification; desktop ignores them.
        invoke('update_media_metadata', {
          title,
          artist,
          artwork: t.cover?.startsWith('http') ? t.cover : null,
          durationMs: (t.duration || store.getCurrentDuration()) * 1000 || null,
        }).catch(() => {})
        invoke('update_media_playback', { playing: true }).catch(() => {})
      }),
    )

    // Pause and play from the player itself: the Android notification follows
    // them (and its service stops being foreground while paused).
    this.cleanups.push(
      store.onStatusChange((status) => {
        invoke('update_media_playback', {
          playing: status === 'PLAYING',
          positionMs: Math.round(store.getTimeElapsed() * 1000),
        }).catch(() => {})
      }),
    )
    // The notification's progress bar needs the length, which Webamp learns
    // only once the audio has loaded.
    this.cleanups.push(
      store.onDurationChange((seconds) => {
        invoke('update_media_playback', {
          playing: store.getStatus() === 'PLAYING',
          positionMs: Math.round(store.getTimeElapsed() * 1000),
          durationMs: Math.round(seconds * 1000),
        }).catch(() => {})
      }),
    )

    // Media keys
    const webview = getCurrentWebviewWindow()
    webview.listen<string>('media-action', ({ payload }) => {
      switch (payload) {
        case 'play':
          // An explicit play (notification, headset, end of a call) never pauses.
          store.dispatch({ type: 'PLAY' })
          invoke('update_media_playback', { playing: true }).catch(() => {})
          break
        case 'play_pause': {
          const st = store.getStatus()
          store.dispatch({ type: st === 'PLAYING' ? 'PAUSE' : 'PLAY' })
          invoke('update_media_playback', { playing: st !== 'PLAYING' }).catch(() => {})
          break
        }
        case 'pause':
          store.dispatch({ type: 'PAUSE' })
          invoke('update_media_playback', { playing: false }).catch(() => {})
          break
        // Webamp has no PLAY_TRACK "NEXT": that set the current track to the
        // string "NEXT". Its own API moves through the playlist.
        case 'next': store.next(); break
        case 'prev': store.previous(); break
        case 'stop':
          store.dispatch({ type: 'STOP' })
          invoke('update_media_playback', { playing: false }).catch(() => {})
          break
        case 'toggle_aot':
          setOnTop(!isOnTop())
          break
        case 'toggle_bottom':
          void sendToBack()
          break
      }
    })

    webview.listen<number>('goamp-node:profile-synced', ({ payload: peerCount }) => {
      const text = `${peerCount} peer${peerCount !== 1 ? 's' : ''} · synced just now`
      invoke('update_tray_tooltip', { text }).catch(() => {})
      // Relay onto the module bus so P2PFeature (single source of truth) picks it up.
      ctx.events.emit(EVENTS.PEERS_UPDATED, peerCount)
    })

    // The desktop updater; Android gets its own update notice (stage 3).
    if (!mobile) setTimeout(() => checkForUpdates(), 5_000)
  }

  destroy(): void {
    this.cleanups.forEach((fn) => fn())
    this.cleanups = []
  }
}
