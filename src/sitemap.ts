import { XMLParser } from 'fast-xml-parser'

import { fetchText } from './feed.ts'
import type { FeedSample } from './probe.ts'

/**
 * The articles of a site without a feed, from its sitemap for news: the format search engines
 * read for news, every article of the last two days with its title and its date. A site
 * declares it in its robots.txt, so it is found without knowing the site. feeed reads it the
 * same way.
 */

type Node = Record<string, unknown>

const parser = new XMLParser({
  ignoreAttributes: true,
  processEntities: true,
  // oxlint-disable-next-line typescript/no-deprecated -- its replacement is a whole decoder of HTML entities to write.
  htmlEntities: true,
  parseTagValue: false,
  // "news:title" is read as "title": the prefix is the document's choice.
  removeNSPrefix: true,
  isArray: (name: string): boolean => name === 'url' || name === 'sitemap',
})

const KEPT_ITEMS = 12
/** How many sitemaps of an index are opened, the first ones, before giving up. */
const OPENED = 3

/** The sitemaps for news a site's robots.txt declares: their address says "news". */
export async function declaredNewsSitemaps(origin: string): Promise<string[] | null> {
  try {
    const robots = await fetchText(`${origin}/robots.txt`, 'text/plain,*/*;q=0.8')
    return [...robots.text.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gimu)]
      .flatMap((match) => match[1] ?? [])
      .filter((address) => /news/iu.test(address))
  } catch {
    return null
  }
}

/**
 * The site's articles as a feed would give them, or null when it has no sitemap for news with
 * any. A site with several editions declares one sitemap each: the one in the language of its
 * home page is taken, else the first.
 */
export async function readNewsSitemap(
  origin: string,
  title: string,
  language: string | null,
): Promise<FeedSample | null> {
  const declared = await declaredNewsSitemaps(origin)
  let first: FeedSample | null = null
  for (const address of (declared ?? []).slice(0, OPENED)) {
    const items = await articles(address, 1)
    if (items.length === 0) continue
    const sorted = items.toSorted((a, b) => b.at - a.at)
    const sample: FeedSample = {
      url: address,
      format: 'sitemap',
      title,
      language: sorted.find((item) => item.language !== null)?.language ?? null,
      itemCount: items.length,
      items: sorted.slice(0, KEPT_ITEMS).map((item) => ({ title: item.title.slice(0, 160), at: item.at })),
    }
    const wanted = language?.slice(0, 2).toLowerCase()
    if (wanted === undefined || sample.language?.startsWith(wanted) === true) return sample
    first ??= sample
  }
  return first
}

type Article = { url: string; title: string; at: number; language: string | null }

/** How many sitemaps of an index are read for all its articles, the first and the last: the same as feeed. */
const READ_AT_EACH_END = 4

/** Every article a sitemap for news lists, or an index of them. */
export async function sitemapArticles(address: string): Promise<Article[]> {
  const doc = await readXml(address)
  const index = isNode(doc) ? nodeOf(doc['sitemapindex']) : undefined
  if (!index) return articlesOf(doc)
  const children = list(index['sitemap']).map((child) => text(child['loc']))
  const read = new Set([...children.slice(0, READ_AT_EACH_END), ...children.slice(-READ_AT_EACH_END)])
  const found = await Promise.all([...read].map(async (child) => articlesOf(await readXml(child))))
  return found.flat()
}

/** A sitemap's articles, or those of the first sitemaps it lists when it is an index of them. */
async function articles(address: string, depth: number): Promise<Article[]> {
  const doc = await readXml(address)
  if (!isNode(doc)) return []
  const index = nodeOf(doc['sitemapindex'])
  if (index) {
    if (depth > 1) return []
    for (const child of list(index['sitemap']).slice(0, OPENED)) {
      const found = await articles(text(child['loc']), depth + 1)
      if (found.length > 0) return found
    }
    return []
  }
  return articlesOf(doc)
}

function articlesOf(doc: unknown): Article[] {
  if (!isNode(doc)) return []
  return list(nodeOf(doc['urlset'])?.['url']).flatMap((url): Article[] => {
    const news = nodeOf(url['news'])
    if (!news) return []
    const title = text(news['title']).replaceAll(/\s+/gu, ' ')
    const at = Date.parse(text(news['publication_date']))
    if (title === '' || Number.isNaN(at)) return []
    const language = text(nodeOf(news['publication'])?.['language']).toLowerCase()
    return [{ url: text(url['loc']), title, at, language: language === '' ? null : language }]
  })
}

/** The parsed document, or null when it could not be read or parsed. */
async function readXml(address: string): Promise<unknown> {
  try {
    const page = await fetchText(address, 'application/xml,text/xml;q=0.9,*/*;q=0.5')
    return parser.parse(page.text)
  } catch {
    return null
  }
}

function text(node: unknown): string {
  if (typeof node === 'string') return node.trim()
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return text(node[0])
  return isNode(node) ? text(node['#text']) : ''
}

function list(node: unknown): Node[] {
  return (Array.isArray(node) ? node : [node]).filter((item) => isNode(item))
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nodeOf(value: unknown): Node | undefined {
  return isNode(value) ? value : undefined
}
