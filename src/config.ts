import type { CategoryId } from './api.ts'

/**
 * What the catalog offers: its categories, and the lists it is built for. Everything here is
 * generic: no site is named, sites only come from popularity lists and what they publish.
 */

export type Category = {
  id: CategoryId
  /** What belongs here, as the classifier reads it. */
  about: string
  /** The name shown, by language. English is the fallback. */
  names: { en: string; [language: string]: string }
}

/** Fixed, so that every language shows the same shelves. Order is the order shown. */
export const CATEGORIES: Category[] = [
  {
    id: 'news',
    about: 'general news and current affairs, national or world, politics, general-interest magazines and portals',
    names: {
      en: 'News',
      fr: 'Actualité',
      de: 'Nachrichten',
      es: 'Actualidad',
      it: 'Attualità',
      pt: 'Notícias',
      ar: 'أخبار',
      ja: 'ニュース',
      ko: '뉴스',
      'zh-Hans': '新闻',
    },
  },
  {
    id: 'local',
    about: 'regional, departmental or city newspapers and news sites, even when they also carry national news',
    names: {
      en: 'Local news',
      fr: 'Actualité locale',
      de: 'Regionales',
      es: 'Noticias locales',
      it: 'Notizie locali',
      pt: 'Notícias locais',
      ar: 'أخبار محلية',
      ja: '地域ニュース',
      ko: '지역 뉴스',
      'zh-Hans': '本地新闻',
    },
  },
  {
    id: 'business',
    about: 'economy, business, finance, markets, personal finance, work and careers',
    names: {
      en: 'Business',
      fr: 'Économie',
      de: 'Wirtschaft',
      es: 'Economía',
      it: 'Economia',
      pt: 'Economia',
      ar: 'اقتصاد',
      ja: '経済',
      ko: '경제',
      'zh-Hans': '财经',
    },
  },
  {
    id: 'marketing',
    about: 'marketing, communication, advertising, the media industry, SEO, social media',
    names: {
      en: 'Marketing',
      fr: 'Marketing et communication',
      de: 'Marketing',
      es: 'Marketing',
      it: 'Marketing',
      pt: 'Marketing',
      ar: 'تسويق',
      ja: 'マーケティング',
      ko: '마케팅',
      'zh-Hans': '营销',
    },
  },
  {
    id: 'tech',
    about: 'consumer technology, smartphones, computers, internet, telecoms',
    names: {
      en: 'Tech',
      fr: 'High-tech',
      de: 'Technik',
      es: 'Tecnología',
      it: 'Tecnologia',
      pt: 'Tecnologia',
      ar: 'تقنية',
      ja: 'テクノロジー',
      ko: '테크',
      'zh-Hans': '科技',
    },
  },
  {
    id: 'dev',
    about: 'software development, programming, web development, open source, IT administration',
    names: {
      en: 'Programming',
      fr: 'Programmation',
      de: 'Programmierung',
      es: 'Programación',
      it: 'Programmazione',
      pt: 'Programação',
      ar: 'برمجة',
      ja: 'プログラミング',
      ko: '프로그래밍',
      'zh-Hans': '编程',
    },
  },
  {
    id: 'security',
    about: 'cybersecurity, privacy, hacking, IT security news',
    names: {
      en: 'Cybersecurity',
      fr: 'Cybersécurité',
      de: 'Cybersicherheit',
      es: 'Ciberseguridad',
      it: 'Cybersicurezza',
      pt: 'Cibersegurança',
      ar: 'أمن سيبراني',
      ja: 'サイバーセキュリティ',
      ko: '사이버 보안',
      'zh-Hans': '网络安全',
    },
  },
  {
    id: 'design',
    about: 'graphic design, UI and UX design, typography, architecture',
    names: {
      en: 'Design',
      fr: 'Design',
      de: 'Design',
      es: 'Diseño',
      it: 'Design',
      pt: 'Design',
      ar: 'تصميم',
      ja: 'デザイン',
      ko: '디자인',
      'zh-Hans': '设计',
    },
  },
  {
    id: 'science',
    about: 'science, space, research, medicine research',
    names: {
      en: 'Science',
      fr: 'Sciences',
      de: 'Wissenschaft',
      es: 'Ciencia',
      it: 'Scienza',
      pt: 'Ciência',
      ar: 'علوم',
      ja: '科学',
      ko: '과학',
      'zh-Hans': '科学',
    },
  },
  {
    id: 'health',
    about: 'health, wellness, fitness, psychology',
    names: {
      en: 'Health',
      fr: 'Santé',
      de: 'Gesundheit',
      es: 'Salud',
      it: 'Salute',
      pt: 'Saúde',
      ar: 'صحة',
      ja: '健康',
      ko: '건강',
      'zh-Hans': '健康',
    },
  },
  {
    id: 'sports',
    about: 'sports of any kind, including motor sports and sailing: news and results',
    names: {
      en: 'Sports',
      fr: 'Sport',
      de: 'Sport',
      es: 'Deportes',
      it: 'Sport',
      pt: 'Esportes',
      ar: 'رياضة',
      ja: 'スポーツ',
      ko: '스포츠',
      'zh-Hans': '体育',
    },
  },
  {
    id: 'gaming',
    about: 'video games only: game news, tests, guides, consoles, esports (not sports, TV shows or celebrities)',
    names: {
      en: 'Gaming',
      fr: 'Jeux vidéo',
      de: 'Videospiele',
      es: 'Videojuegos',
      it: 'Videogiochi',
      pt: 'Jogos',
      ar: 'ألعاب الفيديو',
      ja: 'ゲーム',
      ko: '게임',
      'zh-Hans': '游戏',
    },
  },
  {
    id: 'screen',
    about:
      'movies, TV series and programs, TV listings, streaming, celebrities and people magazines, entertainment news',
    names: {
      en: 'Movies & TV',
      fr: 'Cinéma et séries',
      de: 'Film & TV',
      es: 'Cine y series',
      it: 'Cinema e serie TV',
      pt: 'Filmes e séries',
      ar: 'أفلام ومسلسلات',
      ja: '映画・テレビ',
      ko: '영화·TV',
      'zh-Hans': '影视',
    },
  },
  {
    id: 'music',
    about: 'music',
    names: {
      en: 'Music',
      fr: 'Musique',
      de: 'Musik',
      es: 'Música',
      it: 'Musica',
      pt: 'Música',
      ar: 'موسيقى',
      ja: '音楽',
      ko: '음악',
      'zh-Hans': '音乐',
    },
  },
  {
    id: 'culture',
    about: 'books, comics, art, photography, history, heritage, philosophy, ideas',
    names: {
      en: 'Culture',
      fr: 'Culture',
      de: 'Kultur',
      es: 'Cultura',
      it: 'Cultura',
      pt: 'Cultura',
      ar: 'ثقافة',
      ja: 'カルチャー',
      ko: '문화',
      'zh-Hans': '文化',
    },
  },
  {
    id: 'food',
    about: 'cooking, recipes, restaurants, wine',
    names: {
      en: 'Food',
      fr: 'Cuisine',
      de: 'Kochen',
      es: 'Cocina',
      it: 'Cucina',
      pt: 'Culinária',
      ar: 'طبخ',
      ja: '料理',
      ko: '요리',
      'zh-Hans': '美食',
    },
  },
  {
    id: 'travel',
    about: 'travel, tourism, outdoors',
    names: {
      en: 'Travel',
      fr: 'Voyage',
      de: 'Reisen',
      es: 'Viajes',
      it: 'Viaggi',
      pt: 'Viagens',
      ar: 'سفر',
      ja: '旅行',
      ko: '여행',
      'zh-Hans': '旅行',
    },
  },
  {
    id: 'style',
    about: "fashion, beauty, women's and men's magazines, lifestyle",
    names: {
      en: 'Style',
      fr: 'Mode et beauté',
      de: 'Mode & Beauty',
      es: 'Moda y belleza',
      it: 'Moda e bellezza',
      pt: 'Moda e beleza',
      ar: 'موضة وجمال',
      ja: 'ファッション・美容',
      ko: '패션·뷰티',
      'zh-Hans': '时尚美容',
    },
  },
  {
    id: 'home',
    about: 'home, decoration, DIY, gardening, real estate, pets and pet care',
    names: {
      en: 'Home',
      fr: 'Maison',
      de: 'Haus & Garten',
      es: 'Hogar',
      it: 'Casa',
      pt: 'Casa',
      ar: 'منزل',
      ja: '住まい',
      ko: '집·인테리어',
      'zh-Hans': '家居',
    },
  },
  {
    id: 'auto',
    about: 'cars, motorcycles, mobility',
    names: {
      en: 'Cars',
      fr: 'Auto et moto',
      de: 'Auto & Motorrad',
      es: 'Motor',
      it: 'Motori',
      pt: 'Carros e motos',
      ar: 'سيارات',
      ja: 'クルマ・バイク',
      ko: '자동차',
      'zh-Hans': '汽车',
    },
  },
  {
    id: 'parenting',
    about: 'parenting, pregnancy, babies, children, education',
    names: {
      en: 'Parenting',
      fr: 'Parentalité',
      de: 'Eltern',
      es: 'Crianza',
      it: 'Genitori',
      pt: 'Parentalidade',
      ar: 'تربية الأطفال',
      ja: '子育て',
      ko: '육아',
      'zh-Hans': '育儿',
    },
  },
  {
    id: 'planet',
    about: 'environment, climate, energy, nature, wildlife',
    names: {
      en: 'Planet',
      fr: 'Planète',
      de: 'Umwelt',
      es: 'Planeta',
      it: 'Ambiente',
      pt: 'Planeta',
      ar: 'بيئة',
      ja: '環境',
      ko: '환경',
      'zh-Hans': '环境',
    },
  },
  {
    id: 'deals',
    about: 'deals, discounts, product tests and buying guides',
    names: {
      en: 'Deals',
      fr: 'Bons plans',
      de: 'Schnäppchen',
      es: 'Ofertas',
      it: 'Offerte',
      pt: 'Ofertas',
      ar: 'عروض',
      ja: 'お得情報',
      ko: '할인 정보',
      'zh-Hans': '优惠',
    },
  },
]

/** What the classifier answers for an editorial site that fits none of the categories. */
export const OTHER = 'other' as const

export type CruxSource = {
  /** A list of the Chrome UX Report top lists: "global", or "country/<code>". */
  list: string
  /** Down to which rank the list is read; between two of its buckets (1000, 5000, 10000, 50000...), a share of the next. */
  maxRank: number
  /**
   * How much a rank there counts against the first list's: a site only popular in a smaller
   * country of the language comes after one as popular in the main one.
   */
  weight: number
  /** Only says that sites already found are visited there too: it brings no site of its own. */
  presenceOnly?: boolean
  /**
   * The language area the list stands for: countries of one area count once in a site's
   * presence, as a newspaper read in the United States and in Britain is not international.
   */
  area?: string
}

export type CatalogList = {
  id: string
  /** The language a site must publish in, as a two-letter code. Null takes every language. */
  language: string | null
  /** The language category names are given in. */
  namesIn: string
  sources: CruxSource[]
  /**
   * The presence a site of Chrome's report needs to be listed: the worldwide list counts one,
   * each language area where it is among the most visited one more. A site the other sources
   * bring is not held to it.
   */
  minPresence?: number
}

/** A list for a language, read in the countries that speak it: [country, how deep, its weight]. */
function languageList(id: string, countries: [string, number, number][]): CatalogList {
  return {
    id,
    language: id.split('-')[0] ?? null,
    namesIn: id,
    sources: countries.map(([country, maxRank, weight]) => ({ list: `country/${country}`, maxRank, weight })),
  }
}

/**
 * How developers write where they live on GitHub, by country: its name in English and in its
 * language, then its largest tech cities, which many write alone.
 */
export const GITHUB_PLACES: Record<string, string[]> = {
  us: ['United States', 'USA', 'San Francisco', 'New York', 'Seattle', 'Boston', 'Austin', 'Los Angeles', 'Chicago'],
  gb: ['United Kingdom', 'UK', 'England', 'Scotland', 'London', 'Manchester', 'Edinburgh', 'Cambridge'],
  ca: ['Canada', 'Toronto', 'Montreal', 'Montréal', 'Vancouver', 'Ottawa', 'Québec'],
  au: ['Australia', 'Sydney', 'Melbourne', 'Brisbane'],
  fr: [
    'France',
    'Paris',
    'Lyon',
    'Toulouse',
    'Nantes',
    'Bordeaux',
    'Lille',
    'Montpellier',
    'Rennes',
    'Grenoble',
    'Marseille',
    'Strasbourg',
    'Nice',
  ],
  be: ['Belgium', 'Belgique', 'België', 'Brussels', 'Bruxelles', 'Liège'],
  ch: ['Switzerland', 'Suisse', 'Schweiz', 'Svizzera', 'Zurich', 'Zürich', 'Geneva', 'Genève', 'Lausanne', 'Bern'],
  de: ['Germany', 'Deutschland', 'Berlin', 'Munich', 'München', 'Hamburg', 'Cologne', 'Köln', 'Frankfurt', 'Stuttgart'],
  at: ['Austria', 'Österreich', 'Vienna', 'Wien', 'Graz'],
  es: ['Spain', 'España', 'Madrid', 'Barcelona', 'Valencia', 'Sevilla'],
  mx: ['Mexico', 'México', 'Ciudad de México', 'Guadalajara', 'Monterrey'],
  ar: ['Argentina', 'Buenos Aires', 'Córdoba'],
  co: ['Colombia', 'Bogotá', 'Medellín'],
  cl: ['Chile', 'Santiago'],
  it: ['Italy', 'Italia', 'Milan', 'Milano', 'Rome', 'Roma', 'Turin', 'Torino', 'Bologna'],
  br: ['Brazil', 'Brasil', 'São Paulo', 'Rio de Janeiro', 'Belo Horizonte', 'Curitiba', 'Porto Alegre'],
  pt: ['Portugal', 'Lisbon', 'Lisboa', 'Porto'],
  eg: ['Egypt', 'مصر', 'Cairo'],
  sa: ['Saudi Arabia', 'السعودية', 'Riyadh'],
  ae: ['United Arab Emirates', 'UAE', 'Dubai', 'Abu Dhabi'],
  iq: ['Iraq', 'العراق', 'Baghdad'],
  dz: ['Algeria', 'Algérie', 'الجزائر', 'Algiers', 'Alger'],
  ma: ['Morocco', 'Maroc', 'المغرب', 'Casablanca', 'Rabat'],
  jp: ['Japan', '日本', 'Tokyo', '東京', 'Osaka', 'Kyoto', 'Fukuoka'],
  kr: ['Korea', 'South Korea', '대한민국', '한국', 'Seoul', '서울', 'Busan'],
  cn: ['China', '中国', 'Beijing', '北京', 'Shanghai', '上海', 'Shenzhen', '深圳', 'Hangzhou', '杭州', 'Guangzhou'],
  sg: ['Singapore'],
  my: ['Malaysia', 'Kuala Lumpur'],
}

/**
 * The countries whose news outlets are taken from GDELT's list, with the code it gives them (FIPS, not ISO):
 * those Wikidata and the lists of feeds know little of.
 */
export const GDELT_COUNTRIES: Record<string, string> = {
  ae: 'AE',
  cn: 'CH',
  dz: 'AG',
  eg: 'EG',
  iq: 'IZ',
  jp: 'JA',
  kr: 'KS',
  ma: 'MO',
  my: 'MY',
  sa: 'SA',
  sg: 'SN',
}

/** The followers a developer needs on GitHub for their site to be read, by band, most followed first. */
export const GITHUB_FOLLOWERS = ['>=2000', '800..1999', '400..799', '200..399', '120..199']

/** The countries the worldwide catalog looks at, with their language area. */
const GLOBAL_AREAS: Record<string, string> = {
  us: 'en',
  gb: 'en',
  in: 'en',
  ng: 'en',
  ph: 'en',
  mx: 'es',
  es: 'es',
  br: 'pt',
  id: 'id',
  jp: 'ja',
  de: 'de',
  fr: 'fr',
  tr: 'tr',
  kr: 'ko',
  it: 'it',
  eg: 'ar',
}

/** The ids of the languages are BCP 47 tags. */
export const LISTS: Record<string, CatalogList> = {
  en: languageList('en', [
    ['us', 10_000, 1],
    ['gb', 10_000, 2],
    ['ca', 5000, 5],
    ['au', 5000, 5],
  ]),
  fr: languageList('fr', [
    ['fr', 50_000, 1],
    ['be', 5000, 5],
    ['ch', 5000, 5],
    ['ca', 5000, 5],
  ]),
  de: languageList('de', [
    ['de', 10_000, 1],
    ['at', 5000, 5],
    ['ch', 5000, 5],
  ]),
  es: languageList('es', [
    ['es', 10_000, 1],
    ['mx', 10_000, 1],
    ['ar', 5000, 2],
    ['co', 5000, 2],
    ['cl', 5000, 5],
  ]),
  it: languageList('it', [
    ['it', 10_000, 1],
    ['ch', 5000, 5],
  ]),
  pt: languageList('pt', [
    ['br', 10_000, 1],
    ['pt', 5000, 2],
  ]),
  ar: languageList('ar', [
    ['eg', 20_000, 1],
    ['sa', 20_000, 1],
    ['ae', 5000, 2],
    ['iq', 5000, 2],
    ['dz', 5000, 5],
    ['ma', 5000, 5],
  ]),
  ja: languageList('ja', [['jp', 10_000, 1]]),
  ko: languageList('ko', [['kr', 20_000, 1]]),
  'zh-Hans': languageList('zh-Hans', [
    ['cn', 20_000, 1],
    ['sg', 5000, 5],
    ['my', 5000, 5],
  ]),
  global: {
    id: 'global',
    language: null,
    namesIn: 'en',
    sources: [
      { list: 'global', maxRank: 10_000, weight: 1 },
      // The countries with the most people online, by language area: a site visited in many is international.
      ...Object.entries(GLOBAL_AREAS).map(([country, area]) => ({
        list: `country/${country}`,
        maxRank: 10_000,
        weight: 1,
        presenceOnly: true,
        area,
      })),
    ],
    // Six language areas of eleven: a national site read by its diaspora in two or three stays out.
    minPresence: 7,
  },
}

/**
 * Newspapers and sports sites publish lottery results and odds, and the model takes them for
 * gambling sites: its answer on gambling is not used there.
 */
export const ODDS_CATEGORIES = ['news', 'local', 'sports']

/** A site is followed for what it publishes: one with nothing new for this long is left out. */
export const ACTIVE_DAYS = 90

/**
 * The days a category's feed may go without anything new and stay, where it differs from
 * ACTIVE_DAYS: a developer's blog posts when there is something worth writing.
 */
export const ACTIVE_DAYS_BY_CATEGORY: Readonly<Record<string, number>> = { dev: 182 }

/** The longest of the windows: a feed this quiet is left out in every category. */
export const LONGEST_ACTIVE_DAYS = Math.max(ACTIVE_DAYS, ...Object.values(ACTIVE_DAYS_BY_CATEGORY))

/**
 * How many sites each category holds at most, unless the command asks for another number: all
 * of them, best first. Showing the first ones is the reader's choice.
 */
export const DEFAULT_TOP = Infinity

/** A site without a feed has its home page read again after this many months. */
export const RETRY_MONTHS = 3

/** The local model that reads the sites. Runs through Ollama, nothing leaves it. */
export const DEFAULT_MODEL = 'qwen3:8b'
