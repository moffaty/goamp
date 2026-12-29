import { invoke } from '@tauri-apps/api/core'
import { initDiscordPresence } from '../../media/discord-presence'
import { initSystemMedia, seekTo } from '../../media/system-media'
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
import { initNetworkPanel } from '../../p2p/NetworkPanel'
import { initAudioDevicePanel, restoreAudioDevice } from '../../settings/AudioDevicePanel'
import { initLeveler } from '../../audio/leveler'
import { initCrossfade } from '../../audio/crossfade'
import { initSleepTimer } from '../../audio/sleep-timer'
import { initMarqueeText } from '../../webamp/marquee-text'
import { initGoampMenu } from '../../webamp/goamp-menu'
import { initVisualizerPanel } from '../../webamp/VisualizerPanel'
import { initMilkdropController } from '../../webamp/milkdrop-controller'
import { initGenrePanel } from '../../settings/GenrePanel'
import { initRadioPanel } from '../../radio/RadioPanel'
import { initRecommendationPanel } from '../../recommendations/RecommendationPanel'
import { checkForUpdates } from '../../updater/UpdateNotification'
import { renderMoodTabs } from '../../webamp/bridge'
import { isMobile } from '../../lib/platform'
import { hideToTray, initWindowButtons, labelTray } from '../../webamp/app-window'
import { saveSessionNow } from '../../playlists/session'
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
    initNetworkPanel(this.webamp)
    initAudioDevicePanel(this.webamp)
    initLeveler(this.webamp)
    initCrossfade(this.webamp)
    initSleepTimer(this.webamp, 250)
    const webampRoot = document.getElementById("webamp")
    if (webampRoot) initMarqueeText(webampRoot)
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
      this.cleanups.push(ctx.events.on(EVENTS.APP_HIDE, hideToTray))
      initWindowButtons(this.webamp)
      labelTray()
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
        // Windows cuts a tray tooltip at 127 characters.
        invoke('update_tray_tooltip', { text: `${t.artist} — ${t.title}`.slice(0, 120) }).catch(() => {})
      }),
    )

    // Media keys
    const webview = getCurrentWebviewWindow()
    webview.listen<string>('media-action', ({ payload }) => {
      switch (payload) {
        case 'play':
          // An explicit play (notification, headset, end of a call) never pauses.
          store.dispatch({ type: 'PLAY' })
          break
        case 'play_pause': {
          const st = store.getStatus()
          store.dispatch({ type: st === 'PLAYING' ? 'PAUSE' : 'PLAY' })
          break
        }
        case 'pause':
          store.dispatch({ type: 'PAUSE' })
          break
        // Webamp has no PLAY_TRACK "NEXT": that set the current track to the
        // string "NEXT". Its own API moves through the playlist.
        case 'next': store.next(); break
        case 'prev': store.previous(); break
        case 'stop':
          store.dispatch({ type: 'STOP' })
          break
        case 'toggle_aot':
          setOnTop(!isOnTop())
          break
        case 'toggle_bottom':
          void sendToBack()
          break
        case 'quit':
          void saveSessionNow()
          break
      }
    })

    webview.listen<number>('media-seek', ({ payload }) => seekTo(this.webamp, payload))
    // The system media panel follows the player (title, cover, seek bar)
    this.cleanups.push(initSystemMedia(this.webamp))
    this.cleanups.push(initDiscordPresence(this.webamp))

    webview.listen<number>('goamp-node:profile-synced', ({ payload: peerCount }) => {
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
