/**
 * The files of the Top Feeds API, as https://moox.github.io/top-feeds/v1/ serves them.
 *
 * Only types, with no import: an app can copy this file, download it from
 * https://moox.github.io/top-feeds/v1/api.d.ts, or install the repository and import
 * "top-feeds/api". The JSON Schema in v1/schema.json is generated from it.
 */

/**
 * A category's id, the same in every catalog. Ids can be added, never changed: an app should
 * skip one it does not know.
 */
export type CategoryId =
  | 'news'
  | 'local'
  | 'business'
  | 'marketing'
  | 'tech'
  | 'dev'
  | 'security'
  | 'design'
  | 'science'
  | 'health'
  | 'sports'
  | 'gaming'
  | 'screen'
  | 'music'
  | 'culture'
  | 'food'
  | 'travel'
  | 'style'
  | 'home'
  | 'auto'
  | 'parenting'
  | 'planet'
  | 'deals'

/** A publication and its feed. */
export type Site = {
  /** The publication's name. */
  name: string
  /** Its home page. */
  site: string
  /**
   * Its RSS or Atom feed, which published in the 90 days before the catalog was built. A site
   * has a feed or a sitemap, never both.
   */
  feed?: string
  /**
   * For a site without a feed: its sitemap for news, in the format search engines read, which
   * lists every article of its last two days with its title and its date.
   */
  sitemap?: string
  /**
   * For a site with sections: true when its feed or sitemap lists everything its sections
   * publish, so that following it is enough; false when it is a selection, and its sections are
   * to be followed too to miss nothing. Absent when it could not be told, or when `feed` is
   * itself one of `sections`.
   */
  complete?: boolean
  /**
   * Feeds of the site's sections about this category, for a site that keeps one per section:
   * "Golf" and "Basket" under a newspaper in Sports. A site is listed once in a category, and
   * may be in several categories through its sections: listed for them only, its feed is the
   * first of them.
   */
  sections?: Section[]
  /**
   * The icon it gives phones' home screens, else the largest one it declares, else
   * "/favicon.ico", checked to answer an image. Size and format vary: draw it in a fixed square.
   */
  icon?: string
  /**
   * The country it comes from, not those it is read in, as an ISO 3166-1 alpha-2 code: "CA".
   * Absent when it could not be told for sure.
   */
  country?: string
  /** Two-letter code of its language: only in a catalog without a language of its own. */
  language?: string
}

/** One section of a site, and its feed. */
export type Section = {
  /** The section's short name, without the site's: "Golf". */
  name: string
  feed: string
}

export type Category = {
  id: CategoryId
  /** Its name in the catalog's language. */
  name: string
  /** Every site found, best first. */
  sites: Site[]
}

/** v1/<id>.json: the sites of a language, or of the whole world for "global". */
export type Catalog = {
  /** "fr", "en", "zh-Hans", or "global". */
  id: string
  /** The language every site publishes in, or null for "global". */
  language: string | null
  /** The month of the data it was built from, as "202611". */
  month: string
  /** When the file was written, as an ISO 8601 date and time in UTC. */
  updated: string
  /** In the order to show them. A category without a site is left out. */
  categories: Category[]
}

/** One catalog as v1/index.json lists it. */
export type CatalogSummary = {
  id: string
  language: string | null
  month: string
  /** When its file was written, as an ISO 8601 date and time in UTC. */
  updated: string
  /** How many sites it lists, all categories together. */
  sites: number
  /**
   * For the catalog of a language: the countries its sites come from, the most sites first. Each
   * site counts once, whatever its categories, and one whose country is not known does not.
   */
  countries?: CountrySummary[]
}

/** How many sites of a catalog come from a country. */
export type CountrySummary = {
  /** ISO 3166-1 alpha-2 code: "CA". */
  country: string
  sites: number
}

/** v1/index.json: the catalogs there are. */
export type CatalogIndex = {
  catalogs: CatalogSummary[]
}
