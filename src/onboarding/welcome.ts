/**
 * Wires the first-run card to the real app: YouTube search, autoplay radio
 * and the folder picker. Called once from main.ts after the session restore,
 * so a returning user with a restored playlist never sees the card.
 */
import { convertFileSrc } from '@tauri-apps/api/core'
import type Webamp from 'webamp'
import type { ITransport } from '../services/transport'
import type { Track } from '../core/types'
import { YouTubeSource } from '../sources/youtube/YouTubeSource'
import { openSearch } from '../youtube/SearchOverlay'
import { openFiles, openFolder } from '../webamp/file-actions'
import { isMobile } from '../lib/platform'
import { isAutoplayEnabled, toggleAutoplay } from '../features/autoplay/AutoplayFeature'
import { dismissOnboarding } from '../features/autoplay/autoplay-onboarding'
import { dismissWelcome, shouldShowWelcome, showWelcomeCard, type WelcomeActions } from './welcome-card'

/** Longest seed we take: hour-long mixes make a poor radio seed. */
const MAX_SEED_SECONDS = 15 * 60

interface WebampLike {
  store?: { getState(): any }
  setTracksToPlay(tracks: unknown[]): void
  onTrackDidChange(cb: (t: { url?: string } | null) => void): () => void
}

/** URLs of everything in the Webamp playlist. */
export function playlistUrls(webamp: WebampLike): string[] {
  const tracks = webamp.store?.getState()?.playlist?.tracks ?? {}
  return Object.values(tracks).map((t: any) => String(t?.url ?? ''))
}

/** First result that looks like a song rather than a long mix. */
export function pickSeed(results: Track[]): Track | undefined {
  return results.find((t) => (t.duration ?? 0) > 0 && (t.duration ?? 0) <= MAX_SEED_SECONDS) ?? results[0]
}

/**
 * One YouTube search per seed term, best hit of each queued and played, then
 * autoplay on: it keeps the queue full with tracks like the one playing.
 */
export async function startRadio(webamp: WebampLike, youtube: YouTubeSource, seeds: string[]): Promise<void> {
  const hits = await Promise.all(
    seeds.map((s) =>
      youtube
        .search(`${s} music`)
        .then((r) => pickSeed(r.map((x) => x.track)))
        .catch(() => undefined),
    ),
  )
  const tracks = hits.filter((t): t is Track => Boolean(t?.sourceId))
  if (tracks.length === 0) throw new Error('Search is not reachable right now. Try again in a moment')

  webamp.setTracksToPlay(
    tracks.map((t) => ({
      url: convertFileSrc(t.sourceId, 'goampaudio'),
      duration: t.duration,
      metaData: { artist: t.artist, title: t.title },
    })),
  )
  // The welcome card already explained the rating keys.
  dismissOnboarding()
  if (!isAutoplayEnabled()) toggleAutoplay()
}

export function initWelcome(webamp: Webamp, transport: ITransport): void {
  const w = webamp as unknown as WebampLike
  if (!shouldShowWelcome(playlistUrls(w))) return

  const youtube = new YouTubeSource(transport)
  const actions: WelcomeActions = {
    search: (q) => openSearch(q),
    startRadio: (seeds) => startRadio(w, youtube, seeds),
    // A phone's picker gives files, not a folder to scan.
    openFolder: () => void (isMobile() ? openFiles(webamp) : openFolder(webamp)),
  }
  const anchors = ['main-window', 'equalizer-window', 'playlist-window']
    .map((id) => document.getElementById(id))
    .filter((el): el is HTMLElement => el !== null)
  if (!showWelcomeCard(actions, anchors)) return

  // Music started some other way (hotkey search, drag and drop): the card
  // has done its job.
  const off = w.onTrackDidChange((t) => {
    if (t?.url && !t.url.startsWith('data:')) {
      dismissWelcome()
      off()
    }
  })
}
