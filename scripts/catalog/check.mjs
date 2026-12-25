// Step 3 of 3: fails when the catalogue contradicts itself or has lost people
// everybody knows. `--against old.json` also prints what changed since.
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const at = args.indexOf('--against')
const OLD = at < 0 ? null : args.splice(at, 2)[1]
if (at >= 0 && !OLD) throw new Error('--against needs a file')
const FILE = args[0] ?? 'catalog/catalog.json'
console.log(`Checking ${FILE}`)
const open = (file) => {
  const c = JSON.parse(readFileSync(file, 'utf8'))
  const genres = c.genres.map(([id, en, ru, count, up]) => ({ id, en, ru, count, up }))
  const artists = c.artists.map(([id, mbid, name, alt, photo, country, region, g, fame]) => ({ id: id || `mb:${mbid}`, mbid, name, alt, photo, country, region, genres: g, fame }))
  return { ...c, genres, artists }
}
const { genres, artists, format } = open(FILE)
const plain = (s) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '')
const byName = new Map()
for (const a of artists) for (const n of new Set([a.name, ...a.alt].map(plain))) byName.set(n, [...(byName.get(n) ?? []), a])
const named = (n) => byName.get(plain(n)) ?? []
const genreNames = (a) => a.genres.map((g) => genres[g].en.replace(/ music$/, ''))

let failed = 0
function check(what, wrong, allowed = 0) {
  const ok = wrong.length <= allowed
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${wrong.length ? `: ${wrong.length} (${wrong.slice(0, 12).join(', ')})` : ''}`)
}
const twice = (list) => [...new Set(list.filter((x, i) => list.indexOf(x) !== i))]

check('format the app reads', format === 1 ? [] : [String(format)])
check('enough genres and artists', genres.length >= 1000 && artists.length >= 25000 ? [] : [`${genres.length} genres, ${artists.length} artists`])
const KNOWN = `Radiohead|Madonna|Beyoncé|Drake|Billie Eilish|Ariana Grande|Taylor Swift|Rihanna|Lady Gaga|The Weeknd|Dua Lipa|Vampire Weekend|Queen|The Beatles|Nirvana|Metallica|Kendrick Lamar|2Pac|Eminem|Kanye West|Daft Punk|Aphex Twin|Burial|Skrillex|Igorrr|Machine Girl|Venetian Snares|Баста|Агата Кристи|Сектор Газа|Михаил Круг|Макс Корж|Кровосток|Кино|ДДТ|Земфира|Король и Шут|Би-2|Сплин|Мумий Тролль|Oxxxymiron|Скриптонит|Noize MC|Монеточка|Молчат Дома|IC3PEAK|Алла Пугачёва|Виктор Цой|Океан Ельзи|BTS|Blackpink|TWICE|Stray Kids|NewJeans|周杰倫|王菲|鄧紫棋|薛之謙|崔健|椎名林檎|宇多田ヒカル|YOASOBI|RADWIMPS|BABYMETAL|A. R. Rahman|Arijit Singh|Lata Mangeshkar|Tarkan|Barış Manço|Fairuz|Umm Kulthum|Amr Diab|Fela Kuti|Burna Boy|Tinariwen|Bad Bunny|Shakira|Anitta|Caetano Veloso|Astor Piazzolla|Bob Marley|Rammstein|Stromae|Édith Piaf|Måneskin|ABBA|Björk|Tame Impala|Nick Cave & the Bad Seeds`.split('|')
check('known artists are there', KNOWN.filter((n) => !named(n).length), 2)
check('no foreign genres', [['Тимати', 'breakcore'], ['Ed Sheeran', 'hip-hop'], ['U2', 'punk rock'], ['Linkin Park', 'jazz'], ['Amy Winehouse', 'reggae']]
  .filter(([n, g]) => named(n).some((a) => genreNames(a).includes(g))).map((x) => x.join(' in ')))
check('own genres are there', [['Кино', 'post-punk'], ['Venetian Snares', 'breakcore'], ['BTS', 'K-pop'], ['Bob Marley', 'reggae'], ['Metallica', 'thrash metal'], ['Oasis', 'Britpop'],
  ['Miles Davis', 'jazz'], ['Burial', 'dubstep'], ['Slipknot', 'nu metal'], ['Земфира', 'rock'], ['Jay Chou', 'mandopop']]
  .filter(([n, g]) => !named(n).some((a) => genreNames(a).includes(g))).map((x) => x.join(' not in ')))
check('genres of an artist exist', artists.filter((a) => !a.genres.length || a.genres.some((g) => !genres[g])).map((a) => a.name))
const size = new Map()
for (const a of artists) for (const g of a.genres) size.set(g, (size.get(g) ?? 0) + 1)
check('no empty genres', genres.filter((_, i) => (size.get(i) ?? 0) < 4).map((g) => g.en))
check('no genre twice', twice(genres.map((g) => plain(g.en))))
check('no artist twice', twice(artists.map((a) => a.mbid)))
check('ids are unique', twice(artists.map((a) => a.id)))
check('names can be read', artists.filter((a) => !/[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]/u.test(a.name) || /^Q\d+$/.test(a.name)).map((a) => a.name), 40)
const share = (test) => artists.filter(test).length
check('all parts of the world', [['EA', 2000], ['EE', 2000], ['LA', 1000], ['SA', 300], ['ME', 300], ['AF', 200]].filter(([r, n]) => share((a) => a.region === r) < n).map(([r]) => r))
check('China and Taiwan', share((a) => /^(CN|TW|HK|MO)$/.test(a.country)) >= 800 ? [] : [String(share((a) => /^(CN|TW|HK|MO)$/.test(a.country)))])
console.log(`     ${genres.length} genres, ${artists.length} artists, without a photo ${share((a) => !a.photo)}, genres without a Russian name ${genres.filter((g) => !g.ru).length}`)

if (OLD) {
  const old = open(OLD)
  const diff = (a, b, k, n) => { const had = new Set(a.map(k)); return b.filter((x) => !had.has(k(x))).map(n) }
  const say = (what, l) => console.log(`${what}: ${l.length}${l.length ? ` (${l.slice(0, 40).join(', ')}${l.length > 40 ? ', …' : ''})` : ''}`)
  console.log(`\nSince ${old.made}:`)
  say('New genres', diff(old.genres, genres, (g) => g.id, (g) => g.en))
  say('Gone genres', diff(genres, old.genres, (g) => g.id, (g) => g.en))
  say('New artists', diff(old.artists, artists, (a) => a.mbid, (a) => a.name))
  const gone = diff(artists, old.artists, (a) => a.mbid, (a) => a.name)
  say('Gone artists', gone)
  check('most artists stay', gone.length > old.artists.length * 0.1 ? [`${gone.length} gone`] : [])
}
console.log(failed ? `\n${failed} failed` : '\nAll good')
process.exit(failed ? 1 : 0)
