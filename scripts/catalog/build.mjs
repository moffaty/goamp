// Step 2 of 3: makes catalog/catalog.json from what collect.mjs has gathered.
//
// Wikidata claims a lot of genres and some are plainly wrong, so listeners'
// votes from MusicBrainz confirm or refuse each one. The app orders artists
// inside a genre itself (src/onboarding/catalog-model.ts).
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { read } from './net.mjs'
import { ARTIST_ALIAS, GENRE_ALIAS, NATIVE, NOT_GENRE, NOT_MUSIC } from './fixes.mjs'

const OUT = process.argv[2] ?? 'catalog/catalog.json'
const claimed = read('genres'), types = read('genre-types'), links = read('genre-links'), parents = read('genre-parents')
const mbGenres = read('mb-genres'), listeners = read('listeners'), votes = read('votes'), byTracks = read('genres-by-tracks')
const names = read('names'), jobs = read('jobs'), chinese = new Set(read('c-pop'))
const countries = new Map(read('countries').map((c) => [c.c, c]))

const plain = (s) => (s ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
const key = (s) => plain(s).replace(/\bmusic\b/g, '').replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '')

// --- genres: one id for a genre both sides know ---
const claimedBy = new Map(claimed.map((g) => [g.g, g]))
const isMusic = new Set(types.filter((t) => /music|dance|song|hip.?hop|subgenre of/i.test(t.t) && !/film|television|literary/i.test(t.t)).map((t) => t.g))
const used = (id) => Number(claimedBy.get(id)?.c ?? 0)
const byName = new Map()
for (const g of claimed) if (g.en && isMusic.has(g.g) && used(g.g) > used(byName.get(key(g.en)))) byName.set(key(g.en), g.g)
const linked = new Map()
for (const l of links) linked.set(l.m, [...(linked.get(l.m) ?? []), l])
const genres = new Map() // id -> { id, en, ru }
const ofWikidata = new Map(), ofMusicBrainz = new Map()
for (const m of mbGenres) {
  const all = (linked.get(m.id) ?? []).sort((a, b) => used(b.g) - used(a.g))
  const link = all[0], same = byName.get(key(m.name))
  // The entry of the same name wins over a linked one with another name.
  const id = (link && same && key(link.en ?? link.mul) !== key(m.name) ? same : link?.g) ?? same ?? `mb:${m.id}`
  ofMusicBrainz.set(m.id, id)
  for (const l of all) if (l.g === id || !claimedBy.has(l.g)) ofWikidata.set(l.g, id)
  ofWikidata.set(id, id)
  const own = claimedBy.get(id)
  if (!genres.has(id)) genres.set(id, { id, en: own?.en ?? link?.en ?? link?.mul ?? m.name, ru: own?.ru ?? link?.ru ?? null })
}
const taken = new Map()
for (const g of genres.values()) if (!taken.has(key(g.en))) taken.set(key(g.en), g.id)
for (const g of claimed) {
  if (!g.en || !isMusic.has(g.g) || ofWikidata.has(g.g)) continue
  const same = taken.get(key(g.en)) ?? byName.get(key(g.en))
  const id = ofWikidata.get(same) ?? (genres.has(same) ? same : g.g)
  ofWikidata.set(g.g, id)
  if (!genres.has(id)) genres.set(id, { id, en: g.en, ru: g.ru ?? null })
}
const up = new Map()
for (const p of parents) {
  const child = ofWikidata.get(p.g), parent = ofWikidata.get(p.p)
  if (child && parent && child !== parent) up.set(child, (up.get(child) ?? new Set()).add(parent))
}
const genreNamed = (n) => [...genres.values()].find((g) => plain(g.en) === n)?.id
// Too wide to say that two genres have something in common.
const WIDE = new Set(['popular music', 'music', 'electronic music', 'rock music', 'pop music', 'electronic dance music', 'dance music', 'folk music',
  'classical music', 'vocal music', 'art music', 'traditional folk music'].map(genreNamed))
const lines = new Map()
/** The genre and everything it belongs to, four steps up. */
const line = (g) => {
  if (!lines.has(g)) {
    const all = new Set([g])
    let edge = [g]
    for (let i = 0; i < 4; i++) edge = edge.flatMap((x) => [...(up.get(x) ?? [])]).filter((x) => !all.has(x) && all.add(x))
    lines.set(g, all)
  }
  return lines.get(g)
}
const related = (a, b) => line(a).has(b) || line(b).has(a) || [...line(a)].some((x) => !WIDE.has(x) && line(b).has(x))

// --- artists: how sure we are of each genre, and how known they are ---
const MUSIC_JOB = /music|singer|composer|rapper|songwriter|guitar|pianist|DJ|disc jockey|drummer|vocal|instrument|conductor|record producer|violin|bass|saxoph|trumpet|bandleader|accordion|harpist|cellist|organist|beatmak|jazz|lyric/i
const mbByName = new Map(mbGenres.map((m) => [m.name, m.id]))
const countryByName = new Map([...countries.values()].map((c) => [c.en, c.c]))
const cpop = genreNamed('c-pop')
const isChina = (a) => /^(CN|TW|HK|MO)$/.test(a.home ?? countries.get(a.country)?.iso ?? '')
const people = []
for (const [mbid, raw] of Object.entries(read('artists'))) {
  const vote = votes[mbid]
  const a = { ...raw, mbid, listeners: listeners[mbid] ?? 0, sure: {} }
  const voted = {}
  let total = 0
  for (const [name, n, id] of vote.tags) {
    const g = id ? ofMusicBrainz.get(id) : ofWikidata.get(byName.get(key(name)))
    if (g) { voted[g] = (voted[g] ?? 0) + n; total += n }
  }
  const top = Math.max(0, ...Object.values(voted))
  for (const g of new Set(raw.genres.map((x) => ofWikidata.get(x)).filter(Boolean))) {
    if (voted[g]) a.sure[g] = Math.min(1, 0.3 + (0.8 * voted[g]) / top)
    else if (total < 2) a.sure[g] = 0.5 // nobody has voted: take Wikidata's word
    else if (total >= 8) { if (!WIDE.has(g) && Object.keys(voted).some((v) => line(v).has(g) && voted[v] >= top * 0.3)) a.sure[g] = 0.25 }
    else if (Object.keys(voted).some((v) => related(g, v))) a.sure[g] = 0.35
  }
  for (const g in voted) {
    if (a.sure[g] || !((voted[g] >= 2 && voted[g] >= top * 0.2) || voted[g] === top)) continue
    a.sure[g] = voted[g] === 1 ? (total > 3 ? 0.25 : 0.4) : 0.2 + ((0.8 * voted[g]) / top) * Math.min(1, 0.55 + total / 12)
  }
  for (const [name, n] of Object.entries(byTracks[mbid] ?? {})) {
    const g = ofMusicBrainz.get(mbByName.get(name))
    if (g && !a.sure[g]) a.sure[g] = n >= 3 ? 0.6 : 0.4
  }
  const work = (jobs[a.id] ?? []).filter((w) => w !== 'writer') // said of whole bands too
  // Singers from there with no genre written down: "C-pop" is the one thing to say of them.
  if (!Object.keys(a.sure).length && (chinese.has(a.id) || (isChina(a) && (a.home || work.some((w) => MUSIC_JOB.test(w)))))) a.sure[cpop] = 0.4
  // A DJ without any genre: this much is certain.
  if (!Object.keys(a.sure).length && work.some((w) => /disc jockey|^DJ/.test(w))) a.sure[genreNamed('electronic music')] = 0.4
  a.doubtful = work.length > 0 && !work.some((w) => MUSIC_JOB.test(w)) && total < 3
  a.country ??= countryByName.get(vote.area) ?? null
  // Few in China use ListenBrainz: there the number of articles says more.
  a.fame = (1 + a.listeners) ** 0.42 + a.links ** 0.75 * (isChina(a) ? 1.1 : 1 / 3)
  people.push(a)
}

const REGION = { EA: 'JP KR CN TW HK MO MN KP', SA: 'IN PK BD LK NP ID MY PH TH VN SG KH LA MM BN', ME: 'TR IR IQ IL PS SY LB JO SA AE EG MA DZ TN LY YE KW QA OM BH AF CY',
  EE: 'RU UA BY KZ GE AM AZ UZ KG TJ TM MD PL CZ SK HU RO BG RS HR SI BA MK ME AL XK LT LV EE', NA: 'US CA' }
function regionOf(id) {
  const c = countries.get(id)
  if (!c) return null
  if (/Soviet|Russian Empire|Yugoslavia|Czechoslov/.test(c.en)) return 'EE'
  if (/Qing|Republic of China/.test(c.en)) return 'EA'
  for (const [region, list] of Object.entries(REGION)) if (c.iso && list.split(' ').includes(c.iso)) return region
  const part = c.parts ?? ''
  return /North America|South America|Insular|Americas/.test(part) ? 'LA' : /Africa/.test(part) ? 'AF' : /Oceania/.test(part) ? 'OC' : /Europe/.test(part) ? 'WE' : null
}

// --- names ---
const CYRILLIC = /[а-яёіїєґ]/i
const READABLE = /[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]/u
const FOREIGN = /[^ʻʿʼ\p{Script=Latin}\p{Script=Cyrillic}\p{N}\p{P}\p{S}\p{Z}\p{M}]/u
/** "Цой, Виктор Робертович (певец)" -> "Виктор Цой" */
const tidy = (s) => s?.replace(/^([^,]+), (.+)$/, '$2 $1').replace(/\s*\([^)]*\)$/, '').replace(/^(\S+) \S+(?:вич|вна|ична) (\S+)$/i, '$1 $2')
for (const a of people) {
  const n = names[a.id] ?? {}, own = votes[a.mbid].name, c = countries.get(a.country)
  a.region = regionOf(a.country)
  const russian = (c && (/^(RU|UA|BY|KZ|KG)$/.test(c.iso ?? '') || /Soviet|Russian Empire/.test(c.en)))
    || Object.keys(a.sure).some((g) => a.sure[g] >= 0.3 && /russian|soviet/i.test(genres.get(g).en))
  const latin = [n.mul, n.en, n.ru].find((x) => x && READABLE.test(x)) ?? n.mul ?? n.en
  // The name the artist releases under, unless a listener here could not read it.
  const cyrillic = russian && CYRILLIC.test(n.ru ?? '') ? tidy(n.ru) : null
  if (cyrillic && !CYRILLIC.test(own ?? '')) a.name = cyrillic
  else if (own && (!FOREIGN.test(own) || /\p{Script=Latin}/u.test(own)) && !(CYRILLIC.test(own) && !russian && latin)) a.name = CYRILLIC.test(own) ? tidy(own) : own
  else a.name = cyrillic ?? latin ?? n.ru ?? null
  const others = [own, latin, n.en, tidy(n.ru), n.uk, ...(a.region === 'EA' ? [n.ja, n.ko, n.zh] : [])]
  if (NATIVE.has(a.name) && !a.country) { // no country written down: the Cyrillic spelling is the real name
    const real = others.find((x) => x && CYRILLIC.test(x))
    if (real) { others.push(a.name); a.name = real.replace(/ \([^)]*\)$/, ''); a.home = 'RU' }
  }
  a.alt = [...new Set([...others, ...(ARTIST_ALIAS[a.name] ?? [])])].filter((x) => x && x !== a.name)
}

// --- one entry per artist ---
people.sort((a, b) => b.fame - a.fame)
const ids = new Set(), namesakes = new Map()
let kept = people.filter((a) => {
  if (!a.name || NOT_MUSIC.has(a.name)) return false
  // One Wikidata entry may stand for two artists: the best known keeps it.
  if (ids.has(a.id)) a.id = `mb:${a.mbid}`
  ids.add(a.id)
  const k = plain(a.name).replace(/[^\p{L}\p{N}]/gu, '')
  if (!k || !a.country) return true
  const first = namesakes.get(`${k}|${a.country}`)
  if (first && Object.keys(a.sure).some((g) => first.sure[g])) { // the same artist twice
    for (const g in a.sure) first.sure[g] ??= a.sure[g] * 0.8
    return false
  }
  if (!first) namesakes.set(`${k}|${a.country}`, a)
  return true
})

// --- who is in: the best of every genre, the best of every region in it, and whoever is widely known ---
const rank = (a, g) => a.fame * a.sure[g] ** 1.3 * (a.doubtful ? 0.3 : 1)
const of = new Map()
for (const a of kept) for (const g in a.sure) if (!NOT_GENRE.has(genres.get(g).en)) of.set(g, [...(of.get(g) ?? []), a])
const chosen = new Set()
for (const [g, list] of of) {
  list.sort((x, y) => rank(y, g) - rank(x, g))
  const strong = list.filter((a) => a.sure[g] >= 0.3)
  if (strong.length < 4) { of.delete(g); continue }
  strong.slice(0, list.length > 1000 ? 160 : list.length > 150 ? 100 : 60).forEach((a) => chosen.add(a))
  const seen = {}
  for (const a of strong) if ((seen[a.region] = (seen[a.region] ?? 0) + 1) <= 8) chosen.add(a)
}
for (const a of kept) {
  if (a.doubtful) continue
  const far = a.region !== 'NA' && a.region !== 'WE'
  if (a.listeners >= 4000 || (a.links >= 35 && a.listeners >= 300) || (far && (a.listeners >= 700 || a.links >= 14)) || (isChina(a) && (a.listeners >= 60 || a.links >= 4))) chosen.add(a)
}
const nine = (a) => Object.keys(a.sure).filter((g) => of.has(g)).sort((x, y) => a.sure[y] - a.sure[x]).slice(0, 9)
kept = [...chosen].map((a) => ({ ...a, genres: nine(a) }))
const holders = new Map()
for (const a of kept) for (const g of a.genres) holders.set(g, (holders.get(g) ?? 0) + 1)
for (const a of kept) a.genres = a.genres.filter((g) => holders.get(g) >= 4)
kept = kept.filter((a) => a.genres.length)

// --- the file: one genre or artist per line, so that updates stay readable ---
const list = [...holders].filter(([, n]) => n >= 4).map(([g]) => ({ ...genres.get(g), count: of.get(g).length })).sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1))
const at = new Map(list.map((g, i) => [g.id, i]))
const genreRow = (g) => [g.id, g.en, g.ru, g.count, [...(up.get(g.id) ?? [])].filter((p) => at.has(p)).map((p) => at.get(p)), GENRE_ALIAS[g.en] ?? []]
/** Wikimedia keeps a file in a folder named after its hash: the app cannot work it out, so it goes first. */
const photo = (name) => createHash('md5').update(name.replace(/ /g, '_')).digest('hex').slice(0, 2) + name
const artistRow = (a) => [a.id.startsWith('mb:') ? 0 : a.id, a.mbid, a.name, a.alt, a.image ? photo(a.image) : 0, a.home ?? countries.get(a.country)?.iso ?? (/Soviet/.test(countries.get(a.country)?.en ?? '') ? 'SU' : 0),
  a.region ?? 0, a.genres.map((g) => at.get(g)), Number((a.fame * (a.doubtful ? 0.3 : 1)).toFixed(1))]
kept.sort((a, b) => b.fame - a.fame || (a.mbid < b.mbid ? -1 : 1))
const rows = (l) => l.map((r) => JSON.stringify(r)).join(',\n')
const text = `{"format":1,"made":"${read('started', { at: new Date().toISOString() }).at.slice(0, 10)}",\n"genres":[\n${rows(list.map(genreRow))}\n],\n"artists":[\n${rows(kept.map(artistRow))}\n]}\n`
writeFileSync(OUT, text)
console.log(`${list.length} genres, ${kept.length} artists, ${(text.length / 1e6).toFixed(1)} M characters`)
