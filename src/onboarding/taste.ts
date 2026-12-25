/**
 * The genres the user picked and the artists they follow. Kept on this
 * computer only; the radio, recommendations and new releases read it.
 */
export interface FollowedArtist { id: string; mbid: string; name: string; /** Other spellings, to know them in track names. */ names: string[] }
export interface Taste {
  genres: { id: string; en: string }[]
  /** Marked on the wall and not saved yet. */
  picks: string[]
  followed: FollowedArtist[]
}

const KEY = 'goamp:taste'
/** At most this many artists or genres start the radio; more makes it vague. */
export const MAX_SEEDS = 5

export function loadTaste(): Taste {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const list = (x: unknown) => (Array.isArray(x) ? x : [])
    return { genres: list(t.genres), picks: list(t.picks), followed: list(t.followed) }
  } catch {
    return { genres: [], picks: [], followed: [] }
  }
}

export function saveTaste(taste: Taste): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(taste))
  } catch {
    /* storage full or blocked: not remembered */
  }
}

/** What to search for to start a radio: some of the followed artists, or the genres. */
export function tasteSeeds(taste = loadTaste(), rand: () => number = Math.random): string[] {
  const all = taste.followed.length ? taste.followed.map((a) => a.name) : taste.genres.map((g) => g.en.replace(/ music$/, ''))
  return all.map((s) => ({ s, at: rand() })).sort((a, b) => a.at - b.at).slice(0, MAX_SEEDS).map((x) => x.s)
}

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '')

/** Recommendations by followed artists move up; the rest keep their order. */
export function preferFollowed<T extends { artist: string; score: number }>(recs: T[], followed = loadTaste().followed): T[] {
  if (!followed.length) return recs
  const known = new Set(followed.flatMap((a) => [a.name, ...a.names]).map(plain).filter(Boolean))
  const boost = (r: T) => (known.has(plain(r.artist ?? '')) ? 1.5 : 1)
  return recs.map((r) => ({ r, n: r.score * boost(r) })).sort((a, b) => b.n - a.n).map((x) => x.r)
}
