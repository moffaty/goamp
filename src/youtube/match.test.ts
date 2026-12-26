import { describe, it, expect } from 'vitest'
import { pickMatch } from './match'
import type { YoutubeResult } from './youtube-service'

const r = (channel: string, title: string, duration: number): YoutubeResult =>
  ({ id: `${channel}: ${title}`, channel, title, duration, thumbnail: '', source: 'youtube', webpage_url: '', genre: '' })
const pick = (artist: string, title: string, duration: number, results: YoutubeResult[]) =>
  pickMatch({ artist, title, duration }, results)?.id ?? null

// The results are what YouTube and SoundCloud really answered.
describe('matching a track with search results', () => {
  it('leaves out another song of the same artist and a film', () => {
    expect(pick('Дурной Вкус', 'Северный чайник', 185, [r('Глеб Зуев', 'Дурной Вкус - Пластинки (Acoustic Live Version)', 174)])).toBeNull()
    expect(pick('ЩЕНКИ', 'Квитанция за воздух', 0, [r('Movie Lab', 'КАЖДОМУ ИЗ СЕМЕРЫХ ЩЕНЯТ ВЫПАЛА СВОЯ СУДЬБА! Семейное Кино', 13013)])).toBeNull()
  })

  it('drops the film from a title, but not a "from" of its own', () => {
    expect(pick('Ryan Gosling', 'A Lovely Night From "La La Land" Soundtrack', 236, [
      r('Ryan Gosling - Topic', 'A Lovely Night', 236),
    ])).toContain('A Lovely Night')
    expect(pick('Pat Metheny', 'Letter from Home', 153, [r('Pat Metheny - Topic', 'Letter', 153)])).toBeNull()
  })

  it('prefers the sound to the video', () => {
    expect(pick('Adele', 'Chasing Pavements', 210, [
      r('Adele', 'Adele - Chasing Pavements (Official Music Video)', 221),
      r('MooSic', 'Adele - Chasing Pavements (Lyrics)', 207),
      r('Adele - Topic', 'Adele - Chasing Pavements', 211),
    ])).toBe('Adele - Topic: Adele - Chasing Pavements')
    expect(pick('Troye Sivan', 'TALK ME DOWN', 237, [
      r('Troye Sivan', 'Troye Sivan - TALK ME DOWN (Blue Neighbourhood 3/3)', 257),
      r('MarquesVEVO', 'Troye Sivan - TALK ME DOWN (Audio)', 238),
    ])).toContain('(Audio)')
  })

  it('takes the artist\'s own upload, a cover of theirs too', () => {
    expect(pick('maruwhat', 'rises the moon', 170, [
      r('maruwhat', 'rises the moon - liana flores // cover', 191),
      r('☾LustFul☾', 'Rises the moon maruwhat cover [lryics]', 171),
      r('liana flores', 'liana flores - rises the moon (official music video)', 163),
    ])).toContain('maruwhat: ')
  })

  it('leaves out remixes, karaoke and slowed copies', () => {
    expect(pick('Halsey', "I'm Not Mad", 173, [r('ROBOKINGZ', 'Halsey - Im Not Mad (ROBOFLIP remix)', 181)])).toBeNull()
    expect(pick('John Lennon', 'Beautiful Boy (Darling Boy) Ultimate Mix', 241, [r('x', 'John Lennon Beautiful Boy karaoke', 240)])).toBeNull()
    expect(pick('Дурной Вкус', 'думаешь ты', 176, [r('x', 'Дурной Вкус - Думаешь Ты (slowed and reverb)', 176)])).toBeNull()
    expect(pick('John Lennon', 'Beautiful Boy (Darling Boy)', 241, [r('歌っちゃ王', 'Beautiful Boy (Darling Boy)(カラオケ)[原曲歌手:John Lennon］', 233)])).toBeNull()
    expect(pick('Кино', 'Группа крови', 280, [r('x', 'Кино - Группа крови (караоке)', 280)])).toBeNull()
  })

  it('finds an acoustic version when that is the track', () => {
    expect(pick('Panic! At The Disco', 'new perspective (acoustic)', 259, [
      r('Panic! At The Disco', 'Panic! At The Disco - New Perspective', 255),
      r('x1039phoenix', 'Panic! At The Disco - "New Perspective" ACOUSTIC (High Quality)', 260),
    ])).toContain('ACOUSTIC')
  })

  it('reads Cyrillic and Latin spellings as one', () => {
    expect(pick('Кино', 'Пачка сигарет', 268, [r('Kino', 'Pachka sigaret', 268)])).not.toBeNull()
  })

  it('without a length takes a song, not an hour of it', () => {
    expect(pick('AJR', 'Weak', 0, [r('Loops', 'AJR - Weak 1 hour', 3600), r('AJR', 'AJR - Weak (Official Video)', 228)])).toContain('Official Video')
  })
})
