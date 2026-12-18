import { Resolver } from 'node:dns/promises'

import { parseHTML } from 'linkedom'

import { ACTIVE_DAYS, LONGEST_ACTIVE_DAYS, RETRY_MONTHS } from './config.ts'
import { feedLinks, fetchText, parseFeed, usualFeedUrls } from './feed.ts'
import { declaredNewsSitemaps, readNewsSitemap } from './sitemap.ts'

/**
 * What a site is: its home page, then the feed it declares or keeps at a usual address.
 */

export type FeedSample = {
  url: string
  /** A sitemap for news, read for a site without a feed. Absent for an RSS or Atom feed. */
  format?: 'sitemap'
  title: string
  language: string | null
  itemCount: number
  /** The most recent items, newest first: what the classifier reads. */
  items: { title: string; at: number | null }[]
}

export type Probe = {
  host: string
  /** The month its home page was last read, as "202611". Its feed may have been read since. */
  pageMonth?: string
  /** The home page after redirects, or null when it could not be read. */
  url: string | null
  error: string | null
  /** The language the page declares on its html element. */
  pageLanguage: string | null
  /** og:site_name, then the page's title. */
  siteName: string | null
  pageTitle: string | null
  description: string | null
  feed: FeedSample | null
  /** Its sitemap for news was looked for, when it had no feed. */
  sitemapChecked?: boolean
}

export type Screening = { host: string; verdict: 'ok' | 'blocked' | 'unresolved' | 'unknown' }

const PAGE_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
const FEED_ACCEPT =
  'application/atom+xml,application/rss+xml,application/rdf+xml,application/xml;q=0.9,text/xml;q=0.9,*/*;q=0.5'
const KEPT_ITEMS = 12

/**
 * Cloudflare's family resolver answers 0.0.0.0 for adult and malware sites. That keeps the
 * catalog fit for everyone without a list of our own.
 */
const family = new Resolver({ timeout: 4000, tries: 2 })
family.setServers(['1.1.1.3'])

export async function screen(host: string): Promise<Screening> {
  try {
    const addresses = await family.resolve4(host)
    return { host, verdict: addresses.includes('0.0.0.0') ? 'blocked' : 'ok' }
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    // A site with only an IPv6 address, or a CNAME without an A record, still answers.
    if (code === 'ENODATA') return { host, verdict: 'ok' }
    return { host, verdict: code === 'ENOTFOUND' ? 'unresolved' : 'unknown' }
  }
}

/**
 * A site, with what an earlier month already found: a known feed is read on its own, and a site
 * that had none is left alone for a while. Its home page is read when it is new, when its feed
 * is gone or has gone quiet (it may have moved), or when it could not be reached last time.
 */
export async function probe(
  host: string,
  origin: string,
  month: string,
  known?: Probe,
  givenFeed?: string,
): Promise<Probe> {
  if (givenFeed) {
    const feed = await readFeed(givenFeed)
    const site = known?.url ? known : { ...(await readSite(host, origin, month)), url: `${origin}/` }
    // Kept under the address given, wherever it redirects to.
    if (feed) return { ...site, feed: { ...feed, url: givenFeed } }
  }
  if (known?.feed) {
    const feed = await readFeed(known.feed.url)
    if (feed && isActive({ ...known, feed }, LONGEST_ACTIVE_DAYS)) return { ...known, feed }
  } else if (known?.pageMonth && monthsBetween(known.pageMonth, month) < RETRY_MONTHS) {
    const unreachable = known.error !== null && !known.error.startsWith('HTTP ')
    // A site read before sitemaps for news were looked for gets that look once.
    if (!unreachable && known.sitemapChecked !== true && known.url !== null) {
      const sitemap = await readNewsSitemap(origin, known.siteName ?? known.pageTitle ?? host, known.pageLanguage)
      return { ...known, sitemapChecked: true, feed: sitemap }
    }
    if (!unreachable) return known
  }
  return readSite(host, origin, month)
}

async function readSite(host: string, origin: string, month: string): Promise<Probe> {
  const result: Probe = {
    host,
    pageMonth: month,
    url: null,
    error: null,
    pageLanguage: null,
    siteName: null,
    pageTitle: null,
    description: null,
    feed: null,
  }
  let declared: string[] = []
  let linked: string[] = []
  let base = `${origin}/`
  try {
    const page = await fetchText(`${origin}/`, PAGE_ACCEPT)
    result.url = page.url
    base = page.url
    const { document } = parseHTML(page.text)
    const meta = (selector: string): string | null =>
      clean(document.querySelector(selector)?.getAttribute('content') ?? null)
    result.pageLanguage = clean(document.documentElement?.getAttribute('lang') ?? null)
    result.siteName = meta('meta[property="og:site_name"]')
    result.pageTitle = clean(document.querySelector('title')?.textContent ?? null)
    result.description = meta('meta[name="description"]') ?? meta('meta[property="og:description"]')
    ;({ declared, linked } = feedLinks(document, page.url))
  } catch (error) {
    // Many sites refuse a page to anything but a browser and still serve their feed.
    result.error = error instanceof Error ? error.message : String(error)
  }

  const candidates = [
    ...declared.slice(0, 4),
    ...linked.slice(0, 2),
    ...(declared.length === 0 ? usualFeedUrls(base) : []),
  ]
  for (const url of new Set(candidates)) {
    const feed = await readFeed(url)
    if (feed) {
      result.feed = feed
      break
    }
  }
  if (!result.feed && result.url !== null) {
    result.feed = await readNewsSitemap(
      new URL(result.url).origin,
      result.siteName ?? result.pageTitle ?? host,
      result.pageLanguage,
    )
    result.sitemapChecked = true
  }
  return result
}

export async function readFeed(url: string): Promise<FeedSample | null> {
  try {
    const response = await fetchText(url, FEED_ACCEPT)
    const feed = parseFeed(response.text)
    if (!feed) return null
    const items = feed.items
      .map((item) => ({ title: item.title.slice(0, 160), at: item.at }))
      .toSorted((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, KEPT_ITEMS)
    return { url: response.url, title: feed.title, language: feed.language, itemCount: feed.items.length, items }
  } catch {
    return null
  }
}

function monthsBetween(from: string, to: string): number {
  return monthIndex(to) - monthIndex(from)
}

function monthIndex(month: string): number {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(4))
}

function clean(value: string | null): string | null {
  const text = value?.replaceAll(/\s+/gu, ' ').trim().slice(0, 300)
  return text === undefined || text === '' ? null : text
}

/** The date of a feed's most recent item, or null when none is dated. */
export function latestAt(feed: FeedSample): number | null {
  const dates = feed.items.flatMap((item) => (item.at === null ? [] : [item.at]))
  return dates.length > 0 ? Math.max(...dates) : null
}

/** Whether the site's feed has something recent. */
export function isActive(site: Probe | undefined, days = ACTIVE_DAYS, now = Date.now()): boolean {
  if (!site?.feed) return false
  const latest = latestAt(site.feed)
  return latest !== null && latest > now - days * 86_400_000
}

/** How many of the kept items came out in the last week: how much the site publishes. */
export function weeklyItems(feed: FeedSample, now = Date.now()): number {
  return feed.items.filter((item) => item.at !== null && item.at > now - 7 * 86_400_000 && item.at <= now + 86_400_000)
    .length
}

/**
 * Whether a site declares a sitemap for news in its robots.txt: the list of its latest articles
 * that it gives search engines for news. Only publications keep one, so it says a site is one
 * without asking the model. The file is named after what it is for, on every site that has one.
 */
export type Signal = { host: string; newsSitemap: boolean | null }

export async function newsSitemap(host: string, origin: string): Promise<Signal> {
  const declared = await declaredNewsSitemaps(origin)
  return { host, newsSitemap: declared === null ? null : declared.length > 0 }
}
