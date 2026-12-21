/**
 * Skins from the Winamp Skin Museum (skins.webamp.org). Nothing is bundled:
 * a skin is fetched from the museum's file host when it is chosen, and the
 * last one chosen is loaded again at the next start.
 */

export interface SkinChoice {
  url: string
  name: string
}

export interface MuseumSkin {
  md5: string
  name: string
}

export const MUSEUM_SITE = 'https://skins.webamp.org'
const API = 'https://api.webamp.org/graphql'
/** "Random" picks from the museum's best-rated skins, not from all 100,000. */
export const RANDOM_POOL = 2000
const KEY = 'goamp:skin'

/** A few well-made skins from the top of the museum. */
export const FEATURED: MuseumSkin[] = [
  { md5: 'cd251187a5e6ff54ce938d26f1f2de02', name: 'Winamp3 Classified' },
  { md5: 'b0fb83cc20af3abe264291bb17fb2a13', name: 'Winamp5 Classified' },
  { md5: 'd6010aa35bed659bc1311820daa4b341', name: 'Bento Classified' },
  { md5: '03a967351bc69b83a3c063782997d434', name: 'Microchip 2' },
  { md5: 'eda35a53d88257c88c0dbf7ca9c4a98d', name: 'SoundLair' },
  { md5: 'ffb93ba1425a5f17143fe5c8642c6045', name: 'Morbamp' },
  { md5: 'e06363340d1e7db147b2b61e9c3601a4', name: 'ASCII' },
  { md5: '5ea2d974dad5507b83a6ddff7003a8ee', name: 'Yufo' },
]

/** Webamp's own skin, from the museum, for going back to the default. */
export const BASE_SKIN: MuseumSkin = { md5: '5e4f10275dcb1fb211d4a8b4f1bda236', name: 'Winamp 2.91' }

export const skinUrl = (md5: string) => `https://r2.webampskins.org/skins/${md5}.wsz`

/** "Fallout - Pip_Boy_2000_1.2.wsz" → "Fallout - Pip Boy 2000 1.2" */
export function skinName(filename: string): string {
  return filename.replace(/\.(wsz|zip)$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
}

/** One skin at a random place among the museum's best-rated ones. */
export async function randomMuseumSkin(
  fetchFn: typeof fetch = fetch,
  rand: () => number = Math.random,
): Promise<MuseumSkin> {
  const offset = Math.floor(rand() * RANDOM_POOL)
  const res = await fetchFn(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: `{ skins(first: 1, offset: ${offset}, sort: MUSEUM) { nodes { md5 filename } } }`,
    }),
  })
  if (!res.ok) throw new Error(`Skin Museum answered ${res.status}`)
  const node = (await res.json())?.data?.skins?.nodes?.[0]
  if (!node?.md5) throw new Error('Skin Museum sent no skin')
  return { md5: node.md5, name: skinName(node.filename ?? node.md5) }
}

/** The skin to load at start, if one was chosen. */
export function savedSkin(): SkinChoice | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return s && typeof s.url === 'string' ? { url: s.url, name: String(s.name ?? '') } : null
  } catch {
    return null
  }
}

export function rememberSkin(skin: SkinChoice | null): void {
  try {
    if (skin) localStorage.setItem(KEY, JSON.stringify(skin))
    else localStorage.removeItem(KEY)
  } catch {
    /* no storage */
  }
}
