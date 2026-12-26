/**
 * New albums and singles of the last month, from ListenBrainz. The service is
 * asked for everything at once and the user's artists are picked out here, so
 * it does not learn whom they follow. Covers and photos are loaded one by one,
 * like any picture on the wall.
 */
export interface Release { artists: string[]; title: string; date: string; type: string; cover: string | null }

const URL_ = 'https://api.listenbrainz.org/1/explore/fresh-releases/?days=30&past=true&future=false'
const KEPT = 'goamp:releases'
const FRESH = 6 * 60 * 60 * 1000

let all: { at: number; list: Promise<Release[]> } | null = null

export function parseReleases(raw: any): Release[] {
  const seen = new Set<string>()
  const out: Release[] = []
  for (const r of raw?.payload?.releases ?? []) {
    const group = r.release_group_mbid ?? r.release_mbid
    if (!r.release_name || !r.release_date || !Array.isArray(r.artist_mbids) || seen.has(group)) continue
    seen.add(group)
    out.push({
      artists: r.artist_mbids, title: r.release_name, date: r.release_date, type: r.release_group_primary_type ?? 'Other',
      cover: r.caa_id && r.caa_release_mbid ? `https://coverartarchive.org/release/${r.caa_release_mbid}/${r.caa_id}-250.jpg` : null,
    })
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

/** Everything released lately; asked again after a few hours. */
export function allReleases(fetchFn: typeof fetch = fetch, now = Date.now()): Promise<Release[]> {
  if (!all || now - all.at > FRESH) {
    const list = fetchFn(URL_).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`ListenBrainz: HTTP ${r.status}`)))).then(parseReleases)
    all = { at: now, list }
    list.catch(() => { all = null })
  }
  return all.list
}

/** Releases of these artists. Without internet, those found last time. */
export async function releasesOf(mbids: string[], fetchFn: typeof fetch = fetch): Promise<Release[]> {
  const mine = new Set(mbids)
  const pick = (l: Release[]) => l.filter((r) => r.artists.some((a) => mine.has(a)))
  try {
    const list = pick(await allReleases(fetchFn))
    try { localStorage.setItem(KEPT, JSON.stringify(list)) } catch { /* not kept */ }
    return list
  } catch (e) {
    let kept: Release[] = []
    try { kept = pick(JSON.parse(localStorage.getItem(KEPT) ?? '[]')) } catch { /* nothing usable */ }
    if (kept.length) return kept
    throw e
  }
}
