import { describe, it, expect, beforeEach } from 'vitest'
import { setLang } from './index'
import { moodName } from './moods'

describe('moodName', () => {
  beforeEach(() => setLang('ru'))

  it('translates the moods every install starts with, by id or by name', () => {
    expect(moodName('calm', 'Calm')).toBe('Спокойное')
    expect(moodName('<pinned>', 'Focus')).toBe('Фокус')
    expect(moodName('discovery')).toBe('Новое')
  })

  it('keeps a mood the user made as named', () => {
    expect(moodName('m-42', 'Late night')).toBe('Late night')
  })
})
