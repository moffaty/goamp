// Step 1 of 3: asks the open services about genres and artists.
//
//   Wikidata      names, countries, photos, claimed genres, how genres relate
//   MusicBrainz   the list of genres; listeners' votes come through ListenBrainz
//   ListenBrainz  how many people listen to an artist, tracks tagged with rare genres
//
// About an hour from nothing. Answers stay in the cache folder (see net.mjs).
import { existsSync, readFileSync } from 'node:fs'
import { batch, begin, cached, chunks, json, pool, read, sleep, wikidata, write } from './net.mjs'

const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const ids = (list) => list.map((q) => `wd:${q}`).join(' ')
const label = (of, as, lang) => `OPTIONAL { ${of} rdfs:label ${as} FILTER(LANG(${as})="${lang}") }`
const step = (text) => console.log(`${text} (${Math.round(process.uptime() / 60)} min)`)

begin()

// --- genres ---
step('Genres')
const genres = await cached('genres', () => wikidata(`SELECT ?g ?en ?ru ?c WHERE {
  { SELECT ?g (COUNT(?a) AS ?c) WHERE { ?a wdt:P434 ?m; wdt:P136 ?g; wdt:P18 ?i } GROUP BY ?g HAVING(?c>3) }
  ${label('?g', '?en', 'en')} ${label('?g', '?ru', 'ru')} }`))
await cached('genre-types', () => wikidata(`SELECT DISTINCT ?g ?t WHERE { VALUES ?g { ${ids(genres.map((g) => g.g))} }
  ?g wdt:P31 ?type. ?type rdfs:label ?t FILTER(LANG(?t)="en") }`))
const links = await cached('genre-links', () => wikidata(`SELECT ?g ?m ?en ?mul ?ru WHERE { ?g wdt:P8052 ?m
  ${label('?g', '?en', 'en')} ${label('?g', '?mul', 'mul')} ${label('?g', '?ru', 'ru')} }`))
await cached('genre-parents', () => wikidata(`SELECT DISTINCT ?g ?p WHERE {
  VALUES ?g { ${ids([...new Set([...genres, ...links].map((g) => g.g))])} } ?g wdt:P279 ?p }`))
// Its server is often busy: asked early, waited for only when needed.
const mbGenresLater = cached('mb-genres', async () => {
  const all = []
  for (let offset = 0, total = 1; offset < total; offset += 100) {
    const page = await json(`https://musicbrainz.org/ws/2/genre/all?limit=100&offset=${offset}&fmt=json`, { tries: 40 })
    all.push(...page.genres.map((g) => ({ id: g.id, name: g.name })))
    total = page['genre-count']
    await sleep(1100)
  }
  if (all.length < 1000) throw new Error(`MusicBrainz: only ${all.length} genres`)
  return all
})
mbGenresLater.catch(() => {}) // reported where it is awaited

// --- artists in Wikidata ---
step('Artists')
const ABOUT = 'OPTIONAL { ?a wdt:P18 ?img } OPTIONAL { ?a wdt:P495 ?or } OPTIONAL { ?a wdt:P27 ?ci }'
const queries = []
// Known in many countries: articles in more than seven languages.
const TIERS = [[60, 999], [35, 60], [24, 35], [18, 24], [14, 18], [11, 14], [9, 11], [7, 9]]
for (const [from, to] of TIERS) {
  queries.push([`artists-${from}`, `SELECT ?a ?g ?mb ?l ?img ?or ?ci WHERE { ?a wdt:P434 ?mb; wikibase:sitelinks ?l; wdt:P136 ?g.
    FILTER(?l>${from} && ?l<=${to}) ${ABOUT} }`])
}
for (const [from, to] of [[19, 999], [11, 19], [7, 11]]) {
  queries.push([`artists-no-genre-${from}`, `SELECT ?a ?mb ?l ?img ?or ?ci WHERE { ?a wdt:P434 ?mb; wikibase:sitelinks ?l.
    FILTER(?l>${from} && ?l<=${to}) MINUS { ?a wdt:P136 ?g } ${ABOUT} }`])
}
// By genre, a big one alone, small ones together: everybody with a photo, and
// whoever has none but an article in a few languages.
let group = [], size = 0
const groups = []
for (const g of [...genres].sort((a, b) => b.c - a.c)) {
  if (size && (size + Number(g.c) > 1500 || group.length === 100)) { groups.push(group); group = []; size = 0 }
  group.push(g); size += Number(g.c)
}
if (group.length) groups.push(group)
const ofGenres = (list, photo) => `SELECT ?a ?g ?mb ${photo ? '?img ' : ''}?l ?or ?ci WHERE {
  VALUES ?g { ${ids(list.map((g) => g.g))} } ?a wdt:P136 ?g; wdt:P434 ?mb; ${photo ? 'wdt:P18 ?img; ' : ''}wikibase:sitelinks ?l.
  ${Number(list[0].c) > 1500 ? 'FILTER(?l>5)' : photo ? '' : 'FILTER(?l>1)'} ${photo ? '' : 'FILTER NOT EXISTS { ?a wdt:P18 ?i }'} OPTIONAL { ?a wdt:P495 ?or } OPTIONAL { ?a wdt:P27 ?ci } }`
// Wikidata cuts an answer short in the middle when it runs out of time: then by halves.
async function byHalves(list, photo) {
  if (list.length === 1) return wikidata(ofGenres(list, photo))
  try { return await wikidata(ofGenres(list, photo), 2) } catch (e) {
    console.log(`  ${list.length} genres are too many at once: ${e.message}`)
    const half = Math.ceil(list.length / 2)
    return [...await byHalves(list.slice(0, half), photo), ...await byHalves(list.slice(half), photo)]
  }
}
groups.forEach((list, i) => queries.push([`artists-genres-${i}`, () => byHalves(list, true)], [`artists-genres-no-photo-${i}`, () => byHalves(list, false)]))
// Countries whose stars few other languages write about. China and its
// neighbours are taken whole, with or without a genre: hardly anybody there
// uses ListenBrainz, so nothing else would bring them in.
const LANDS = { RU: 'Q159', SU: 'Q15180', UA: 'Q212', BY: 'Q184', KZ: 'Q232', JP: 'Q17', KR: 'Q884', IN: 'Q668', TR: 'Q43', BR: 'Q155', MX: 'Q96', NG: 'Q1033', PL: 'Q36' }
for (const [name, q] of Object.entries(LANDS)) for (const p of ['P27', 'P495']) {
  queries.push([`artists-${name}-${p}`, `SELECT ?a ?g ?mb ?l ?img ("${q}" AS ?or) WHERE { ?a wdt:${p} wd:${q}; wdt:P434 ?mb; wdt:P136 ?g; wikibase:sitelinks ?l.
    ${['JP', 'BR', 'IN'].includes(name) ? 'FILTER(?l>1)' : ''} OPTIONAL { ?a wdt:P18 ?img } }`])
}
const CHINA = { CN: 'Q148', TW: 'Q865', HK: 'Q8646', MO: 'Q14773' }
for (const [name, q] of Object.entries(CHINA)) for (const p of ['P27', 'P495', 'P740']) {
  // Formed there: by the country of the city, or by the region it lies in for Hong Kong and Macau.
  const path = p !== 'P740' ? p : /CN|TW/.test(name) ? 'P740/wdt:P17' : 'P740/wdt:P131*'
  queries.push([`artists-${name}-${p}`, `SELECT ?a ?g ?mb ?l ?img ("${q}" AS ?or) WHERE { ?a wdt:${path} wd:${q}; wdt:P434 ?mb; wikibase:sitelinks ?l.
    OPTIONAL { ?a wdt:P136 ?g } OPTIONAL { ?a wdt:P18 ?img } }`])
}
const artists = new Map()
async function add(name, query) {
  for (const r of await cached(name, typeof query === 'function' ? query : () => wikidata(query))) {
    if (!MBID.test(r.mb)) continue
    let a = artists.get(r.mb)
    if (!a) artists.set(r.mb, (a = { id: r.a, links: 0, image: null, country: null, genres: [] }))
    if (Number(r.l) > a.links) { a.links = Number(r.l); a.id = r.a }
    const image = r.img && decodeURIComponent(r.img.split('FilePath/')[1] ?? '')
    if (!a.image && /\.(jpe?g|png)$/i.test(image ?? '')) a.image = image
    const country = r.or ?? r.ci
    if (!a.country && /^Q\d+$/.test(country ?? '')) a.country = country
    if (r.g && !a.genres.includes(r.g)) a.genres.push(r.g)
  }
}
await pool(queries, 3, ([name, query]) => add(name, query))
// Whoever is in the catalogue now is looked at again, so that nobody drops out
// only because no query happened to bring them this time.
const OLD = 'catalog/catalog.json'
const before = existsSync(OLD) ? JSON.parse(readFileSync(OLD, 'utf8')).artists : []
const old = before.filter(([, mbid]) => !artists.has(mbid))
await pool(chunks(old.map(([id]) => id).filter(Boolean), 500).map((part, i) => [part, i]), 3, ([part, i]) => add(`artists-before-${i}`,
  `SELECT ?a ?g ?mb ?l ?img ?or ?ci WHERE { VALUES ?a { ${ids(part)} } ?a wdt:P434 ?mb; wikibase:sitelinks ?l. OPTIONAL { ?a wdt:P136 ?g } ${ABOUT} }`))
for (const [id, mbid] of old) if (!id && !artists.has(mbid)) artists.set(mbid, { id: `mb:${mbid}`, links: 0, image: null, country: null, genres: [] })
// Where Wikidata does not say it, the catalogue remembers where they are from;
// a star of Hong Kong or Taiwan born elsewhere stays one of theirs.
for (const [, mbid, , , , home] of before) { const a = artists.get(mbid); if (home && a && (!a.country || CHINA[home])) a.home = home }
// Singers and groups from there with no genre written down: "C-pop" is the one thing to say of them.
await cached('c-pop', async () => (await wikidata(`SELECT DISTINCT ?a WHERE { VALUES ?c { ${ids(Object.values(CHINA))} }
  { ?a wdt:P27 ?c; wdt:P106 wd:Q177220 } UNION { ?a wdt:P495 ?c; wdt:P31 ?k. VALUES ?k { wd:Q215380 wd:Q216337 wd:Q641066 wd:Q9212979 wd:Q2088357 } }
  ?a wdt:P434 ?m. MINUS { ?a wdt:P136 ?g } }`)).map((r) => r.a))
const lands = [...new Set([...artists.values()].map((a) => a.country).filter(Boolean))]
await cached('countries', () => wikidata(`SELECT ?c ?en (GROUP_CONCAT(DISTINCT ?part;separator=",") AS ?parts) (SAMPLE(?code) AS ?iso) WHERE {
  VALUES ?c { ${ids(lands)} } ?c rdfs:label ?en FILTER(LANG(?en)="en")
  OPTIONAL { ?c wdt:P30 ?p. ?p rdfs:label ?part FILTER(LANG(?part)="en") } OPTIONAL { ?c wdt:P297 ?code } } GROUP BY ?c ?en`))

// --- how many people listen ---
const listeners = read('listeners', {})
async function countListeners(mbids) {
  const todo = mbids.filter((m) => !(m in listeners))
  for (const part of chunks(todo, 900)) {
    const answer = await batch(part, (some) => json('https://api.listenbrainz.org/1/popularity/artist', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artist_mbids: some }) }))
    for (const m of part) listeners[m] = 0
    for (const x of answer) listeners[x.artist_mbid] = x.total_user_count ?? 0
    write('listeners', listeners)
    await sleep(3000)
  }
}
step(`Listeners of ${artists.size} artists`)
await countListeners([...artists.keys()])

// --- votes for genres ---
const votes = read('votes', {}) // mbid -> { name, area, tags: [[name, votes, genre id or 0]] }, null when unknown
async function collectVotes(mbids) {
  const todo = mbids.filter((m) => !(m in votes))
  let n = 0
  for (const part of chunks(todo, 100)) {
    const answer = await batch(part, (some) => json(`https://api.listenbrainz.org/1/metadata/artist/?inc=tag&artist_mbids=${some.join(',')}`))
    for (const m of part) votes[m] = null
    for (const a of answer) {
      votes[a.artist_mbid] = { name: a.name, area: a.area ?? null,
        tags: (a.tag?.artist ?? []).filter((t) => t.count > 0).map((t) => [t.tag, t.count, t.genre_mbid ?? 0]) }
    }
    if (++n % 20 === 0) write('votes', votes)
    await sleep(1500)
  }
  write('votes', votes)
}
const HOME = new Set(Object.values(CHINA))
const known = [...artists].filter(([m, a]) => listeners[m] >= 600 || a.links >= 12 || ((HOME.has(a.country) || CHINA[a.home]) && (listeners[m] >= 60 || a.links >= 4)))
  .map(([m]) => m).sort((a, b) => listeners[b] - listeners[a])
step(`Votes for ${known.length} artists`)
await collectVotes(known)

// --- artists of new and rare genres: whoever recorded the tracks tagged with them ---
const mbGenres = await mbGenresLater
const count = new Map()
for (const v of Object.values(votes)) for (const [, , g] of v?.tags ?? []) if (g) count.set(g, (count.get(g) ?? 0) + 1)
const LIVING = /core$|wave|step|phonk|house|techno|drill|funk|punk|\brap\b|hip.?hop|trance|trap|bass|jungle|garage|hexd|gaze|grime|hardstyle|gabber|metal|ambient|breaks|jersey|bounce|plugg|[- ]pop$|glitch|electro|industrial|rock|grind|hyper|digi|sigil|juke|footwork|amapiano|gqom|baile/
const rare = mbGenres.filter((g) => (count.get(g.id) ?? 0) < 25 && LIVING.test(g.name))
step(`Tracks of ${rare.length} rare genres`)
const tagged = read('tagged-tracks', {})
let asked = 0
for (const g of rare) {
  if (g.name in tagged) continue
  const tracks = await json(`https://api.listenbrainz.org/1/lb-radio/tags?tag=${encodeURIComponent(g.name)}&pop_begin=0&pop_end=100&count=60`)
  tagged[g.name] = (tracks ?? []).map((t) => t.recording_mbid)
  if (++asked % 20 === 0) write('tagged-tracks', tagged)
  await sleep(1200)
}
write('tagged-tracks', tagged)
const authors = read('track-artists', {})
for (const part of chunks([...new Set(Object.values(tagged).flat())].filter((t) => !(t in authors)), 500)) {
  const answer = await json('https://api.listenbrainz.org/1/metadata/recording/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recording_mbids: part, inc: 'artist' }) })
  for (const t of part) authors[t] = answer?.[t]?.artist?.artists?.[0]?.artist_mbid ?? 0
  write('track-artists', authors)
  await sleep(1500)
}
const VARIOUS = '89ad4ac3-39f7-470e-963a-56509c546377'
const byTracks = {} // artist -> genre -> tagged tracks
for (const [genre, tracks] of Object.entries(tagged)) for (const t of tracks) {
  const a = authors[t]
  if (a && a !== VARIOUS) { byTracks[a] ??= {}; byTracks[a][genre] = (byTracks[a][genre] ?? 0) + 1 }
}
write('genres-by-tracks', byTracks)
const fresh = Object.keys(byTracks)
for (const m of fresh) if (!artists.has(m)) artists.set(m, { id: `mb:${m}`, links: 0, image: null, country: null, genres: [] })
step(`${fresh.length} artists by their tracks`)
await countListeners(fresh)
await collectVotes(fresh)
write('artists', Object.fromEntries([...artists].filter(([m]) => votes[m])))

// --- names, and what people do for a living ---
const named = [...new Set([...artists].filter(([m, a]) => votes[m] && a.id.startsWith('Q')).map(([, a]) => a.id))]
step(`Names of ${named.length} artists`)
const names = read('names', {})
await pool(chunks(named.filter((q) => !(q in names)), 700), 3, async (part) => {
  const rows = await wikidata(`SELECT ?a ?n (LANG(?n) AS ?l) WHERE { VALUES ?a { ${ids(part)} } ?a rdfs:label ?n
    FILTER(LANG(?n) IN ("mul","en","ru","ja","ko","zh","uk")) }`)
  for (const q of part) names[q] = {}
  for (const r of rows) names[r.a][r.l] = r.n
  write('names', names)
})
// Only those the votes say nothing about: an actor who once sang is no musician.
const unsure = [...new Set([...artists].filter(([m, a]) => votes[m] && a.id.startsWith('Q') && votes[m].tags.reduce((n, t) => n + t[1], 0) < 3).map(([, a]) => a.id))]
const jobs = read('jobs', {})
await pool(chunks(unsure.filter((q) => !(q in jobs)), 700), 3, async (part) => {
  const rows = await wikidata(`SELECT ?a ?n WHERE { VALUES ?a { ${ids(part)} } ?a wdt:P106 ?o. ?o rdfs:label ?n FILTER(LANG(?n)="en") }`)
  for (const q of part) jobs[q] = []
  for (const r of rows) jobs[r.a].push(r.n)
  write('jobs', jobs)
})
step('Collected')
