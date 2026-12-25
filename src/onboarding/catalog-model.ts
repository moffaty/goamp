/**
 * The catalogue of genres and artists with everything the screens ask of it:
 * who stands for a genre, which genres are close, who is similar to whom, and
 * search. Worked out here from the plain lists in catalog.ts.
 */
import { getLang, type Lang } from '../i18n'
import type { ArtistRow, CatalogData, GenreRow } from './catalog'
import { key, match, sound, soundsOf, type Sounds } from './text-match'

/** An artist as shown; `hint` tells namesakes apart. */
export type Artist = ArtistRow & { hint?: string }
export type Genre = GenreRow & { name: string }

/** Genres shown as photos; the rest are lines of text. */
export const BIG = 12

const CYRILLIC = /[а-яё]/i
export const uniq = <T>(l: T[]) => [...new Set(l)]
const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

// "Russian rock" is rock from Russia, whether or not the catalogue says so.
const LAND: Record<string, string[]> = { Russian: ['RU', 'SU'], French: ['FR'], German: ['DE'], Indian: ['IN'], Dutch: ['NL'], Finnish: ['FI'], Korean: ['KR'],
  Japanese: ['JP'], Turkish: ['TR'], Australian: ['AU'], Israeli: ['IL'], Serbian: ['RS'], Argentine: ['AR'], Pinoy: ['PH'] }
/** The catalogue with what the screens ask of it. Built once per page. */
export function buildCatalog(src: CatalogData, lang: Lang = getLang()) {
  const artists = new Map<string, Artist>()
  const genres = new Map<string, Genre>()
  const same = new Map<string, string>() // two entries with one Russian name become one genre
  const byName = new Map<string, string>()
  for (const g of src.genres) {
    const first = byName.get(capital(g.ru ?? g.en))
    same.set(g.id, first ?? g.id)
    if (first) continue
    byName.set(capital(g.ru ?? g.en), g.id)
    genres.set(g.id, { ...g, name: capital((lang === 'ru' && g.ru) || g.en) })
  }
  // One artist, two entries ("Nena", the band and the singer Alice Cooper): one tile.
  const alias = new Map<string, string>()
  const namesakes = new Map<string, Artist[]>()
  for (const a of [...src.artists].sort((x, y) => y.fame - x.fame)) {
    const id = a.id
    const mine: Artist = { ...a, alt: [...a.alt], genres: uniq(a.genres.flatMap((g) => same.get(g) ?? [])) }
    if (lang !== 'ru' && CYRILLIC.test(mine.name)) {
      const latin = mine.alt.find((x) => !CYRILLIC.test(x) && /\p{Script=Latin}/u.test(x))
      if (latin) { mine.alt.push(mine.name); mine.name = latin }
    }
    const others = namesakes.get(mine.name.toLowerCase()) ?? []
    const twin = others.find((o) => o.country && o.country === mine.country && o.genres.some((g) => mine.genres.includes(g)))
    if (twin) { twin.genres = uniq([...twin.genres, ...mine.genres]); twin.alt = uniq([...twin.alt, ...mine.alt]); alias.set(id, twin.id); continue }
    namesakes.set(mine.name.toLowerCase(), [...others, mine])
    artists.set(id, mine)
  }
  const members = new Map<string, Artist[]>([...genres.keys()].map((id) => [id, []]))
  artists.forEach((a) => a.genres.forEach((g) => members.get(g)!.push(a)))
  const byFame = [...artists.values()].sort((a, b) => b.fame - a.fame).map((a) => a.id)
  // Real namesakes get a genre after the name, or nobody can tell them apart.
  const broad = new Set([...genres.keys()].slice(0, BIG))
  namesakes.forEach((l) => l.length > 1 && l.forEach((a) => {
    const own = a.genres.filter((g) => !l.some((o) => o !== a && o.genres.includes(g)))
    const g = own.find((x) => !broad.has(x)) ?? own[0]
    if (g) a.hint = genres.get(g)!.name
  }))

  const up = new Map<string, string[]>()
  const down = new Map<string, string[]>()
  for (const [c, p] of src.genres.flatMap((g) => g.parents.map((p) => [g.id, p]))) {
    const child = same.get(c), parent = same.get(p)
    if (!child || !parent || child === parent) continue
    up.set(child, [...(up.get(child) ?? []), parent])
    down.set(parent, [...(down.get(parent) ?? []), child])
  }
  // A genre with everything under it: children, and "pop-punk" or "German punk" for punk.
  const base = (g: Genre) => g.en.replace(/ music$/, '').replace('hip hop', 'hip-hop').toLowerCase()
  const byBase = new Map([...genres.values()].map((g) => [base(g), g.id]))
  const under = new Map<string, Set<string>>([...genres.values()].map((g) => [g.id, new Set(down.get(g.id) ?? [])]))
  for (const c of genres.values()) {
    const b = base(c)
    if (/ and |^post-/.test(b)) continue
    for (const m of b.matchAll(/[ -]/g)) { const p = byBase.get(b.slice(m.index! + 1)); if (p && p !== c.id) under.get(p)!.add(c.id) }
  }
  const families = new Map<string, Set<string>>()
  const family = (g: string) => {
    let f = families.get(g)
    if (!f) {
      f = new Set([g])
      for (const x of f) under.get(x)!.forEach((c) => { if (c === g || !base(genres.get(c)!).startsWith('post-')) f!.add(c) })
      families.set(g, f)
    }
    return f
  }
  /** Same music from one country: "Russian rock" takes any rock genre of an artist from Russia. */
  function national(g: string): { land: string[]; of: Set<string> } | null {
    const [first, ...others] = genres.get(g)!.en.replace('hip hop', 'hip-hop').split(' ')
    const p = LAND[first] && ['rock', 'pop', 'hip-hop', 'punk'].includes(others.join(' ')) ? byBase.get(others.join(' ')) : undefined
    return p ? { land: LAND[first], of: family(p) } : null
  }

  // Who stands for the genre: known artists whose tags are mostly this genre and its
  // relatives. One tag among many (Adele in jazz) counts little. Parts of the world
  // take turns: one that has just been shown waits a little.
  const lists = new Map<string, string[]>()
  const listOf = (g: string) => {
    const known = lists.get(g)
    if (known) return known
    const nat = national(g)
    const own = nat ? new Set([g, ...nat.of]) : family(g)
    const kin = new Set(near(g).slice(0, 10))
    const small = members.get(g)!.length < 200
    const parts = new Map<string, { id: string; n: number }[]>()
    for (const a of artists.values()) {
      const tagged = a.genres.includes(g)
      const hits = a.genres.filter((x) => own.has(x)).length
      if (!tagged && !(nat ? hits && nat.land.includes(a.country ?? '') : hits > 1 || (hits && small && hits * 2 >= a.genres.length))) continue
      const share = (hits + 0.5 * a.genres.filter((x) => !own.has(x) && kin.has(x)).length) / (a.genres.length + 0.7)
      const n = share ** 0.3 * (1 + a.fame) ** 0.6 * (tagged || nat ? 1 : 0.85) * (share < 0.2 ? 0.5 : 1) * (a.photo ? 1 : 0.6)
      const part = parts.get(a.region ?? '')
      if (part) part.push({ id: a.id, n }); else parts.set(a.region ?? '', [{ id: a.id, n }])
    }
    parts.forEach((l) => l.sort((a, b) => b.n - a.n))
    const out: string[] = []
    const last: string[] = []
    const at = new Map([...parts.keys()].map((k) => [k, 0]))
    for (;;) {
      let best = '', top = -1
      parts.forEach((l, k) => {
        const x = l[at.get(k)!]
        const n = x ? x.n * (1 - 0.08 * last.filter((r) => r === k).length) : -1
        if (n > top) { top = n; best = k }
      })
      if (top < 0) break
      out.push(parts.get(best)![at.get(best)!].id)
      at.set(best, at.get(best)! + 1)
      last.push(best)
      if (last.length > 8) last.shift()
    }
    lists.set(g, out)
    return out
  }

  // Close genres: parent or child, the same parent, artists in common.
  const nearBy = new Map<string, string[]>()
  const near = (g: string) => {
    const known = nearBy.get(g)
    if (known) return known
    const score = new Map<string, number>()
    const add = (id: string, n: number) => id !== g && score.set(id, (score.get(id) ?? 0) + n)
    const n = members.get(g)!.length || 1
    const common = new Map<string, number>()
    members.get(g)!.forEach((a) => a.genres.forEach((x) => common.set(x, (common.get(x) ?? 0) + 1)))
    common.forEach((c, x) => add(x, (1.5 * (c - 0.6)) / Math.sqrt(n * members.get(x)!.length)))
    up.get(g)?.forEach((p) => {
      add(p, 0.35 * Math.min(1, Math.sqrt((15 * n) / (members.get(p)!.length + 1)))) // pop says little about city pop
      const kin = down.get(p)!
      kin.forEach((s) => add(s, 0.9 / Math.sqrt(kin.length + 8)))
    })
    down.get(g)?.forEach((c) => add(c, 0.3))
    score.forEach((s, id) => score.set(id, s + 0.03 * Math.log10(Math.min(300, genres.get(id)!.count))))
    const out = [...score].sort((a, b) => b[1] - a[1]).map(([id]) => id)
    // Next to a small genre the giants (pop, jazz, hip-hop) come after its real neighbours.
    const giant = (id: string) => Number(n < 100 && members.get(id)!.length >= 300)
    out.sort((a, b) => giant(a) - giant(b))
    nearBy.set(g, out)
    return out
  }
  /** Close genres, then those close to them, and so on. */
  function* around(g: string): Generator<string> {
    const seen = new Set([g])
    const queue = [g]
    while (queue.length) for (const x of near(queue.shift()!).slice(0, 24)) if (!seen.has(x)) { seen.add(x); queue.push(x); yield x }
  }

  /** Artists of a close genre. From a much broader one only those who have something else in common with `g`. */
  const listNear = (g: string, x: string) => {
    if (members.get(x)!.length < 300 || members.get(g)!.length > 200) return listOf(x)
    const kin = new Set(near(g).slice(0, 12).filter((k) => members.get(k)!.length < 300))
    return listOf(x).filter((id) => artists.get(id)!.genres.some((k) => kin.has(k)))
  }

  // A rare genre says more about an artist than a broad one.
  // The parents of a genre count too, at half. So does the local scene ("Russian rock"): it brings
  // Кино to ДДТ and not to every new wave band there is. The country itself is never shown.
  const holders = new Map<string, Artist[]>()
  const traits = new Map<Artist, Map<string, number>>()
  const scenes = [...genres.keys()].flatMap((g) => { const n = national(g); return n ? [{ g, ...n }] : [] })
  for (const a of artists.values()) {
    const t = new Map<string, number>()
    a.genres.forEach((g) => up.get(g)?.forEach((p) => t.set(p, 0.5)))
    a.genres.forEach((g) => t.set(g, 1))
    scenes.forEach((x) => { if (x.land.includes(a.country ?? '') && a.genres.some((g) => x.of.has(g))) t.set(x.g, 2.2) })
    if (a.country) t.set(`@${a.country === 'SU' ? 'RU' : a.country}`, 0.7)
    traits.set(a, t)
    t.forEach((_, k) => { const l = holders.get(k); if (l) l.push(a); else holders.set(k, [a]) })
  }
  const weight = (k: string) => Math.min(k[0] === '@' ? 12 : 20, Math.log(artists.size / (holders.get(k)!.length + 1)) ** 2)
  const related = (a: Artist, b: Artist) => [...traits.get(a)!.keys()].some((k) => k[0] !== '@' && traits.get(b)!.has(k)) // a country alone is no likeness
  const norms = new Map<Artist, number>()
  traits.forEach((t, a) => { let n = 0; t.forEach((v, k) => { n += weight(k) * v * v }); norms.set(a, Math.sqrt(n) || 1) })
  function similar(id: string, n: number, skip: (id: string) => boolean): string[] {
    const me = artists.get(id)!
    const score = new Map<Artist, number>()
    traits.get(me)!.forEach((v, k) => holders.get(k)!.forEach((o) => { if (o !== me) score.set(o, (score.get(o) ?? 0) + weight(k) * v * traits.get(o)!.get(k)!) }))
    const all = [...score].filter(([o]) => !skip(o.id) && !(o.photo && o.photo === me.photo))
      .map(([o, s]) => [o.id, (s / (norms.get(me)! * norms.get(o)!)) * (1 + o.fame) ** 0.3] as const)
      .sort((a, b) => b[1] - a[1]).filter(([o]) => related(me, artists.get(o)!)).map(([o]) => o)
    // First those who share what the artist is known for (genres go from the surest
    // on): one symphonic album does not make an orchestra similar to breakcore.
    const main = new Set(me.genres.slice(0, 3))
    const close = all.filter((o) => artists.get(o)!.genres.some((g) => main.has(g))).slice(0, n)
    return close.length < n ? uniq([...close, ...all]).slice(0, n) : close
  }

  /** "qqqq" boils down to one letter: that is not a question. */
  const asked = (text: string) => { const q = sound(text); return q.length < 2 && key(text).length > 2 ? '' : q }
  const genreSounds = [...genres.values()].map((g) => ({ id: g.id, s: soundsOf(uniq([g.name, g.en, g.ru ?? g.en, (g.ru ?? g.en).replace(/-музыка$/, ''), g.en.replace(/ music$/, ''), ...g.alt])) }))
  function findGenres(text: string): { sure: string[]; maybe: string[] } {
    const q = asked(text)
    if (!q) return { sure: [], maybe: [] }
    const all = genreSounds.map(({ id, s }) => ({ id, n: match(q, s, true, key(text)) })).sort((a, b) => b.n - a.n)
    const sure = all.filter((x) => x.n >= 1).map((x) => x.id)
    return { sure, maybe: sure.length ? [] : all.filter((x) => x.n >= 0.55).slice(0, 8).map((x) => x.id) }
  }
  const spelt = (a: Artist) => uniq([a.name, ...a.alt].flatMap((n) => [n, n.replace(/^The /, '')]))
  let artistSounds: { id: string; s: Sounds[] }[] | null = null
  const index = () => (artistSounds ??= byFame.map((id) => { const a = artists.get(id)!; return { id, s: soundsOf(spelt(a)) } }))
  /** `word`: some name has the question as a whole word, so the list needs no excuse. */
  function findArtists(text: string): { sure: string[]; maybe: string[]; exact?: boolean; word?: boolean } {
    const q = asked(text)
    if (!q) return { sure: [], maybe: [] }
    const run = (fuzzy: boolean, from: number) => index().map(({ id, s }) => ({ id, s, n: match(q, s, fuzzy, key(text)) })).filter((x) => x.n >= from).sort((a, b) => b.n - a.n)
    const hits = run(false, 1)
    const exact = !!hits.length && hits[0].n >= 4
    // Letters inside a word ("BTS" in "Рябцев") only when nothing better is there.
    const sure = hits.some((x) => x.n >= 3) ? hits.filter((x) => x.n >= 2) : hits
    const word = exact || sure.some((x) => x.s.some((n) => ` ${n.plain} `.includes(` ${key(text)} `)))
    return { sure: sure.map((x) => x.id), exact, word, maybe: sure.length ? [] : run(true, 0.76).slice(0, 12).map((x) => x.id) }
  }

  const idOf = (id: string) => alias.get(id) ?? id
  const byMbid = new Map(src.artists.filter((a) => artists.has(idOf(a.id))).map((a) => [a.mbid, idOf(a.id)]))

  // The faces of the first genres: a different artist each.
  const faces = new Map<string, Artist>()
  // Punk and "Russian rock" have few artists of their own in the catalogue but many under them:
  // they stand where the real number puts them, not at the bottom of the list.
  for (const g of genres.values()) if (g.en === 'punk music' || national(g.id)) g.count = Math.max(g.count, listOf(g.id).length)
  const order = [...genres.values()].sort((a, b) => b.count - a.count).map((g) => g.id)
  const used = new Set<string>()
  for (const g of order.slice(0, BIG)) {
    const free = listOf(g).filter((x) => !used.has(x) && artists.get(x)!.photo)
    const id = free.find((x) => artists.get(x)!.genres[0] === g) ?? free[0]
    if (!id) continue
    used.add(id)
    faces.set(g, artists.get(id)!)
  }
  /** An artist kept since an older catalogue. The MusicBrainz id stays the same
   *  from month to month, the other one may not. */
  const find = (id: string, mbid?: string): string | null => {
    const now = byMbid.get(mbid ?? id.replace(/^mb:/, '')) ?? idOf(id)
    return artists.has(now) ? now : null
  }
  /** The same for a genre, known by its English name if the id has changed. */
  const findGenre = (id: string, en: string): string | null => {
    const now = same.get(id) ?? src.genres.find((g) => g.en === en)?.id ?? id
    return genres.has(same.get(now) ?? now) ? same.get(now) ?? now : null
  }
  return { find, findGenre, artists, genres, order, byFame, idOf, listOf, listNear, near, around, similar, findGenres, findArtists, index, byMbid, faces }
}
export type Catalog = ReturnType<typeof buildCatalog>
