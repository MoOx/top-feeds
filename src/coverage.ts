import { hostOf, readItems } from './feed.ts'
import { sitemapArticles } from './sitemap.ts'

/**
 * Whether a site's main feed holds what the feeds of its sections publish. On some sites it
 * lists every article, on others only a selection for the front page: following it alone then
 * misses most of the site. No model is asked: the articles of the sections are looked for in
 * the main feed.
 */

export type Coverage = {
  host: string
  /** The main feed measured, or the sitemap for news in its place. */
  feed: string
  /** How many of the sections' feeds could be read. */
  sections: number
  /** The sections' articles published within the time the main feed spans. */
  compared: number
  /** Those of them the main feed lists. */
  found: number
}

/** Under this many articles to compare, nothing can be told. */
const MIN_COMPARED = 8
/** Not all of them: a section lists an article a little before the main feed does, or updates its date. */
const MIN_SHARE = 0.9
/** Feeds of one site read at once. */
const PER_SITE = 4
const LONGEST_SPAN_MS = 7 * 86_400_000

type Item = { url: string; title: string; at: number }

/** True when the main feed has everything, false when it is a selection, undefined when nothing can be told. */
export function isComplete(coverage: Coverage | undefined): boolean | undefined {
  if (!coverage || coverage.compared < MIN_COMPARED) return undefined
  return coverage.found / coverage.compared >= MIN_SHARE
}

/** Compares each address that could stand for the whole site with the feeds of its sections. */
export async function measureCoverage(
  host: string,
  mains: { url: string; sitemap: boolean }[],
  sectionFeeds: string[],
  language: string,
): Promise<Coverage[]> {
  const listed = await Promise.all(
    mains.map(async ({ url, sitemap }) => (sitemap ? sitemapItems(url) : feedItems(url))),
  )
  const queue = sectionFeeds.values()
  const sections: { url: string; items: Item[] }[] = []
  const worker = async (): Promise<void> => {
    for (const url of queue) {
      // A section in another language is another edition: the main feed is not expected to have it.
      const items = await feedItems(url, language)
      if (items.length > 0) sections.push({ url, items })
    }
  }
  await Promise.all(Array.from({ length: PER_SITE }, worker))
  return mains.map(({ url }, i) => {
    // A main feed can be one of the sections: it is not compared with itself.
    const others = sections.filter((one) => one.url !== url).map((one) => one.items)
    return { host, feed: url, sections: others.length, ...compare(listed[i] ?? [], others) }
  })
}

/**
 * A feed keeps its latest articles only, and a quiet section goes back much further than a busy
 * main feed: only what came out within the main feed's own time is compared.
 */
function compare(main: Item[], sections: Item[][]): { compared: number; found: number } {
  const dates = main.map((item) => item.at).toSorted((a, b) => b - a)
  const [newest] = dates
  // An old article kept at the end of a feed does not stretch its time.
  const oldest = dates[Math.floor(dates.length * 0.9)]
  if (newest === undefined || oldest === undefined) return { compared: 0, found: 0 }
  const from = Math.max(oldest, newest - LONGEST_SPAN_MS)
  const urls = new Set(main.map((item) => item.url))
  const titles = new Set(main.map((item) => item.title))
  const compared = new Map<string, boolean>()
  for (const item of sections.flat()) {
    if (item.at < from || item.at > newest) continue
    compared.set(item.url, compared.get(item.url) === true || urls.has(item.url) || titles.has(item.title))
  }
  return { compared: compared.size, found: [...compared.values()].filter(Boolean).length }
}

async function feedItems(url: string, language?: string): Promise<Item[]> {
  const feed = await readItems(url)
  const declared = feed?.language?.slice(0, 2).toLowerCase()
  if (!feed || (language !== undefined && declared !== undefined && declared !== language.slice(0, 2))) return []
  return comparable(feed.items)
}

async function sitemapItems(url: string): Promise<Item[]> {
  return comparable(await sitemapArticles(url))
}

/** Articles with an address and a date, written so that two feeds' versions of one are the same. */
function comparable(items: { url: string; title: string; at: number | null }[]): Item[] {
  return items.flatMap((item) => {
    const address = URL.parse(item.url)
    if (!address || item.at === null) return []
    const url = `${hostOf(item.url)}${address.pathname.replace(/\/+$/u, '')}${idOf(address)}`
    return [{ url, title: item.title.toLowerCase(), at: item.at }]
  })
}

/** The query of an address whose path does not name the article ("/article.php?id=12"), without what tracks a reader. */
function idOf(address: URL): string {
  const kept = [...address.searchParams].filter(([name]) =>
    /^(?:id|p|article|articleid|story|storyid|newsid)$/iu.test(name),
  )
  return kept.length > 0 ? `?${new URLSearchParams(kept).toString()}` : ''
}
