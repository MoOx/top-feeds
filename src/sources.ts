import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

import type { CategoryId } from './api.ts'
import { API_DIR, CACHE_DIR, forEachLimit } from './cache.ts'
import { GDELT_COUNTRIES, GITHUB_FOLLOWERS, GITHUB_PLACES } from './config.ts'
import type { CatalogList } from './config.ts'
import { domainOf } from './directory.ts'
import { fetchText } from './feed.ts'
import { parse } from './validate.ts'
import { citedByWikipedia } from './wikipedia.ts'

/**
 * Sites known from other sources than the visits Chrome counts: open data that says what a
 * site is (Wikidata), lists people keep of feeds worth reading (awesome-rss-feeds), and the
 * sites developers share again and again (Hacker News, Lobsters). They bring niche
 * publications the most visited sites leave out, and a site they name as a publication does
 * not need the model to say it is one.
 */

/** What Hacker News's search answers, of what is read. */
export type HnSearch = { hits: { url?: string | null }[] }

/** What GitHub's search of accounts answers, of what is read. */
export type GitHubSearch = {
  data: {
    search: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null }
      nodes: { login?: string; websiteUrl?: string | null; followers?: { totalCount: number } }[]
    }
  }
}

export type Known = {
  /** The host without "www.". */
  host: string
  origin: string
  /** Where each source found it: "wikidata:newspaper", "awesome:Programming", "hn", "lobsters". */
  from: string[]
  /** Whether a source says it is a publication: then the model is not asked whether it is one. */
  publication: boolean
  /** A feed a source gives, read when the site's page points at none. */
  feed?: string | undefined
  /** The category a source gives, taken over the model's. */
  category?: CategoryId | undefined
  /** How many Wikipedias have an article on it: how known it is, where Chrome says nothing. */
  links: number
  /** How many of its articles reached the top of Hacker News or Lobsters over a year. */
  shared: number
  /** How many follow its author on GitHub, for a developer's site. */
  followers?: number | undefined
}

const USER_AGENT = 'top-feeds/1 (+https://github.com/MoOx/top-feeds)'

export function hostOfUrl(url: string): string | null {
  try {
    const { hostname, protocol } = new URL(url)
    if (protocol !== 'http:' && protocol !== 'https:') return null
    return hostname.toLowerCase().replace(/^(?:www\d?|m)\./u, '')
  } catch {
    return null
  }
}

/** A download kept in the month's cache: sources change slowly, a month's answer is enough. */
async function cached(month: string, name: string, fetcher: () => Promise<string>): Promise<string> {
  const path = join(CACHE_DIR, month, 'sources', name)
  if (existsSync(path)) return readFileSync(path, 'utf8')
  const text = await fetcher()
  mkdirSync(join(CACHE_DIR, month, 'sources'), { recursive: true })
  writeFileSync(path, text)
  return text
}

async function get(url: string, accept = '*/*'): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      signal: AbortSignal.timeout(180_000),
    })
    if (response.ok) return response.text()
    if (attempt === 3 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`${url}: HTTP ${response.status}`)
    }
    await setTimeout(10_000 * attempt)
  }
}

/**
 * What Wikidata calls a publication, by the type an item is an instance of. The broader types
 * (magazine with its subclasses, website) take in scientific journals or every service of the
 * web: "website" brings sites, but does not say they are publications.
 */
const WIKIDATA_TYPES: { id: string; name: string; publication: boolean }[] = [
  { id: 'Q11032', name: 'newspaper', publication: true },
  { id: 'Q1110794', name: 'daily', publication: true },
  { id: 'Q1153191', name: 'online-newspaper', publication: true },
  { id: 'Q17232649', name: 'news-website', publication: true },
  { id: 'Q192283', name: 'news-agency', publication: true },
  { id: 'Q41298', name: 'magazine', publication: true },
  { id: 'Q30849', name: 'blog', publication: true },
  { id: 'Q35127', name: 'website', publication: false },
]

export type WikidataRow = { item: string; site: string; country: string; language: string; feed: string; links: number }

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell || row.length > 0) rows.push([...row, cell])
  return rows
}

async function wikidataType(month: string, type: { id: string; name: string }): Promise<WikidataRow[]> {
  const query = `SELECT ?item ?site ?country ?language ?feed ?links WHERE {
  ?item wdt:P31 wd:${type.id} ; wdt:P856 ?site ; wikibase:sitelinks ?links .
  FILTER NOT EXISTS { ?item wdt:P576 ?end }
  OPTIONAL { ?item wdt:P17 ?c . ?c wdt:P297 ?country }
  OPTIONAL { ?item wdt:P407 ?l . ?l wdt:P218 ?language }
  OPTIONAL { ?item wdt:P1019 ?feed }
}`
  const csv = await cached(month, `wikidata-${type.name}.csv`, async () =>
    get(`https://query.wikidata.org/sparql?query=${encodeURIComponent(query)}`, 'text/csv'),
  )
  return parseCsv(csv)
    .slice(1)
    .flatMap(([item, site, country = '', language = '', feed = '', links = '']) =>
      item && site
        ? [
            {
              item,
              site,
              country: country.toLowerCase(),
              language: language.toLowerCase(),
              feed,
              links: Number.isFinite(Number(links)) ? Number(links) : 0,
            },
          ]
        : [],
    )
}

/** Every row Wikidata has, whatever its type, language and country. */
export async function wikidataRows(month: string): Promise<WikidataRow[]> {
  const rows: WikidataRow[] = []
  for (const type of WIKIDATA_TYPES) rows.push(...(await wikidataType(month, type)))
  return rows
}

/** The countries a list reads, as two-letter codes. */
function countriesOf(list: CatalogList): Set<string> {
  return new Set(
    list.sources
      .filter((source) => !source.presenceOnly)
      .flatMap((source) => /^country\/(\w+)$/u.exec(source.list)?.[1] ?? []),
  )
}

async function fromWikidata(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  if (!list.language) return
  const countries = countriesOf(list)
  for (const type of WIKIDATA_TYPES) {
    const rows = await wikidataType(month, type)
    // An item has one row per country, language and feed it has: all of them say where it belongs.
    const items = new Map<string, WikidataRow[]>()
    for (const row of rows) items.set(row.item, [...(items.get(row.item) ?? []), row])
    for (const itemRows of items.values()) {
      const languages = new Set(itemRows.map((row) => row.language).filter(Boolean))
      const itemCountries = new Set(itemRows.map((row) => row.country).filter(Boolean))
      // Its language, when Wikidata has one, decides; else the country it is from.
      const belongs =
        languages.size > 0 ? languages.has(list.language) : [...itemCountries].some((country) => countries.has(country))
      if (!belongs) continue
      for (const site of new Set(itemRows.map((row) => row.site))) {
        const host = hostOfUrl(site)
        if (!host) continue
        const feed = itemRows.map((row) => row.feed).find((address) => hostOfUrl(address))
        add({
          host,
          origin: new URL(site).origin.replace(/^http:/u, 'https:'),
          from: [`wikidata:${type.name}`],
          publication: type.publication,
          feed,
          links: Math.max(...itemRows.map((row) => row.links)),
          shared: 0,
        })
      }
    }
  }
}

/** awesome-rss-feeds, by github.com/plenaryapp: its subjects, as the catalog's categories. */
const AWESOME = 'https://raw.githubusercontent.com/plenaryapp/awesome-rss-feeds/master'
const AWESOME_CATEGORIES: Record<string, CategoryId> = {
  'Android Development': 'dev',
  Android: 'tech',
  'Animal & Wildlife': 'planet',
  Apple: 'tech',
  Architecture: 'design',
  Beauty: 'style',
  Books: 'culture',
  'Business & Economy': 'business',
  Cars: 'auto',
  Cricket: 'sports',
  'Cyber security': 'security',
  DIY: 'home',
  Environment: 'planet',
  Fashion: 'style',
  Food: 'food',
  Football: 'sports',
  Gaming: 'gaming',
  History: 'culture',
  'Interior design': 'home',
  Movies: 'screen',
  Music: 'music',
  Nature: 'planet',
  News: 'news',
  'Personal finance': 'business',
  Photography: 'culture',
  Programming: 'dev',
  Science: 'science',
  Space: 'science',
  Sports: 'sports',
  Startups: 'business',
  Tech: 'tech',
  Television: 'screen',
  Tennis: 'sports',
  Travel: 'travel',
  'UI - UX': 'design',
  'Web Development': 'dev',
}
/** Its country files, by the code the lists use. */
const AWESOME_COUNTRIES: Record<string, string> = {
  au: 'Australia',
  br: 'Brazil',
  ca: 'Canada',
  de: 'Germany',
  es: 'Spain',
  fr: 'France',
  gb: 'United Kingdom',
  in: 'India',
  it: 'Italy',
  jp: 'Japan',
  mx: 'Mexico',
  us: 'United States',
}

function opmlFeeds(xml: string): { feed: string; title: string }[] {
  return [...xml.matchAll(/<outline\b[^>]*\bxmlUrl="([^"]+)"[^>]*>/gu)].map((match) => ({
    feed: (match[1] ?? '').replaceAll('&amp;', '&'),
    title: /\btitle="([^"]*)"/u.exec(match[0])?.[1] ?? '',
  }))
}

/** A feed's site: its host, without the "feeds." or "rss." a feed server often has. */
function siteOfFeed(feed: string): string | null {
  return hostOfUrl(feed)?.replace(/^(?:feeds?|rss|feeds?\d)\./u, '') ?? null
}

async function fromAwesome(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  const files: { path: string; category: CategoryId | undefined; source: string }[] = []
  // Its lists by subject are in English, apart from a few.
  if (list.language === 'en' || !list.language) {
    for (const [name, category] of Object.entries(AWESOME_CATEGORIES)) {
      files.push({ path: `recommended/with_category/${name}.opml`, category, source: `awesome:${name}` })
    }
  }
  for (const country of countriesOf(list)) {
    const name = AWESOME_COUNTRIES[country]
    if (name) {
      files.push({ path: `countries/with_category/${name}.opml`, category: undefined, source: `awesome:${name}` })
    }
  }
  for (const file of files) {
    const xml = await cached(month, `awesome-${file.path.replaceAll('/', '-')}`, async () =>
      get(
        `${AWESOME}/${file.path
          .split('/')
          .map((part) => encodeURIComponent(part))
          .join('/')}`,
      ),
    )
    for (const { feed } of opmlFeeds(xml)) {
      const host = siteOfFeed(feed)
      if (!host) continue
      add({
        host,
        origin: `https://${host}`,
        from: [file.source],
        publication: true,
        feed,
        category: file.category,
        links: 0,
        shared: 0,
      })
    }
  }
}

/**
 * Hosts that hold everyone's posts: being shared often says nothing of one publication there.
 * Their own blogs live under other hosts.
 */
const PLATFORMS = new Set([
  'github.com',
  'gist.github.com',
  'twitter.com',
  'x.com',
  'bsky.app',
  'mastodon.social',
  'reddit.com',
  'old.reddit.com',
  'youtube.com',
  'youtu.be',
  'medium.com',
  'docs.google.com',
  'arxiv.org',
  'en.wikipedia.org',
  'web.archive.org',
  'archive.org',
  'archive.ph',
  'news.ycombinator.com',
  'lobste.rs',
  'gitlab.com',
  'codeberg.org',
  'sr.ht',
  'git.sr.ht',
  'linkedin.com',
  'facebook.com',
  'instagram.com',
  'threads.net',
  'apps.apple.com',
  'play.google.com',
  'drive.google.com',
  'dropbox.com',
  'vimeo.com',
  'twitch.tv',
  'substack.com',
  'npmjs.com',
  'pypi.org',
  'crates.io',
])

/** A site counts as shared by developers when this many of its articles reached their front pages in a year. */
const MIN_SHARED = 4

async function fromDevelopers(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  if (list.language !== 'en' && list.language !== null) return
  const counts = new Map<string, { origin: string; hn: number; lobsters: number }>()
  const count = (url: string | undefined, key: 'hn' | 'lobsters'): void => {
    if (!url) return
    const host = hostOfUrl(url)
    if (!host || PLATFORMS.has(host)) return
    const known = counts.get(host) ?? { origin: new URL(url).origin.replace(/^http:/u, 'https:'), hn: 0, lobsters: 0 }
    known[key] += 1
    counts.set(host, known)
  }

  // Hacker News: the stories of the last year that passed 100 points, week by week.
  const end = Math.floor(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)), 1) / 1000)
  for (let week = 0; week < 52; week++) {
    const to = end - week * 7 * 86_400
    const from = to - 7 * 86_400
    const json = await cached(month, `hn-${from}.json`, async () =>
      get(
        `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=1000&numericFilters=${encodeURIComponent(
          `points>100,created_at_i>${from},created_at_i<=${to}`,
        )}`,
      ),
    )
    for (const hit of parse('HnSearch', JSON.parse(json)).hits) count(hit.url ?? undefined, 'hn')
  }

  // Lobsters: the year's most voted stories, page by page, slowly.
  for (let page = 1; page <= 40; page++) {
    const rss = await cached(month, `lobsters-top-1y-${page}.rss`, async () => {
      await setTimeout(1500)
      return get(`https://lobste.rs/top/1y/page/${page}.rss`)
    })
    for (const match of rss.matchAll(/<item>[\s\S]*?<link>([^<]+)<\/link>/gu)) count(match[1], 'lobsters')
  }

  for (const [host, { origin, hn, lobsters }] of counts) {
    if (hn + lobsters < MIN_SHARED) continue
    add({
      host,
      origin,
      from: [hn > 0 ? `hn:${hn}` : '', lobsters > 0 ? `lobsters:${lobsters}` : ''].filter((from) => from !== ''),
      publication: true,
      links: 0,
      shared: hn + lobsters,
    })
  }
}

/** Every site the sources know for a list, by host. */
export async function knownSites(list: CatalogList, month: string): Promise<Map<string, Known>> {
  const sites = new Map<string, Known>()
  const add = (known: Known): void => {
    const existing = sites.get(known.host)
    if (!existing) {
      sites.set(known.host, known)
      return
    }
    existing.from = [...new Set([...existing.from, ...known.from])]
    existing.publication ||= known.publication
    existing.feed ??= known.feed
    existing.category ??= known.category
    existing.links = Math.max(existing.links, known.links)
    existing.shared = Math.max(existing.shared, known.shared)
    existing.followers = Math.max(existing.followers ?? 0, known.followers ?? 0)
  }
  await fromWikidata(list, month, add)
  await fromAwesome(list, month, add)
  await fromDevelopers(list, month, add)
  await fromGdelt(list, month, add)
  await fromChineseBlogs(list, month, add)
  await fromWikipedia(list, month, add)
  await fromGitHub(list, month, add)
  await fromCitations(list, month, add)
  return sites
}

/** Where developers keep their profile, not a site of their own. */
const PROFILES =
  /(?:^|\.)(?:linkedin\.com|instagram\.com|facebook\.com|twitch\.tv|t\.me|discord\.gg|linktr\.ee|about\.me|gitlab\.com|npmjs\.com|google\.com|dev\.to|stackoverflow\.com|keybase\.io|substack\.com|hashnode\.dev|calendly\.com|notion\.site|malt\.[a-z]+)$/u

const GDELT =
  'https://data.gdeltproject.org/blog/2018-news-outlets-by-country-may2018-update/MASTER-GDELTDOMAINSBYCOUNTRY-MAY2018.TXT'

/**
 * The news outlets the GDELT Project reads across the world, by the country they write most about: regional
 * and specialized press Wikidata does not know, in countries where it is thin. The list also holds companies
 * and foreign sites, so it does not vouch for a publication.
 */
async function fromGdelt(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  const codes = new Set([...countriesOf(list)].flatMap((country) => GDELT_COUNTRIES[country] ?? []))
  if (codes.size === 0) return
  const text = await cached(month, 'gdelt-domains.tsv', async () => get(GDELT))
  for (const line of text.split('\n')) {
    const [domain, code] = line.trim().split('\t')
    if (!domain || !code || !codes.has(code)) continue
    const host = hostOfUrl(`https://${domain}`)
    if (host === null || PLATFORMS.has(host)) continue
    add({ host, origin: `https://${host}`, from: ['gdelt'], publication: false, links: 0, shared: 0 })
  }
}

/** The sites the Wikipedia of the list's language cites far more than others do. */
async function fromWikipedia(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  if (list.language === null) return
  for (const { host, pages } of await citedByWikipedia(list.language, month)) {
    if (PLATFORMS.has(host) || PROFILES.test(host)) continue
    const from = [`wikipedia:${pages}`]
    add({ host, origin: `https://${host}`, from, publication: false, links: 0, shared: 0 })
  }
}

const CHINESE_BLOGS = 'https://raw.githubusercontent.com/timqian/chinese-independent-blogs/master/blogs-original.csv'

/** The independent blogs in Chinese listed by github.com/timqian: a name, an address, a feed, subjects. */
async function fromChineseBlogs(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  if (list.language !== 'zh') return
  const csv = await cached(month, 'chinese-independent-blogs.csv', async () => get(CHINESE_BLOGS))
  for (const line of csv.split('\n').slice(1)) {
    const [address, feed] = [...line.matchAll(/https?:\/\/[^\s,]+/gu)].map((match) => match[0])
    const host = address === undefined ? null : hostOfUrl(address)
    if (address === undefined || host === null || PLATFORMS.has(host) || PROFILES.test(host)) continue
    const origin = new URL(address).origin.replace(/^http:/u, 'https:')
    add({ host, origin, from: ['chinese-blogs'], publication: false, feed, links: 0, shared: 0 })
  }
}

const GITHUB_QUERY = `query($q: String!, $after: String) {
  search(query: $q, type: USER, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on User { login websiteUrl followers { totalCount } }
      ... on Organization { login websiteUrl }
    }
  }
}`

/**
 * The sites of the developers and companies the countries of a list have on GitHub: the most
 * followed people and the organizations, by the place their profile gives. Developers' blogs are
 * seldom visited enough for Chrome's report, and Wikidata does not know them.
 */
async function fromGitHub(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  const countries = list.sources.flatMap((source) =>
    source.presenceOnly === true || !source.list.startsWith('country/') ? [] : [source.list.slice('country/'.length)],
  )
  const places = [...new Set(countries.flatMap((country) => GITHUB_PLACES[country] ?? []))]
  if (places.length === 0) return
  const token = gitHubToken()
  const queries = places.flatMap((place) => [
    ...GITHUB_FOLLOWERS.map((followers) => `location:"${place}" type:user followers:${followers} sort:followers`),
    `location:"${place}" type:org`,
  ])
  let read = 0
  for (const query of queries) {
    let after: string | null = null
    for (let page = 0; page < 10; page++) {
      const name = `github-${createHash('sha256').update(`${query} ${page}`).digest('hex').slice(0, 16)}.json`
      const cursor = after
      const json = await cached(month, name, async () => {
        if (token === null) throw new Error('GitHub needs a token: sign in with gh, or set GITHUB_TOKEN')
        return gitHubSearch(token, query, cursor)
      })
      const { search } = parse('GitHubSearch', JSON.parse(json)).data
      for (const node of search.nodes) {
        if (node.websiteUrl === undefined || node.websiteUrl === null || node.websiteUrl === '') continue
        const url = /^https?:\/\//iu.test(node.websiteUrl) ? node.websiteUrl : `https://${node.websiteUrl}`
        const host = hostOfUrl(url)
        if (host === null || !host.includes('.') || PLATFORMS.has(host) || PROFILES.test(host)) continue
        add({
          host,
          origin: new URL(url).origin.replace(/^http:/u, 'https:'),
          from: [`github:${node.login ?? ''}`],
          publication: false,
          links: 0,
          shared: 0,
          followers: node.followers?.totalCount ?? 0,
        })
      }
      read += 1
      if (!search.pageInfo.hasNextPage || search.pageInfo.endCursor === null) break
      after = search.pageInfo.endCursor
    }
  }
  console.error(`${list.id} github: ${read} pages of accounts`)
}

/** The token gh signed in with, else GITHUB_TOKEN; never shown. */
function gitHubToken(): string | null {
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return process.env['GITHUB_TOKEN'] ?? null
  }
}

async function gitHubSearch(token: string, query: string, after: string | null): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { 'User-Agent': USER_AGENT, Authorization: `bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: GITHUB_QUERY, variables: { q: query, after } }),
      signal: AbortSignal.timeout(60_000),
    })
    const text = await response.text()
    // A search past its limit answers with errors and no data: it is retried, slowly.
    if (response.ok && text.includes('"search"')) return text
    if (attempt === 4) throw new Error(`GitHub search "${query}": HTTP ${response.status}`)
    await setTimeout(30_000 * attempt)
  }
}

/** A site counts as cited when this many sites of the catalog link to it from their feed. */
const MIN_CITING = 2
/** A site cited from this many categories is a platform (an encyclopedia, a video site), not a publication of one subject. */
const MAX_CITING_CATEGORIES = 5
const FEED_ACCEPT = 'application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.5'

/**
 * Sites the catalog's own sites link to from their articles: publications of a subject cite
 * others of the same subject, which brings niche ones no other source knows. The catalog
 * published last is read, and a site is kept when several of its sites cite it.
 */
async function fromCitations(list: CatalogList, month: string, add: (known: Known) => void): Promise<void> {
  const path = join(API_DIR, `${list.id}.json`)
  if (!existsSync(path)) return
  const catalog = parse('Catalog', JSON.parse(readFileSync(path, 'utf8')))
  const seeds = new Map<string, { origin: string; feed: string | undefined; categories: Set<string> }>()
  for (const category of catalog.categories) {
    for (const site of category.sites) {
      const host = hostOfUrl(site.site)
      if (host === null) continue
      const seed = seeds.get(host) ?? {
        origin: new URL(site.site).origin,
        feed: site.feed,
        categories: new Set<string>(),
      }
      seed.categories.add(category.id)
      seeds.set(host, seed)
    }
  }
  // A site already in the catalog stays a candidate, read and checked again like any other: one that only
  // citations brought would else leave at the next build, since what is known is not counted as cited.
  for (const [host, { origin }] of seeds) {
    add({ host, origin, from: ['catalog'], publication: false, links: 0, shared: 0 })
  }
  const cited = new Map<string, { origin: string; by: Set<string>; categories: Set<string> }>()
  await forEachLimit([...seeds], 8, `${list.id} citations`, async ([host, seed]) => {
    const { feed } = seed
    if (feed === undefined) return
    let xml = ''
    try {
      xml = await cached(month, `cited-${host}.xml`, async () => {
        const response = await fetchText(feed, FEED_ACCEPT)
        return response.text
      })
    } catch {
      return
    }
    for (const match of xml.matchAll(/href=(?:"|'|&quot;|&#34;|&#x22;)(https?:\/\/[^"'<>\s&]+)/giu)) {
      const target = hostOfUrl(match[1] ?? '')
      if (target === null || PLATFORMS.has(target) || sameDomain(target, host) || seeds.has(target)) continue
      const entry = cited.get(target) ?? {
        origin: new URL(match[1] ?? '').origin.replace(/^http:/u, 'https:'),
        by: new Set<string>(),
        categories: new Set<string>(),
      }
      entry.by.add(host)
      for (const category of seed.categories) entry.categories.add(category)
      cited.set(target, entry)
    }
  })
  for (const [host, { origin, by, categories }] of cited) {
    if (by.size < MIN_CITING || categories.size >= MAX_CITING_CATEGORIES) continue
    add({ host, origin, from: [`cited:${by.size}`], publication: false, links: 0, shared: 0 })
  }
}

/** Two hosts of one site: "blog.example.com" and "example.com". */
function sameDomain(a: string, b: string): boolean {
  return domainOf(a) === domainOf(b)
}
