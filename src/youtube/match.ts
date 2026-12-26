/**
 * Telling whether a search result is the track that was looked for. A track
 * that is not on YouTube still gets results there, so length alone is not
 * enough: the artist and the title must be in the result as well.
 */
import type { YoutubeResult } from './youtube-service'

export interface Wanted {
  artist: string
  title: string
  /** seconds, 0 when unknown */
  duration: number
}

const LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

/** Lower case, no accents or apostrophes, Cyrillic in Latin letters: "Кино" meets "Kino". */
function plain(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[\p{M}'’`]/gu, '')
    .toLowerCase()
    .replace(/[а-я]/g, (c) => LATIN[c] ?? c)
}

const words = (s: string) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const joined = (s: string) => words(s).join('')

/** The title without "(feat. …)", "[Remastered]" and the like. */
function core(title: string): string {
  // "Song - From the film" and "Song From "Film"" lose the tail, "Letter from Home" does not.
  const cut = title.replace(/[([].*$/, '').replace(/\s[-–—]\s*from\b.*$/i, '').replace(/\sfrom\s+["“«'].*$/i, '').replace(/\s(feat|ft)\b\.?\s.*$/i, '').trim()
  return words(cut).length ? cut : title
}

/** Never the same recording, unless the original is one too. */
const OTHER = /\b(karaoke|minus|slowed|reverb|sped up|speed up|nightcore|remix|mashup|instrumental|8d|reaction|tutorial|kaver|cover|bass boosted)\b|カラオケ|노래방|伴奏/
/** The same song in another version: taken only when nothing better is there. */
const VERSION = /\b(live|acoustic|akustika|demo|stripped|session|kontsert|concert)\b/
const VIDEO = /\b(official video|official music video|music video|klip)\b/
const AUDIO = /\b(audio|lyrics?|visualizer)\b/

/** How well a result fits, or null when it is not the track. */
function fit(want: Wanted, r: YoutubeResult): number | null {
  const channel = joined(r.channel)
  const artists = want.artist.split(/,|&|;|\bfeat\b\.?|\bft\b\.?/i).map(joined).filter(Boolean)
  const own = artists.some((a) => channel.includes(a))
  if (artists.length && !own && !artists.some((a) => joined(r.title).includes(a))) return null

  // A title of signs only, like "???", has no words to compare.
  if (!words(want.title).length && !r.title.includes(want.title.trim())) return null
  const has = new Set(words(r.title))
  const compact = joined(r.title)
  // Short words only count as words: "i" is inside almost everything.
  if (!words(core(want.title)).every((w) => has.has(w) || (w.length > 3 && compact.includes(w)))) return null

  const wanted = words(want.title).join(' ')
  const given = words(r.title).join(' ')
  // The artist's own upload is the recording whatever it calls itself.
  if (OTHER.test(given) && !OTHER.test(wanted) && !own) return null
  if (OTHER.test(wanted) && !OTHER.test(given)) return null

  let score = own ? 3 : 0
  if (joined(want.title) && compact.includes(joined(want.title))) score += 1
  if (/ - topic$/i.test(r.channel)) score += 1
  if (VERSION.test(given) !== VERSION.test(wanted)) score -= 4
  if (OTHER.test(given) !== OTHER.test(wanted)) score -= 2
  if (VIDEO.test(given)) score -= 1
  if (AUDIO.test(given)) score += 1

  if (want.duration) {
    const off = Math.abs(r.duration - want.duration)
    if (!r.duration || off > Math.max(own ? 25 : 15, want.duration * (own ? 0.15 : 0.1))) return null
    score -= off / 5
  } else if (r.duration > 900) return null
  return score
}

/** The best result for a track; null when none is it: better left out than the wrong song. */
export function pickMatch(want: Wanted, results: YoutubeResult[]): YoutubeResult | null {
  let best: { r: YoutubeResult; score: number } | null = null
  for (const r of results) {
    const score = fit(want, r)
    if (score != null && (!best || score > best.score)) best = { r, score }
  }
  return best?.r ?? null
}
