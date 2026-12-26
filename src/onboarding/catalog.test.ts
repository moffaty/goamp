import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../catalog/catalog.json?url', () => ({ default: '/catalog.json' }))
const stored = vi.hoisted(() => ({ value: undefined as unknown }))
vi.mock('../lib/big-storage', () => ({
  getStored: vi.fn(async () => stored.value),
  putStored: vi.fn(async (_k: string, v: unknown) => { stored.value = v }),
}))

import { loadCatalog, refreshCatalog, unpack } from './catalog'
import { buildCatalog } from './catalog-model'

const small = (made: string) => ({
  format: 1, made,
  genres: [['Q1', 'rock music', 'рок', 50, [], []], ['Q2', 'grunge', 'гранж', 5, [0], ['grandzh']]],
  artists: [['Q9', 'm9', 'Nirvana', ['Нирвана'], 'abKurt Cobain.jpg', 'US', 'NA', [1, 0], 90], [0, 'm8', 'Кино', ['Kino'], 0, 'RU', 'EE', [0], 50]],
})
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
const DAY = 24 * 60 * 60 * 1000

beforeEach(() => { localStorage.clear(); stored.value = undefined })

describe('catalogue file', () => {
  it('reads the short rows', () => {
    const c = unpack(small('2026-12-01'))
    expect(c.genres[1].parents).toEqual(['Q1'])
    expect(c.artists[0].photo).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Kurt_Cobain.jpg/250px-Kurt_Cobain.jpg')
    expect(c.artists[1]).toMatchObject({ id: 'mb:m8', photo: null, genres: ['Q1'] })
    expect(() => unpack({ format: 2 })).toThrow('format')
  })

  it('takes the newer of the bundled and the fetched copy', async () => {
    vi.stubGlobal('fetch', answer(small('2026-12-01')))
    expect((await loadCatalog()).made).toBe('2026-12-01')
    stored.value = small('2027-01-01')
    expect((await loadCatalog()).made).toBe('2027-01-01')
    stored.value = { format: 99 }
    expect((await loadCatalog()).made).toBe('2026-12-01')
    vi.unstubAllGlobals()
  })

  it('asks for a new one once a week and never keeps a broken one', async () => {
    const now = 1_800_000_000_000
    const get = answer(small('2027-01-01'))
    expect(await refreshCatalog(now, get)).toBe(false) // just installed
    expect(await refreshCatalog(now + 6 * DAY, get)).toBe(false)
    expect(get).not.toHaveBeenCalled()
    expect(await refreshCatalog(now + 8 * DAY, get)).toBe(true)
    expect(stored.value).toMatchObject({ made: '2027-01-01' })
    expect(await refreshCatalog(now + 16 * DAY, answer({ format: 5 }))).toBe(false)
    expect(await refreshCatalog(now + 17 * DAY, answer('gone', 404))).toBe(false)
    expect(await refreshCatalog(now + 17.5 * DAY, answer(small('2027-02-01')))).toBe(false) // a failure waits a day
    expect(stored.value).toMatchObject({ made: '2027-01-01' })
  })
})

describe('the real catalogue', () => {
  const data = unpack(JSON.parse(readFileSync('catalog/catalog.json', 'utf8')))
  const ru = buildCatalog(data, 'ru')
  const genre = (en: string) => [...ru.genres.values()].find((g) => g.en === en)!.id
  const top = (en: string, n = 12) => ru.listOf(genre(en)).slice(0, n).map((id) => ru.artists.get(id)!.name)

  it('puts the main names of a genre first', () => {
    expect(top('Russian rock')).toEqual(expect.arrayContaining(['Кино', 'ДДТ']))
    expect(top('breakcore')).toContain('Venetian Snares')
    expect(top('mandopop')).toContain('Jay Chou')
  })

  it('finds genres and artists in both alphabets', () => {
    expect(ru.findGenres('брейккор').sure.concat(ru.findGenres('брейккор').maybe)).toContain(genre('breakcore'))
    const first = (q: string) => { const f = ru.findArtists(q); return ru.artists.get((f.sure[0] ?? f.maybe[0]))!.name }
    expect(first('битлз')).toBe('The Beatles')
    expect(first('metalica')).toBe('Metallica')
    expect(first('周杰倫')).toBe('Jay Chou')
  })

  it('names Russian artists in Latin letters in the English interface', () => {
    const en = buildCatalog(data, 'en')
    const id = ru.findArtists('Кино').sure[0]
    expect(ru.artists.get(id)!.name).toBe('Кино')
    expect(en.artists.get(id)!.name).toMatch(/^Kino/i)
  })

  it('shows similar artists of the same music', () => {
    const id = ru.findArtists('Metallica').sure[0]
    const like = ru.similar(id, 12, () => false).map((x) => ru.artists.get(x)!)
    expect(like).toHaveLength(12)
    expect(like.every((a) => a.genres.some((g) => /metal/i.test(ru.genres.get(g)!.en)))).toBe(true)
  })

  it('does not take a side genre for the main one', () => {
    const like = ru.similar(ru.findArtists('Venetian Snares').sure[0], 12, () => false).map((x) => ru.artists.get(x)!.name)
    expect(like.join()).not.toMatch(/orchestra/i)
  })

  it('walks through the close genres of a small genre without repeats', () => {
    const all = [...ru.around(genre('breakcore'))]
    expect(all.length).toBeGreaterThan(500)
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('a choice made with an older catalogue', () => {
  const cat = buildCatalog(unpack(small('2026-12-01')), 'en')
  it('is found again when ids have changed', () => {
    expect(cat.find('mb:m9')).toBe('Q9') // the artist has got a Wikidata entry since
    expect(cat.find('Q9', 'm8')).toBe('mb:m8') // the old id belongs to somebody else now
    expect(cat.find('Q404', 'nobody')).toBeNull()
    expect(cat.findGenre('mb-old', 'grunge')).toBe('Q2')
    expect(cat.findGenre('Q404', 'polka')).toBeNull()
  })
})
