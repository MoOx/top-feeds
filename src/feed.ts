import { XMLParser } from 'fast-xml-parser'
import { parseHTML } from 'linkedom'

/** Downloads pages and feeds, finds the feeds a page points at, and reads RSS and Atom. */

/** Many sites only answer a browser. No cookies are sent. */
export const USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'

const TIMEOUT_MS = 12_000

export const FEED_ACCEPT =
  'application/atom+xml,application/rss+xml,application/rdf+xml,application/xml;q=0.9,text/xml;q=0.9,*/*;q=0.5'

const FEED_TYPES = new Set([
  'application/rss+xml',
  'application/atom+xml',
  'application/rdf+xml',
  'application/xml',
  'text/xml',
])

/** "rss", "atom", "feed" or "feeds" as a whole word of the path: "/feed/", not "/feedback". */
const FEED_PATH = /(?:^|[/._=-])(?:rss|atom|feeds?)(?:[/._?&-]|$)/iu

/** Where feeds usually live when a site declares none. */
const USUAL_PATHS = ['/feed', '/rss', '/rss.xml', '/atom.xml', '/feed.xml', '/index.xml']

/**
 * The text at an address, over https, and where redirects ended. A paywall's 402 still serves
 * the page when asked to.
 */
export async function fetchText(
  url: string,
  accept: string,
  { paywalled = false } = {},
): Promise<{ text: string; url: string }> {
  const address = url.replace(/^http:\/\//iu, 'https://')
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    const response = await fetch(address, { headers: { 'User-Agent': USER_AGENT, Accept: accept }, signal })
    if (!response.ok && !(paywalled && response.status === 402)) throw new Error(`HTTP ${response.status}`)
    return { text: await response.text(), url: response.url || address }
  } catch (error) {
    throw signal.aborted ? new Error('Timed out') : error
  }
}

/** The host of a web address. "www.example.com" and "example.com" are one site. */
export function hostOf(url: string): string {
  return URL.parse(url)?.hostname.replace(/^www\./u, '') ?? ''
}

/** The feeds a page declares in its head, and the links of its body that look like feeds. */
export function feedLinks(document: Document, pageUrl: string): { declared: string[]; linked: string[] } {
  const base = resolve(document.querySelector('base[href]')?.getAttribute('href'), pageUrl) ?? pageUrl
  const declared = new Set<string>()
  for (const link of document.querySelectorAll('link[rel][href]')) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/u)
    const type = (link.getAttribute('type') ?? '').toLowerCase().split(';')[0]?.trim() ?? ''
    if (!rel.includes('alternate') || !FEED_TYPES.has(type)) continue
    const url = resolve(link.getAttribute('href'), base)
    if (url && !isCommentsFeed(url, link.getAttribute('title') ?? '')) declared.add(url)
  }
  const linked = new Set<string>()
  for (const anchor of document.querySelectorAll('a[href]')) {
    const url = resolve(anchor.getAttribute('href'), base)
    if (!url || hostOf(url) !== hostOf(pageUrl) || isCommentsFeed(url, '') || declared.has(url)) continue
    if (FEED_PATH.test(url.replace(/^https?:\/\/[^/]+/iu, ''))) linked.add(url)
  }
  return { declared: [...declared], linked: [...linked] }
}

/** The usual feed addresses of a site, and of the section its home page redirects to. */
export function usualFeedUrls(pageUrl: string): string[] {
  const { origin } = new URL(pageUrl)
  const section = pageUrl.replace(/[?#].*$/u, '').replace(/\/+$/u, '')
  const urls = USUAL_PATHS.map((path) => origin + path)
  if (section !== origin && !/\.[a-z0-9]{2,5}$/iu.test(section)) {
    urls.push(`${section}/feed`, `${section}/rss`, `${section}.rss`)
  }
  return urls
}

/** Blogs declare a feed of their comments next to the one of their posts. */
function isCommentsFeed(url: string, title: string): boolean {
  return /\/comments(?:\/|$)/iu.test(url) || /\bcomment/iu.test(title)
}

/** An absolute http or https address, or null. */
function resolve(href: string | null | undefined, base: string): string | null {
  const url = href?.trim() ? URL.parse(href.trim(), base) : null
  return url && /^https?:$/u.test(url.protocol) ? url.href.replace(/#.*$/u, '') : null
}

/** A feed with all its articles, or null when it cannot be read. */
export async function readItems(url: string): Promise<ParsedFeed | null> {
  try {
    const page = await fetchText(url, FEED_ACCEPT)
    return parseFeed(page.text)
  } catch {
    return null
  }
}

type Node = Record<string, unknown>

export type ParsedFeed = {
  title: string
  language: string | null
  items: { url: string; title: string; at: number | null }[]
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  processEntities: true,
  // oxlint-disable-next-line typescript/no-deprecated -- its replacement is a whole decoder of HTML entities to write.
  htmlEntities: true,
  // Titles are text: "007" must not become the number 7.
  parseTagValue: false,
})

/** Reads an RSS 2.0, RSS 1.0 (RDF) or Atom document. Null when it is none, or has no item. */
export function parseFeed(xml: string): ParsedFeed | null {
  if (!/<(?:rss|feed|rdf:RDF)[\s>]/iu.test(xml.slice(0, 2000))) return null
  const doc: unknown = parser.parse(xml)
  if (!isNode(doc)) return null
  const rdf = nodeOf(doc['rdf:RDF'])
  const root = nodeOf(doc['feed']) ?? nodeOf(nodeOf(doc['rss'])?.['channel']) ?? nodeOf(rdf?.['channel'])
  if (!root) return null
  // RSS 1.0 lists its items beside the channel, RSS 2.0 inside it.
  const items = list(root['entry'] ?? root['item'] ?? rdf?.['item'])
    .map((item) => ({
      url: linkOf(item),
      title: plain(text(item['title'])),
      at: date(text(item['pubDate']) || text(item['dc:date']) || text(item['published']) || text(item['updated'])),
    }))
    .filter((item) => item.title !== '')
  if (items.length === 0) return null
  const language = text(root['language']) || text(root['dc:language']) || text(root['@_xml:lang']) || null
  return { title: plain(text(root['title'])), language, items }
}

/** An article's address: RSS writes it as text, Atom in an attribute, among other links; some feeds only have it as the id. */
function linkOf(item: Node): string {
  const written = text(item['link'])
  if (written !== '') return written
  const links = list(item['link'])
  const own = links.find((link) => (link['@_rel'] ?? 'alternate') === 'alternate') ?? links[0]
  return text(own?.['@_href']) || text(item['guid']) || text(item['id'])
}

/** An element's text, whether the parser gave a string or a node with attributes. */
function text(node: unknown): string {
  if (typeof node === 'string') return node.trim()
  if (typeof node === 'number' || typeof node === 'boolean') return String(node)
  if (Array.isArray(node)) return text(node[0])
  return isNode(node) ? text(node['#text']) : ''
}

/** The elements of a name: the parser gives one as an object, several as an array. */
function list(node: unknown): Node[] {
  return (Array.isArray(node) ? node : [node]).filter((item) => isNode(item))
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nodeOf(value: unknown): Node | undefined {
  return isNode(value) ? value : undefined
}

/** The text of an HTML fragment, as one line. */
function plain(html: string): string {
  const value = /[<&]/u.test(html)
    ? (parseHTML(`<html><body>${html}</body></html>`).document.body.textContent ?? '')
    : html
  return value.replaceAll(/\s+/gu, ' ').trim()
}

function date(value: string): number | null {
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : at
}
