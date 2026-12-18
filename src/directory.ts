import { parseHTML } from 'linkedom'

import { ACTIVE_DAYS } from './config.ts'
import { fetchText, hostOf } from './feed.ts'
import { latestAt, readFeed, type FeedSample } from './probe.ts'

/**
 * The feeds of a site's sections. Large sites keep one feed per section (sports, golf, travel)
 * and list them on a page of their own, linked from the home page as "RSS" or kept at a usual
 * address such as /rss. That page is found the same way on every site.
 */

export type Directory = {
  host: string
  /** The month it was looked for, as "202611": a site may add its page later. */
  month: string
  /** The page that lists the site's feeds, or null when none was found. */
  page: string | null
  /** The feeds of that page that published in the last 90 days. */
  feeds: FeedSample[]
  /** For a large site without such a page: its sections were tried for a feed of their own. */
  menuChecked?: boolean
}

/** Where sites usually list their feeds. */
const USUAL_PAGES = ['/rss', '/rss/', '/feeds', '/flux-rss', '/services/rss', '/rss.html', '/rss-feeds']
/** A link to such a page: its text or address says RSS or feeds. */
const DIRECTORY_LINK = /\brss\b|\bflux\b|\bfeeds?\b|syndication/iu
/** A page lists feeds when it links to at least that many. */
const MIN_LINKS = 3
/** The first feeds of a page read: some list thousands, one per tag. */
const MAX_FEEDS = 60
/** The sections of a menu tried, and those the form of their address is learnt on. */
const MAX_SECTIONS = 30
const TRIED_SECTIONS = 4
/** Words of a feed's address that say it is a feed, not what it is about. */
const FEED_WORDS = new Set(['rss', 'feed', 'feeds', 'atom', 'xml', 'index', 'full'])
const PAGE_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'
const DAY_MS = 86_400_000

/**
 * A site's feeds of sections. A large site without a page of feeds has the sections of its menu
 * tried, at the addresses sites usually give them.
 */
export async function findDirectory(
  host: string,
  origin: string,
  month: string,
  { large, mainFeed }: { large: boolean; mainFeed: string },
): Promise<Directory> {
  const pages = new Set<string>()
  let menu: string[] = []
  try {
    const home = await fetchText(`${origin}/`, PAGE_ACCEPT)
    const { document } = parseHTML(home.text)
    menu = sectionsOf(document, home.url)
    for (const anchor of document.querySelectorAll('a[href]')) {
      const href = anchor.getAttribute('href') ?? ''
      const url = URL.parse(href, home.url)
      if (!url || !sameSite(url.hostname, home.url)) continue
      if (DIRECTORY_LINK.test(`${anchor.textContent ?? ''} ${url.pathname}`)) pages.add(url.href.replace(/#.*$/u, ''))
    }
  } catch {
    // The usual addresses are still tried.
  }
  for (const path of USUAL_PAGES) pages.add(origin + path)
  for (const page of [...pages].slice(0, 8)) {
    const links = await feedLinksOf(page)
    if (links.length < MIN_LINKS) continue
    const feeds: FeedSample[] = []
    const queue = links.slice(0, MAX_FEEDS).values()
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (const link of queue) {
          const feed = await readFeed(link)
          if (feed && isRecent(feed) && !feeds.some((known) => known.url === feed.url)) feeds.push(feed)
        }
      }),
    )
    if (feeds.length < MIN_LINKS) continue
    // In the order the page lists them: the main feed usually comes first.
    feeds.sort((a, b) => links.indexOf(a.url) - links.indexOf(b.url))
    return { host, month, page, feeds }
  }
  if (!large) return { host, month, page: null, feeds: [] }
  return { host, month, page: null, feeds: await sectionFeeds(menu, mainFeed), menuChecked: true }
}

/** The sections a home page's menu links to: "/sport", "/culture/livres", in their order. */
function sectionsOf(document: Document, pageUrl: string): string[] {
  const sections = new Set<string>()
  const { origin } = new URL(pageUrl)
  const anchors = document.querySelectorAll('nav a[href], header a[href], [role="navigation"] a[href]')
  for (const anchor of anchors) {
    const url = URL.parse(anchor.getAttribute('href') ?? '', pageUrl)
    if (!url || url.origin !== origin) continue
    const path = url.pathname.replace(/\/+$/u, '')
    // One or two words of a path, not an article, a file or the home page.
    if (/^(?:\/[\p{L}\p{N}_-]{2,40}){1,2}$/u.test(path) && !/\d{4,}/u.test(path)) sections.add(origin + path)
  }
  return [...sections].slice(0, MAX_SECTIONS)
}

/**
 * Where a section keeps its feed, from the usual forms and from the site's own main feed:
 * "/rss/une.xml" suggests "/rss/sport.xml".
 */
function shapesOf(mainFeed: string): Shape[] {
  const shapes = [
    (section: string): string => `${section}/rss`,
    (section: string): string => `${section}/feed`,
    (section: string): string => `${section}/rss.xml`,
    (section: string): string => `${section}/feed.xml`,
  ]
  const main = URL.parse(mainFeed)
  if (!main) return shapes
  // Each word of the feed's last segment that names its subject, "une" in "rss-une.xml", in turn.
  const segments = main.pathname.split('/')
  const last = segments.pop() ?? ''
  const words = last.split(/([._-])/u)
  for (const [index, word] of words.entries()) {
    if (!/^\p{L}{2,}$/u.test(word) || FEED_WORDS.has(word.toLowerCase())) continue
    shapes.push((section) => {
      const slug = section.split('/').at(-1) ?? ''
      return `${main.origin}${[...segments, words.with(index, slug).join('')].join('/')}${main.search}`
    })
  }
  return shapes
}

type Shape = (section: string) => string

/** The form of address a site gives its sections' feeds, learnt on its first sections. */
async function learnShape(sections: string[], shapes: Shape[]): Promise<Shape | null> {
  for (const section of sections.slice(0, TRIED_SECTIONS)) {
    for (const shape of shapes) {
      const feed = await readFeed(shape(section))
      if (feed && isRecent(feed)) return shape
    }
  }
  return null
}

function firstTitle(feed: FeedSample): string {
  return feed.items[0]?.title ?? ''
}

/** The feeds of a site's sections, when one form of address gives them. */
async function sectionFeeds(sections: string[], mainFeed: string): Promise<FeedSample[]> {
  const shape = await learnShape(sections, shapesOf(mainFeed))
  if (!shape) return []
  const feeds: FeedSample[] = []
  const queue = sections.values()
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (const section of queue) {
        const feed = await readFeed(shape(section))
        if (feed && isRecent(feed) && feed.url !== mainFeed) feeds.push(feed)
      }
    }),
  )
  // Some sites answer every such address with the same feed: those are one feed, not sections.
  const distinct = feeds.filter(
    (feed, index) => feeds.findIndex((other) => firstTitle(other) === firstTitle(feed)) === index,
  )
  if (distinct.length < MIN_LINKS || distinct.length < feeds.length / 2) return []
  distinct.sort(
    (a, b) => sections.findIndex((one) => a.url.startsWith(one)) - sections.findIndex((one) => b.url.startsWith(one)),
  )
  return distinct
}

/** The links of a page that may be feeds of the same site, in their order. */
async function feedLinksOf(page: string): Promise<string[]> {
  try {
    const response = await fetchText(page, PAGE_ACCEPT, { paywalled: true })
    if (!/<html|<!doctype html/iu.test(response.text.slice(0, 3000))) return []
    const { document } = parseHTML(response.text)
    const links = new Set<string>()
    for (const anchor of document.querySelectorAll('a[href]')) {
      const url = URL.parse(anchor.getAttribute('href') ?? '', response.url)
      if (!url || !/^https?:$/u.test(url.protocol) || !sameSite(url.hostname, response.url)) continue
      const address = url.href.replace(/#.*$/u, '')
      if (address === response.url) continue
      if (/(?:^|[/._-])(?:rss|atom|feeds?)(?:[/._?&-]|$)|\.xml$/iu.test(url.pathname + url.search)) links.add(address)
    }
    return [...links]
  } catch {
    return []
  }
}

/** The same site, or one of its subdomains: feeds.example.com for www.example.com. */
function sameSite(hostname: string, pageUrl: string): boolean {
  const domain = domainOf(hostOf(pageUrl))
  const host = hostname.replace(/^www\./u, '')
  return host === domain || host.endsWith(`.${domain}`)
}

/** The domain a host was registered under: "video.lefigaro.fr" gives "lefigaro.fr", "news.bbc.co.uk" "bbc.co.uk". */
export function domainOf(host: string): string {
  const parts = host.split('.')
  // "example.co.uk" keeps three labels, "example.com" two.
  const kept = parts.length > 2 && (parts.at(-2)?.length ?? 0) <= 3 && (parts.at(-1)?.length ?? 0) === 2 ? 3 : 2
  return parts.slice(-kept).join('.')
}

function isRecent(feed: FeedSample): boolean {
  const at = latestAt(feed)
  return at !== null && Date.now() - at < ACTIVE_DAYS * DAY_MS
}
