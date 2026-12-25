// Corrections by hand for what the open data gets wrong or lacks.

/** Wikidata lists these people as musicians; nobody expects them on a music wall. */
export const NOT_MUSIC = new Set(['Bhumibol Adulyadej', 'Clint Eastwood', 'Ryan Gosling', 'Johnny Depp', 'Robert Downey Jr.', 'Scarlett Johansson',
  'Charlotte Rampling', 'Priyanka Chopra', 'George Floyd', 'John Cena', 'Mark Wahlberg', 'Jada Pinkett Smith', 'Brittany Murphy', 'Asia Argento',
  'Jeff Hardy', 'Chris Jericho', 'Jerry Lewis', 'Debbie Reynolds', 'Gene Kelly', 'Corbin Bleu'])

/** Entries that are no genre a listener would pick. */
export const NOT_GENRE = new Set(['popular music', 'independent music', 'visa', 'romance', 'song', 'rapper', 'orchestra', 'modernism', 'art lyrique', 'concert band',
  'stage and screen', 'chopper', 'anti-racist music', 'National Socialist black metal', 'fusion music genre', 'art music', 'wind music'])

/** Russian-speaking artists without a country: their Cyrillic spelling is the real name. */
export const NATIVE = new Set(['Tantsy Minus', 'Torba na kruche', 'Bravo', 'Poslednie Tanki V Parizhe', 'Marseille (Russian band)', 'Moral Code X', 'Orgia Pravednikov',
  'Priklyucheniya Elektronikov', 'Neschastny Sluchai', 'Rada & Ternovnik', 'The Matrixx', 'KnyaZz', 'Otpetye Moshenniki', 'Kubikmaggi', 'Trubny Zov',
  'Kontora Kooka', 'Tcherniy Lukitch', 'Redkaya ptica', 'Russkaya pesnya', "Bozg'ya Korovka", 'Belyj den', 'Rychagy Mashin'])

/** Spellings people type that the data does not have. */
export const GENRE_ALIAS = {
  'punk music': ['панк', 'панк-рок', 'punk rock'], 'intelligent dance music': ['IDM', 'идм'], 'drum and bass': ['днб', 'DnB', 'драм энд бейс'],
  'contemporary R&B': ['рнб', 'RnB', 'ар-н-би'], 'K-pop': ['кей-поп', 'к-поп'], 'J-pop': ['джей-поп'], 'Russian hip-hop': ['русский рэп', 'русский хип-хоп'],
  'electronic dance music': ['EDM', 'едм'], 'heavy metal music': ['метал', 'металл', 'metal'], 'Russian pop': ['русская поп-музыка', 'русский поп'],
  'electronic music': ['электроника'],
}
export const ARTIST_ALIAS = {
  'The Beatles': ['Битлз', 'Битлс'], Queen: ['Квин'], 'Pink Floyd': ['Пинк Флойд'], 'Led Zeppelin': ['Лед Зеппелин'], 'AC/DC': ['Эйси Диси'], 'Björk': ['Бьорк'],
  'The Cure': ['Кьюр'], 'Deep Purple': ['Дип Пёрпл'], 'Depeche Mode': ['Депеш Мод'], 'Linkin Park': ['Линкин Парк'], 'Daft Punk': ['Дафт Панк'], Gorillaz: ['Гориллаз'],
  'The Prodigy': ['Продиджи'], 'Green Day': ['Грин Дэй'], 'The Doors': ['Дорз'], Slipknot: ['Слипнот'], Oasis: ['Оазис'], Blackpink: ['Блэкпинк'], BTS: ['БТС'],
  Coldplay: ['Колдплей'], 'Red Hot Chili Peppers': ['Ред Хот Чили Пепперс'], 'System of a Down': ['Систем оф э Даун'], 'Black Sabbath': ['Блэк Саббат'],
  'Iron Maiden': ['Айрон Мейден'], 'Massive Attack': ['Массив Аттак'], 'Imagine Dragons': ['Имэджин Драгонс'], 'Arctic Monkeys': ['Арктик Манкис'],
}
