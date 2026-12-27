/**
 * Wires the genre and artist screens to the real app: YouTube search, the
 * radio and the folder picker. The first start opens them by itself, once,
 * after the session restore, so a returning user with a restored playlist
 * does not see them; later they are opened from Settings and the menu.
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
import { t } from '../i18n'
import { logError } from '../lib/errors'
import { refreshCatalog } from './catalog'
import type { Store } from './make-room'
import { showFirstCard } from './hints'
import { loadTaste, tasteSeeds } from './taste'
import { closeTaste, isTasteOpen, openTaste, type TasteActions, type TasteOptions } from './TasteWindow'

export const WELCOME_KEY = 'goamp:welcomed'
/** Longest song we take: hour-long mixes make a poor radio seed. */
const MAX_SONG_SECONDS = 15 * 60
const ARTIST_SONGS = 10
/** The start has enough to do without a new catalogue. */
const CATALOG_DELAY = 60_000
const FIRST_CARD_DELAY = 700

interface WebampLike {
  store?: Store
  setTracksToPlay(tracks: unknown[]): void
  appendTracks?(tracks: unknown[]): void
  onTrackDidChange(cb: (t: { url?: string } | null) => void): () => void
}

/** URLs of everything in the Webamp playlist. */
export function playlistUrls(webamp: WebampLike): string[] {
  const tracks = webamp.store?.getState()?.tracks ?? {}
  return Object.values(tracks).map((t: any) => String(t?.url ?? ''))
}

const isSong = (t: Track) => (t.duration ?? 0) > 0 && (t.duration ?? 0) <= MAX_SONG_SECONDS

/** First result that looks like a song rather than a long mix. */
export function pickSeed(results: Track[]): Track | undefined {
  return results.find(isSong) ?? results[0]
}

/** Plays the tracks now. What the user has in the playlist stays, above them. */
function playNow(webamp: WebampLike, found: Track[]): void {
  const tracks = found.filter((t) => Boolean(t.sourceId)).map((t) => ({
    url: convertFileSrc(t.sourceId, 'goampaudio'),
    duration: t.duration,
    metaData: { artist: t.artist, title: t.title },
  }))
  if (tracks.length === 0) throw new Error(t('Nothing found on YouTube'))
  if (!webamp.appendTracks || playlistUrls(webamp).every((u) => u.startsWith('data:'))) {
    webamp.setTracksToPlay(tracks)
    return
  }
  const order = (): number[] => webamp.store?.getState()?.playlist?.trackOrder ?? []
  const before = new Set(order())
  webamp.appendTracks(tracks)
  const first = order().find((id) => !before.has(id))
  if (first !== undefined) webamp.store?.dispatch({ type: 'PLAY_TRACK', id: first })
}

/**
 * One YouTube search per seed term, best hit of each queued and played, then
 * autoplay on: it keeps the queue full with tracks like the one playing.
 */
export async function startRadio(webamp: WebampLike, youtube: YouTubeSource, seeds: string[]): Promise<void> {
  if (seeds.length === 0) throw new Error(t('Choose genres or artists first'))
  const answers = await Promise.allSettled(seeds.map((s) => youtube.search(`${s} music`)))
  const hits = answers.map((a) => (a.status === 'fulfilled' ? pickSeed(a.value.map((x) => x.track)) : undefined))
    .filter((t): t is Track => Boolean(t))
  const failed = answers.find((a) => a.status === 'rejected')
  if (failed) {
    if (!hits.length) throw failed.reason // the user is told why
    logError(failed.reason, 'taste.radio')
  }
  playNow(webamp, hits)
  // Whoever starts the radio explains the rating keys; no second window on top.
  dismissOnboarding()
  if (!isAutoplayEnabled()) toggleAutoplay()
}

export function isWelcomed(): boolean {
  return localStorage.getItem(WELCOME_KEY) === '1'
}

/**
 * Only on a fresh start: never seen before, and the playlist holds nothing
 * real (only the data: placeholder row, or nothing at all).
 */
export function shouldShowWelcome(urls: string[]): boolean {
  return !isWelcomed() && urls.every((u) => u.startsWith('data:'))
}

let actions: TasteActions | null = null

/** Opens the screens later on, from Settings or the menu. */
export function showTaste(opts: TasteOptions = {}): void {
  if (actions) void openTaste(actions, opts)
}

/** Radio from what the user has chosen. Rejects with the reason it could not start. */
export async function playTasteRadio(): Promise<void> {
  await actions?.radio(tasteSeeds())
}

export function initWelcome(webamp: Webamp, transport: ITransport): void {
  const w = webamp as unknown as WebampLike
  const youtube = new YouTubeSource(transport)
  actions = {
    store: w.store,
    search: () => openSearch(),
    // A phone's picker gives files, not a folder to scan.
    openFolder: () => void (isMobile() ? openFiles(webamp) : openFolder(webamp)),
    playSong: async (query) => {
      const best = pickSeed((await youtube.search(query)).map((x) => x.track))
      playNow(w, best ? [best] : [])
    },
    playArtist: async (name) => {
      const found = (await youtube.search(`${name} music`)).map((x) => x.track)
      const songs = found.filter(isSong).slice(0, ARTIST_SONGS)
      playNow(w, songs.length ? songs : found.slice(0, 1))
    },
    radio: (seeds) => startRadio(w, youtube, seeds),
  }
  setTimeout(() => void refreshCatalog(), CATALOG_DELAY)
  if (!shouldShowWelcome(playlistUrls(w))) return

  let off = () => {}
  void openTaste(actions, {
    intro: true,
    onClose: () => {
      localStorage.setItem(WELCOME_KEY, '1')
      off()
      // After the player is back in its place.
      setTimeout(showFirstCard, FIRST_CARD_DELAY)
    },
  })
  // Music started some other way (hotkey search, drag and drop) before
  // anything was chosen: the window has done its job.
  off = w.onTrackDidChange((track) => {
    const taste = loadTaste()
    if (track?.url && !track.url.startsWith('data:') && isTasteOpen() && !taste.genres.length && !taste.picks.length && !taste.followed.length) closeTaste()
  })
}
