// UI language. The English text in the code is the key; other languages
// map it to their own text, and anything missing stays in English.
import { ru } from './ru'

export type Lang = 'en' | 'ru'
export const LANGS: { id: Lang; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'ru', name: 'Русский' },
]

const KEY = 'goamp:lang'
const dicts: Record<Lang, Record<string, string>> = { en: {}, ru }

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'en' || saved === 'ru') return saved
  } catch { /* no storage */ }
  const sys = typeof navigator !== 'undefined' ? navigator.language || '' : ''
  return sys.toLowerCase().startsWith('ru') ? 'ru' : 'en'
}

let lang: Lang = detect()

export function getLang(): Lang {
  return lang
}

/** Store the language; the caller reloads the window so every panel is rebuilt. */
export function setLang(next: Lang): void {
  lang = next
  try { localStorage.setItem(KEY, next) } catch { /* no storage */ }
}

/** The text for the current language, with {name} placeholders filled in. */
export function t(text: string, vars?: Record<string, string | number>): string {
  let out = dicts[lang][text] ?? text
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v))
  return out
}
