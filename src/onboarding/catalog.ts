/**
 * The list of genres and artists. A copy comes with the app, so the choice
 * opens at once and without internet; a newer one is fetched from GOAMP's
 * repository now and then and used from the next start on.
 * Made by scripts/catalog, once a month.
 */
import bundled from '../../catalog/catalog.json?url'
import { logError } from '../lib/errors'
import { getStored, putStored } from '../lib/big-storage'

export interface GenreRow { id: string; en: string; ru: string | null; count: number; parents: string[]; alt: string[] }
export interface ArtistRow {
  id: string
  mbid: string
  name: string
  alt: string[]
  /** Address of the photo, and the file it is on Wikimedia Commons, for the credit. */
  photo: string | null
  file: string | null
  country: string | null
  region: string | null
  genres: string[]
  fame: number
}
export interface CatalogData { made: string; genres: GenreRow[]; artists: ArtistRow[] }

const FORMAT = 1
const LATEST = 'https://raw.githubusercontent.com/moffaty/goamp/master/catalog/catalog.json'
const CHECKED = 'goamp:catalog-checked'
const STORED = 'catalog'
const DAY = 24 * 60 * 60 * 1000
const WEEK = 7 * DAY

const thumb = (stored: string) => {
  const name = encodeURIComponent(stored.slice(2).replace(/ /g, '_'))
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${stored[0]}/${stored.slice(0, 2)}/${name}/250px-${name}`
}

/** Reads the file's short rows. Throws when it is not a catalogue this version knows. */
export function unpack(raw: any): CatalogData {
  if (raw?.format !== FORMAT || !Array.isArray(raw.genres) || !Array.isArray(raw.artists)) throw new Error('unknown catalogue format')
  if (raw.genres.length < 1 || raw.artists.length < 1) throw new Error('empty catalogue')
  const ids: string[] = raw.genres.map((g: any[]) => g[0])
  return {
    made: String(raw.made),
    genres: raw.genres.map(([id, en, ru, count, parents, alt]: any[]) => ({ id, en, ru, count, parents: parents.map((p: number) => ids[p]), alt })),
    artists: raw.artists.map(([id, mbid, name, alt, photo, country, region, genres, fame]: any[]) => ({
      id: id || `mb:${mbid}`, mbid, name, alt,
      photo: photo ? thumb(photo) : null, file: photo ? photo.slice(2) : null,
      country: country || null, region: region || null, genres: genres.map((g: number) => ids[g]), fame,
    })),
  }
}

/** The newer of the copy that came with the app and the one fetched since. */
export async function loadCatalog(): Promise<CatalogData> {
  const own = fetch(bundled).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`catalogue: ${r.status}`)))).then(unpack)
  const stored = getStored(STORED).then((x) => (x ? unpack(x) : null)).catch(() => null)
  const [a, b] = await Promise.all([own, stored])
  return b && b.made > a.made ? b : a
}

/** Once a week, quietly: a failure only means the list stays as it is. */
export async function refreshCatalog(now = Date.now(), fetchFn: typeof fetch = fetch): Promise<boolean> {
  const last = Number(localStorage.getItem(CHECKED))
  if (!last || now - last < WEEK) {
    // The first time the copy that came with the app is fresh enough.
    if (!last) localStorage.setItem(CHECKED, String(now))
    return false
  }
  localStorage.setItem(CHECKED, String(now - WEEK + DAY)) // tomorrow again, if this fails
  try {
    const r = await fetchFn(LATEST)
    if (!r.ok) throw new Error(`catalogue update: ${r.status}`)
    const raw = await r.json()
    unpack(raw)
    await putStored(STORED, raw)
    localStorage.setItem(CHECKED, String(now))
    return true
  } catch (e) {
    logError(e, 'catalog.refresh')
    return false
  }
}
