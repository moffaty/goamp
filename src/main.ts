import { invoke } from '@tauri-apps/api/core'
import { getVersion } from '@tauri-apps/api/app'
import { initEventLog, setAppInfo } from './lib/event-log'
import Webamp from 'webamp'
import { initAnalytics, track } from './lib/analytics'
import { getButterchurnOptions } from './webamp/butterchurn'
import { GoampCore } from './core/GoampCore'
import { TauriTransport } from './services/transport'
import { WebampRenderer } from './renderers/webamp/WebampRenderer'
import { WebampUIFeature } from './renderers/webamp/WebampUIFeature'
import { LocalSource } from './sources/local/LocalSource'
import { YouTubeSource } from './sources/youtube/YouTubeSource'
import { PlaylistFeature } from './features/playlists/PlaylistFeature'
import { HistoryFeature } from './features/history/HistoryFeature'
import { ScrobbleFeature } from './features/scrobble/ScrobbleFeature'
import { RadioFeature } from './features/radio/RadioFeature'
import { RecommendationsFeature } from './features/recommendations/RecommendationsFeature'
import { P2PFeature } from './features/p2p/P2PFeature'
import { ChartsFeature } from './features/charts/ChartsFeature'
import { AutoplayFeature, ratePlaying } from './features/autoplay/AutoplayFeature'
import { appStarted, showErrorOverlay, installGlobalErrorHandlers } from './lib/error-overlay'
import { applyEqLayout, eqStartsOpen, initialWindowLayout } from './webamp/eq-layout'
import { applyPixelSnap } from './webamp/pixel-snap'
import { applyMobileLayout } from './webamp/mobile-layout'
import { installTouchShim } from './webamp/touch-shim'
import { isMobile } from './lib/platform'
import { initPhoneShell } from './phone/shell'
import { initRemoteHost } from './remote/host'
import { initWelcome } from './onboarding/welcome'
import { initHints } from './onboarding/hints'
import { initLyrics } from './lyrics/LyricsPanel'
import { initSponsorBlock } from './sponsorblock/skip'
import { initPlaybackErrors } from './player/playback-errors'
import { initChapters } from './youtube/chapters'
import { initSkins } from './skins/SkinsPanel'
import { keptSkinUrl } from './skins/skin-file'
import { phoneReady, startPhone } from './phone/start'
import { initEmptyQueue } from './player/empty-queue'
import { initPlayerPosition } from './webamp/player-position'

// Install error handlers FIRST so any failure below is visible (no devtools in prod).
initEventLog(invoke)
getVersion().then((version) => setAppInfo({ version })).catch(() => {})
installGlobalErrorHandlers()

try {
  initAnalytics()

  if (isMobile()) startPhone()
  const eqOpen = eqStartsOpen()
  const skin = await keptSkinUrl()
  const webamp = new Webamp({
    __initialWindowLayout: initialWindowLayout(eqOpen),
    __butterchurnOptions: getButterchurnOptions(),
    // From the first frame on, not after a moment of the default skin.
    ...(skin ? { initialSkin: { url: skin } } : {}),
    // Winamp's own keys: Z X C V B, S, R and the arrows.
    enableHotkeys: true,
  } as any)
  if (!isMobile()) applyEqLayout(webamp, eqOpen)

  const transport = new TauriTransport()
  const renderer = new WebampRenderer(webamp)

  await new GoampCore()
    .renderer(renderer)
    .transport(transport)
    .source(new LocalSource(transport))
    .source(new YouTubeSource(transport))
    .feature(new WebampUIFeature(renderer, webamp))
    .feature(new PlaylistFeature(transport, webamp))
    .feature(new HistoryFeature(transport))
    .feature(new ScrobbleFeature(transport))
    .feature(new RadioFeature(transport))
    .feature(new RecommendationsFeature(transport))
    .feature(new P2PFeature(transport))
    .feature(new ChartsFeature(transport))
    .feature(new AutoplayFeature(webamp, transport))
    .start(document.getElementById('app')!)

  // Webamp creates #webamp while rendering, so the zoom goes on after start.
  const webampEl = document.getElementById('webamp')
  if (webampEl && isMobile()) {
    applyMobileLayout(webampEl, webamp)
    installTouchShim()
    initPhoneShell(webamp)
    phoneReady()
  } else if (webampEl) {
    applyPixelSnap(webampEl)
    initPlayerPosition(webamp)
  }

  initEmptyQueue(webamp)

  // First run: after the session restore, so a restored playlist skips it.
  initWelcome(webamp, transport)
  initHints(webamp, () => void ratePlaying('l'))
  initLyrics(webamp)
  initPlaybackErrors(webamp)
  initSponsorBlock(webamp)
  initChapters(webamp)
  initSkins(webamp, !!skin)
  initRemoteHost(webamp)

  appStarted()
  track('app_launched')
} catch (e) {
  // No devtools in prod — make failures visible.
  showErrorOverlay('GOAMP startup failed', e)
}
