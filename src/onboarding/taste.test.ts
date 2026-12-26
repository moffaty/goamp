import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MAX_SEEDS, loadTaste, preferFollowed, saveTaste, tasteSeeds, type FollowedArtist } from './taste'
import { parseReleases } from './releases'
import { alike, key, match, sound, soundsOf } from './text-match'

const artist = (name: string, names: string[] = []): FollowedArtist => ({ id: name, mbid: name, name, names })

beforeEach(() => localStorage.clear())

describe('taste', () => {
  it('survives a restart and broken storage', () => {
    saveTaste({ genres: [{ id: 'g', en: 'jazz' }], picks: ['a'], followed: [artist('Кино', ['Kino'])] })
    expect(loadTaste().followed[0].names).toEqual(['Kino'])
    localStorage.setItem('goamp:taste', '{oops')
    expect(loadTaste()).toEqual({ genres: [], picks: [], followed: [] })
  })

  it('starts the radio from artists, or from genres when nobody is followed', () => {
    const genres = [{ id: 'g', en: 'reggae music' }]
    expect(tasteSeeds({ genres, picks: [], followed: [] })).toEqual(['reggae'])
    const followed = Array.from({ length: 9 }, (_, i) => artist(`A${i}`))
    const seeds = tasteSeeds({ genres, picks: [], followed })
    expect(seeds).toHaveLength(MAX_SEEDS)
    expect(seeds.every((s) => /^A\d$/.test(s))).toBe(true)
  })

  it('moves followed artists up in the recommendations, under any spelling', () => {
    const recs = [{ artist: 'Other', score: 1 }, { artist: 'Third', score: 0.9 }, { artist: 'KINO', score: 0.8 }]
    expect(preferFollowed(recs, [artist('Кино', ['Kino'])]).map((r) => r.artist)).toEqual(['KINO', 'Other', 'Third'])
    expect(preferFollowed(recs, [])).toBe(recs)
  })
})

describe('search by sound', () => {
  it('sees one word in Russian and Latin letters', () => {
    expect(key('Виктор Цой')).toBe(key('Viktor Tsoi'))
    expect(sound('брейккор')).toBe(sound('breakcore').replace(/e$/, '')) // the silent "e" is left to the fuzzy part
  })
  it('puts an exact name over a part of a word and forgives typos', () => {
    const q = sound('BTS')
    expect(match(q, soundsOf(['BTS']), false, key('BTS'))).toBeGreaterThan(match(q, soundsOf(['Рябцев']), false, key('BTS')))
    expect(alike(sound('metalica'), sound('Metallica'))).toBe(1)
  })
})

describe('releases', () => {
  const raw = (over: object) => ({ release_name: 'A', release_date: '2026-12-01', artist_mbids: ['m1'], release_group_mbid: 'g', release_group_primary_type: 'Album', ...over })

  it('reads the list, newest first, each release once', () => {
    const list = parseReleases({ payload: { releases: [raw({}), raw({}), raw({ release_name: 'B', release_date: '2026-12-05', release_group_mbid: 'g2', caa_id: 7, caa_release_mbid: 'r' }), raw({ release_name: '' })] } })
    expect(list.map((r) => r.title)).toEqual(['B', 'A'])
    expect(list[0].cover).toBe('https://coverartarchive.org/release/r/7-250.jpg')
    expect(parseReleases(null)).toEqual([])
  })

  it('picks the followed artists here, and shows the last list without internet', async () => {
    vi.resetModules()
    const { releasesOf } = await import('./releases')
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
    await expect(releasesOf(['m1'], offline)).rejects.toThrow('Failed to fetch')
    const online = vi.fn(async (_url: string) => new Response(JSON.stringify({ payload: { releases: [raw({}), raw({ artist_mbids: ['m2'], release_group_mbid: 'x' })] } })))
    expect(await releasesOf(['m1'], online as unknown as typeof fetch)).toHaveLength(1)
    expect(String(online.mock.calls[0][0])).not.toContain('m1') // the service does not learn whom the user follows
    vi.resetModules()
    const later = await import('./releases')
    expect((await later.releasesOf(['m1'], offline)).map((r) => r.title)).toEqual(['A'])
  })
})
