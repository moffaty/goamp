/**
 * "Liked songs": an ordinary playlist that liking a track fills, so what was
 * liked can be seen, played and exported. It is made with the first like.
 */
import { addTrackToPlaylist, createPlaylist, getPlaylistTracks, listPlaylists, removeTrackFromPlaylist, type TrackInput } from '../lib/tauri-ipc'
import { t } from '../i18n'
import { asSaved, queueOf } from './session'

const KEY = 'goamp:liked-playlist'

/** The track the player is on, the way playlists keep it. */
export function playingTrack(state: unknown): TrackInput | null {
  // Autoplay's picks are in the queue as well, so they count here.
  const { tracks, index } = queueOf(state, new Set())
  const track = tracks[index]
  return track ? asSaved(track) : null
}

const name = (x: { artist: string; title: string }) => `${x.artist}|${x.title}`.toLowerCase().trim()
const same = (a: TrackInput, b: TrackInput) => a.source_id === b.source_id || (!!a.artist && !!a.title && name(a) === name(b))

async function find() {
  const id = localStorage.getItem(KEY)
  return id ? (await listPlaylists()).find((p) => p.id === id) : undefined
}

// One at a time: two quick presses must not make two playlists or two rows.
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const next = last.then(job, job)
  last = next.catch(() => {})
  return next
}

/** Puts the track into Liked songs, once. */
export function addLiked(track: TrackInput): Promise<void> {
  return inTurn(async () => {
    let list = await find()
    if (!list) {
      list = await createPlaylist(t('Liked songs'))
      localStorage.setItem(KEY, list.id)
    } else if ((await getPlaylistTracks(list.id)).some((x) => same(x, track))) return
    await addTrackToPlaylist(list.id, track)
  })
}

/** Takes the track out of Liked songs, if it is there. */
export function removeLiked(track: TrackInput): Promise<void> {
  return inTurn(async () => {
    const list = await find()
    if (!list) return
    for (const x of await getPlaylistTracks(list.id)) if (same(x, track)) await removeTrackFromPlaylist(x.id)
  })
}
