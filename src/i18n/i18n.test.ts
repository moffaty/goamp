import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ru } from './ru'

async function load(lang?: string, sys = 'en-US') {
  vi.resetModules()
  localStorage.clear()
  if (lang) localStorage.setItem('goamp:lang', lang)
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(sys)
  return import('./index')
}

describe('i18n', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('keeps English text as is', async () => {
    const { t } = await load('en')
    expect(t('Search')).toBe('Search')
  })

  it('translates to Russian and falls back to English for unknown text', async () => {
    const { t } = await load('ru')
    expect(t('Search')).toBe('Поиск')
    expect(t('Something new')).toBe('Something new')
  })

  it('fills placeholders', async () => {
    const { t } = await load('ru')
    expect(t('Update to {v}', { v: '0.2.0' })).toBe('Обновить до 0.2.0')
    const en = await load('en')
    expect(en.t('Added {n} tracks', { n: 3 })).toBe('Added 3 tracks')
  })

  it('follows the system language until the user picks one', async () => {
    expect((await load(undefined, 'ru-RU')).getLang()).toBe('ru')
    expect((await load(undefined, 'de-DE')).getLang()).toBe('en')
    expect((await load('en', 'ru-RU')).getLang()).toBe('en')
  })

  it('stores the chosen language', async () => {
    const { setLang, getLang } = await load('en')
    setLang('ru')
    expect(getLang()).toBe('ru')
    expect(localStorage.getItem('goamp:lang')).toBe('ru')
  })

  it('keeps every placeholder in the Russian text', () => {
    for (const [en, tr] of Object.entries(ru)) {
      const want = (en.match(/\{\w+\}/g) ?? []).sort()
      const got = (tr.match(/\{\w+\}/g) ?? []).sort()
      expect(got, en).toEqual(want)
    }
  })
})
