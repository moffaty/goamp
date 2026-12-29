/** Asking other GOAMP users for tracks (p2p_search.rs). */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isMobile } from '../lib/platform'
import { t } from '../i18n'
import { pickMatch, type Wanted } from '../youtube/match'
import { getChoices, mayAsk } from './choices'

/** The `source` of a playlist track that came from the network. */
export const NETWORK = 'network'

export interface Offer {
  file: string
  artist: string
  title: string
  duration: number
  format: string
  size: number
  peers: number
}

export interface NetworkFound {
  offers: Offer[]
  /** Users who have it, but could not be reached. */
  unreachable: number
  /** The internet part of the network answered. */
  internet: boolean
}

export const findInNetwork = (want: Wanted, seconds: number) =>
  invoke<NetworkFound>('p2p_find', { artist: want.artist, title: want.title, duration: want.duration, seconds })

export const megabytes = (bytes: number) => {
  if (!bytes) return 0
  const mb = bytes / 1024 / 1024
  return mb < 10 ? Math.max(0.1, Math.round(mb * 10) / 10) : Math.round(mb)
}

/** How long one track of a playlist may be looked for. */
const LIST_SECONDS = 10

/**
 * The file of the network that is the track, by the rules for search results;
 * null also when the user did not allow to ask.
 */
export async function offerFor(want: Wanted): Promise<Offer | null> {
  if (isMobile() || !want.artist || !mayAsk(await getChoices())) return null
  const { offers } = await findInNetwork(want, LIST_SECONDS)
  const match = pickMatch(want, offers.map((o) => ({
    id: o.file, title: o.title, channel: o.artist, duration: o.duration,
    thumbnail: '', source: NETWORK, webpage_url: '', genre: '',
  })))
  return offers.find((o) => o.file === match?.id) ?? null
}

/** Downloads an offer under the names that were looked for; the path of the file. */
export async function download(offer: Offer, want: { artist: string; title: string }, onProgress: (percent: number) => void): Promise<string> {
  const stop = await listen<{ file: string; done: number; total: number }>('p2p-progress', ({ payload }) => {
    if (payload.file === offer.file && payload.total > 0) onProgress(Math.floor((payload.done / payload.total) * 100))
  })
  try {
    return await invoke<string>('p2p_get', { file: offer.file, artist: want.artist, title: want.title })
  } finally {
    stop()
  }
}

export const stopDownload = (offer: Offer) => invoke<void>('p2p_stop', { file: offer.file })

/** Why a search gave nothing, in words. */
export function nothingFound(r: NetworkFound, internet: boolean): string {
  if (r.unreachable > 0) return t('Users who have this track: {n}, but no connection to them could be made. Try again later', { n: r.unreachable })
  if (internet && !r.internet) return t('GOAMP could not get into the network. Check the internet and try again')
  return t('Nobody in the network has this track right now')
}
