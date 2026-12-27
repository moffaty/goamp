/** The queue on a phone: one tap plays, the dots open what else can be done. */
import { formatDuration } from '../lib/ui-utils'
import { askText, askYes } from '../webamp/ask'
import { errorText } from '../webamp/retro-ui'
import { showStatus } from '../features/autoplay/autoplay-status'
import { toggleJumpPanel } from '../playlists/JumpPanel'
import { asSaved, queueOf } from '../playlists/session'
import { addTrackToPlaylist, createPlaylist, listPlaylists, type TrackInput } from '../lib/tauri-ipc'
import { emptyQueue } from '../player/empty-queue'
import { t } from '../i18n'
import { openSheet } from './sheet'

export interface Store {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(cb: () => void): () => void
}

/** `id` moved right after the current entry. Pure, for the tests. */
export function orderWithNext(order: number[], current: number | null, id: number): number[] {
  if (id === current) return order
  const rest = order.filter((x) => x !== id)
  const at = current === null ? 0 : rest.indexOf(current) + 1
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}

/** `id` moved one place up (-1) or down (1). */
export function orderMoved(order: number[], id: number, step: -1 | 1): number[] {
  const i = order.indexOf(id)
  const j = i + step
  if (i < 0 || j < 0 || j >= order.length) return order
  const next = [...order]
  ;[next[i], next[j]] = [next[j]!, next[i]!]
  return next
}

export const nameOf = (x: any): { title: string; artist: string } => ({
  title: String(x?.title || x?.defaultName || t('Unknown Track')),
  artist: String(x?.artist ?? ''),
})

export async function chooseSavedPlaylist(add: (playlistId: string) => Promise<void>): Promise<void> {
  const failed = (e: unknown) => showStatus(t('Could not add the track: {v}', { v: errorText(e) }))
  try {
    const lists = await listPlaylists()
    openSheet(t('Add to playlist'), [
      {
        label: t('New playlist'),
        icon: 'plus',
        run: async () => {
          const name = await askText(t('Playlist name'))
          if (!name) return
          try { await add((await createPlaylist(name)).id) } catch (e) { failed(e) }
        },
      },
      ...lists.map((p) => ({ label: p.name, icon: 'note', run: () => void add(p.id).catch(failed) })),
    ])
  } catch (e) {
    failed(e)
  }
}

export function mountQueue(root: HTMLElement, webamp: unknown): () => void {
  const store = (webamp as { store: Store }).store
  root.innerHTML = `
    <div class="phone-queue-head">
      <span class="phone-queue-title"></span>
      <button type="button" class="gr-btn" data-q="find">${t('Find')}</button>
      <button type="button" class="gr-btn" data-q="more" aria-label="${t('More actions')}">\u22ef</button>
    </div>
    <div class="phone-queue-list" role="list"></div>`
  const title = root.querySelector<HTMLElement>('.phone-queue-title')!
  const list = root.querySelector<HTMLElement>('.phone-queue-list')!
  const setOrder = (trackOrder: number[]) => store.dispatch({ type: 'SET_TRACK_ORDER', trackOrder })
  const order = (): number[] => store.getState().playlist.trackOrder

  /** The entry the way playlists keep it. */
  const saved = (id: number): TrackInput | null => {
    const state = store.getState()
    const { tracks, index } = queueOf({ ...state, playlist: { ...state.playlist, currentTrack: id } }, new Set())
    return tracks[index] ? asSaved(tracks[index]!) : null
  }

  root.querySelector('[data-q="find"]')!.addEventListener('click', () => toggleJumpPanel(webamp))
  root.querySelector('[data-q="more"]')!.addEventListener('click', () => {
    openSheet(t('Queue'), [
      {
        label: t('Save the queue as a playlist'),
        icon: 'plus',
        run: async () => {
          const name = await askText(t('Playlist name'))
          if (!name) return
          try {
            const { tracks } = queueOf(store.getState(), new Set())
            const { id } = await createPlaylist(name)
            for (const x of tracks) await addTrackToPlaylist(id, asSaved(x))
            showStatus(t('Added {n} tracks', { n: tracks.length }))
          } catch (e) {
            showStatus(t('Could not add the queue: {v}', { v: errorText(e) }))
          }
        },
      },
      {
        label: t('Clear the queue'),
        icon: 'close',
        run: async () => {
          if (await askYes(t('Clear the queue?'), t('Clear'))) store.dispatch({ type: 'REMOVE_ALL_TRACKS' })
        },
      },
    ])
  })

  list.addEventListener('click', (e) => {
    const row = (e.target as Element).closest<HTMLElement>('[data-id]')
    if (!row) return
    const id = Number(row.dataset.id)
    if (!(e.target as Element).closest('.phone-dots')) {
      store.dispatch({ type: 'PLAY_TRACK', id })
      return
    }
    const { playlist, tracks } = store.getState()
    const i = playlist.trackOrder.indexOf(id)
    openSheet(nameOf(tracks[id]).title, [
      ...(id === playlist.currentTrack ? [] : [{ label: t('Play next'), icon: 'play', run: () => setOrder(orderWithNext(order(), store.getState().playlist.currentTrack, id)) }]),
      {
        label: t('Add to playlist'),
        icon: 'plus',
        run: () => void chooseSavedPlaylist(async (playlistId) => {
          const track = saved(id)
          if (!track) return
          await addTrackToPlaylist(playlistId, track)
          showStatus(t('Added {title}', { title: track.title }))
        }),
      },
      ...(i > 0 ? [{ label: t('Move up'), icon: 'up', run: () => setOrder(orderMoved(order(), id, -1)) }] : []),
      ...(i < playlist.trackOrder.length - 1 ? [{ label: t('Move down'), icon: 'down', run: () => setOrder(orderMoved(order(), id, 1)) }] : []),
      { label: t('Remove from the queue'), icon: 'close', run: () => store.dispatch({ type: 'REMOVE_TRACKS', ids: [id] }) },
    ])
  })

  let drawn: { order: unknown; tracks: unknown; current: unknown } = { order: null, tracks: null, current: null }
  const draw = () => {
    const { playlist, tracks } = store.getState()
    const now = { order: playlist.trackOrder, tracks, current: playlist.currentTrack }
    if (now.order !== drawn.order || now.tracks !== drawn.tracks) {
      const ids: number[] = playlist.trackOrder
      title.textContent = ids.length ? `${t('Queue')} · ${ids.length}` : t('Queue')
      const at = list.scrollTop
      if (!ids.length) {
        list.replaceChildren(emptyQueue(webamp))
      } else {
        list.replaceChildren(...ids.map((id) => {
          const x = tracks[id]
          const row = document.createElement('div')
          row.className = 'phone-row'
          row.dataset.id = String(id)
          row.setAttribute('role', 'listitem')
          const text = document.createElement('span')
          text.className = 'phone-row-text'
          const { title: name, artist } = nameOf(x)
          text.append(name)
          if (artist) {
            const small = document.createElement('small')
            small.textContent = artist
            text.append(small)
          }
          const length = document.createElement('span')
          length.className = 'phone-row-meta'
          length.textContent = x?.duration ? formatDuration(x.duration) : ''
          const dots = document.createElement('button')
          dots.type = 'button'
          dots.className = 'phone-dots'
          dots.textContent = '\u22ef'
          dots.setAttribute('aria-label', t('More actions'))
          row.append(text, length, dots)
          return row
        }))
      }
      list.scrollTop = at
    } else if (now.current === drawn.current) return
    const moved = now.current !== drawn.current
    drawn = now
    for (const row of list.querySelectorAll<HTMLElement>('[data-id]')) {
      const on = Number(row.dataset.id) === now.current
      row.classList.toggle('is-current', on)
      if (on && moved) row.scrollIntoView?.({ block: 'nearest' })
    }
  }
  draw()
  return store.subscribe(draw)
}
