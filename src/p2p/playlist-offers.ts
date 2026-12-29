/** Tracks of a playlist that only other GOAMP users have. */
import { updateTrackSource } from '../lib/tauri-ipc'
import { logError } from '../lib/errors'
import { askYes } from '../webamp/ask'
import { t } from '../i18n'
import type { Wanted } from '../youtube/match'
import { download, megabytes, NETWORK, type Offer } from './network'

export interface PlaylistOffer {
  /** The row of the playlist. */
  trackId: string
  want: Wanted
  offer: Offer
}

/**
 * Asks once for all of them, then downloads and puts them into the playlist.
 * How many came: 0 as well when the user does not want them.
 */
export async function takeOffers(
  items: PlaylistOffer[],
  others: { found: number; missing: number },
  say: (text: string) => void,
  deps = { ask: askYes, download, update: updateTrackSource },
): Promise<number> {
  if (!items.length) return 0
  const mb = megabytes(items.reduce((sum, i) => sum + i.offer.size, 0))
  const yes = await deps.ask(
    t('In the network: {n}, in other places: {m}, not found: {k}. Download {mb} MB from the network? The files are sent by other people', { n: items.length, m: others.found, k: others.missing, mb }),
    t('Download'),
    { title: t('Some tracks are only in the network'), no: t('Skip') },
  )
  if (!yes) return 0
  let taken = 0
  for (const [i, { trackId, want, offer }] of items.entries()) {
    const step = (percent: number) => say(t('From the network: {i} of {n}, {percent} %', { i: i + 1, n: items.length, percent }))
    step(0)
    try {
      await deps.update(trackId, NETWORK, await deps.download(offer, want, step))
      taken++
    } catch (e) {
      logError(e, 'p2p.playlist')
    }
  }
  return taken
}
