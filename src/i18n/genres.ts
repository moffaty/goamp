import { getLang } from './index'

// Russian names for common genre tags. Tags come from track metadata in
// English and stay so inside GOAMP; only the label is translated.
const RU: Record<string, string> = {
  'alternative': 'Альтернатива', 'ambient': 'Эмбиент', 'blues': 'Блюз', 'chillout': 'Чилаут',
  'classical': 'Классика', 'country': 'Кантри', 'dance': 'Танцевальная', 'disco': 'Диско',
  'drum and bass': 'Драм-н-бейс', 'dubstep': 'Дабстеп', 'electronic': 'Электроника',
  'folk': 'Фолк', 'funk': 'Фанк', 'hip-hop': 'Хип-хоп', 'hip hop': 'Хип-хоп', 'house': 'Хаус',
  'indie': 'Инди', 'jazz': 'Джаз', 'lo-fi': 'Лоу-фай', 'lofi': 'Лоу-фай', 'metal': 'Метал',
  'pop': 'Поп', 'punk': 'Панк', 'r&b': 'R&B', 'rap': 'Рэп', 'reggae': 'Регги', 'rock': 'Рок',
  'soul': 'Соул', 'soundtrack': 'Саундтрек', 'techno': 'Техно', 'trance': 'Транс',
  'trip-hop': 'Трип-хоп', 'trip hop': 'Трип-хоп', 'world': 'Музыка мира',
}

/** The genre tag as shown to the user. */
export function genreName(tag: string): string {
  if (getLang() !== 'ru') return tag
  return RU[tag.trim().toLowerCase()] ?? tag
}
