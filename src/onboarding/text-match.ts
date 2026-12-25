/**
 * Finds a genre or an artist however the user spells it: in Russian or in
 * Latin letters, the way it sounds, or with a typo.
 */

/** Same key for "Виктор Цой" and "Viktor Tsoi". */
const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'iu', я: 'ia',
}
export const key = (s: string) =>
  s.toLowerCase().replace(/[а-яё]/g, (c) => CYR[c] ?? c).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ch/g, '\u0001').replace(/c/g, 'k').replace(/\u0001/g, 'ch').replace(/y/g, 'i').replace(/[^\p{L}\p{N} ]/gu, '').trim()

/** Rougher key: how a word sounds. "брейккор" and "breakcore", "синти" and "synth" come close. */
export const sound = (s: string) =>
  key(s).replace(/[^\p{L}\p{N}]/gu, '').replace(/ks/g, 'x').replace(/ph/g, 'f').replace(/kh/g, 'h').replace(/th/g, 't').replace(/rh/g, 'r')
    .replace(/dzh/g, 'j').replace(/ee/g, 'i').replace(/oo|ou|au/g, 'u').replace(/ea|ei|ai|ie/g, 'e').replace(/w/g, 'v').replace(/(.)\1+/g, '$1')

/** 1 = the same word, 0 = nothing in common (edit distance over length). */
export function alike(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return 1 - row[b.length] / Math.max(a.length, b.length, 1)
}
export interface Sounds { plain: string; whole: string; words: string[] }
export const soundsOf = (names: string[]): Sounds[] => names.map((n) => ({ plain: key(n), whole: sound(n), words: n.split(/[\s-]+/).map(sound) }))
/** 4 exact, 3 the start, 2 the start of a word, 1.5 the end ("кор") or, for a longer question, inside; below 1 only sounds alike. */
export function match(q: string, names: Sounds[], fuzzy: boolean, plain = ''): number {
  let best = 0
  for (const { plain: name, whole, words } of names) {
    let s = 0
    if (whole === q) s = 4
    else if (whole.startsWith(q)) s = 3
    else if (words.some((w) => w.startsWith(q))) s = 2
    else if (q.length > 2 && (whole.endsWith(q) || (q.length > 4 && whole.includes(q)))) s = 1.5
    else if (fuzzy && q.length > 3) s = Math.max(alike(q, whole), ...(words.length > 1 ? words.map((w) => (w.length > 3 ? alike(q, w) - 0.05 : 0)) : []))
    if (s >= 1 && name.startsWith(plain)) s += 0.6 // spelled the same, not only alike
    if (s > best) best = s
  }
  return best
}

