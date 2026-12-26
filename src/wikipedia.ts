import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout } from 'node:timers/promises'
import { createGunzip } from 'node:zlib'

import { CACHE_DIR } from './cache.ts'
import { domainOf } from './directory.ts'

/**
 * The sites the articles of a Wikipedia lean on: its editors cite the press of their language,
 * regional and specialized, where Wikidata often has no item for it. Library catalogs and
 * databases are cited by every Wikipedia alike, so a site counts for a language when that
 * Wikipedia cites it far more than others do.
 */

/** The Wikipedias a language is compared with: small dumps, of languages far from each other. */
const COMPARED = ['ko', 'ar', 'pt']
/** The pages that must cite a site. */
const MIN_PAGES = 20
/** How many times larger its share of the citations must be than in each compared Wikipedia. */
const MIN_RATIO = 5
/** Hosts cited by fewer pages are not kept: most are cited once. */
const MIN_KEPT = 3

/** Public bodies and universities: cited as references, seldom something to follow. */
const OFFICIAL = /(?:^|\.)(?:gov|gob|gouv|gub|go|edu|ac|mil|re)(?:\.[a-z]{2})?$/u
const WIKIMEDIA =
  /(?:^|\.)(?:wikipedia|wikimedia|wikidata|wiktionary|wikisource|wikibooks|wikiquote|wikinews|mediawiki|toolforge|wmflabs)\.org$/u

type Citations = Record<string, number>

export async function citedByWikipedia(language: string, month: string): Promise<{ host: string; pages: number }[]> {
  const own = await citationsOf(language, month)
  const total = sum(own)
  const others: { hosts: Citations; total: number }[] = []
  for (const compared of COMPARED.filter((id) => id !== language)) {
    const hosts = await citationsOf(compared, month)
    others.push({ hosts, total: sum(hosts) })
  }
  const domains = new Map<string, { host: string; pages: number }>()
  for (const [host, pages] of Object.entries(own)) {
    if (pages < MIN_PAGES || OFFICIAL.test(host) || WIKIMEDIA.test(host)) continue
    const share = pages / total
    if (others.some((other) => share < MIN_RATIO * ((other.hosts[host] ?? 0) / other.total))) continue
    // One address per site: its domain when it is cited too, else the host cited most.
    const domain = domainOf(host)
    const kept = domains.get(domain)
    if (!kept || host === domain || (kept.host !== domain && pages > kept.pages)) domains.set(domain, { host, pages })
  }
  return [...domains.values()]
}

function sum(citations: Citations): number {
  return Object.values(citations).reduce((total, pages) => total + pages, 0)
}

/** How many pages of a Wikipedia cite each host, kept for the month: the dump itself is not. */
async function citationsOf(language: string, month: string): Promise<Citations> {
  const path = join(CACHE_DIR, month, 'sources', `wikipedia-${language}.tsv`)
  if (existsSync(path)) {
    const lines = readFileSync(path, 'utf8').split('\n')
    return Object.fromEntries(lines.map((line) => line.split('\t')).map(([host = '', pages]) => [host, Number(pages)]))
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const citations = await readDump(language)
      mkdirSync(dirname(path), { recursive: true })
      const lines = Object.entries(citations).map(([host, pages]) => `${host}\t${pages}`)
      writeFileSync(path, lines.join('\n'))
      return citations
    } catch (error) {
      if (attempt === 3) throw error
      await setTimeout(30_000 * attempt)
    }
  }
}

/** One link: its id, the page it is on, and the host written backwards ("https://com.example.www."). */
const LINK = /\(\d+,(\d+),'https?:\/\/([a-z\d.-]+?)\.?(?::\d+)?',/gu

/** Reads the dump as it downloads: hundreds of megabytes, five gigabytes for English. */
async function readDump(language: string): Promise<Citations> {
  const url = `https://dumps.wikimedia.org/${language}wiki/latest/${language}wiki-latest-externallinks.sql.gz`
  const response = await fetch(url, {
    headers: { 'User-Agent': 'top-feeds/1 (+https://github.com/MoOx/top-feeds)' },
  })
  if (!response.ok || !response.body) throw new Error(`${url}: HTTP ${response.status}`)
  const body = Readable.from(response.body)
  const text = createGunzip()
  body.on('error', (error) => {
    text.destroy(error)
  })
  body.pipe(text).setEncoding('latin1')
  // The links of a page mostly follow each other: remembering the last page of a host is enough.
  const hosts = new Map<string, { page: string; pages: number }>()
  let rest = ''
  for await (const chunk of text) {
    const read = rest + String(chunk)
    let end = 0
    for (const match of read.matchAll(LINK)) {
      end = match.index + match[0].length
      const [, page = '', reversed = ''] = match
      const host = reversed
        .split('.')
        .toReversed()
        .join('.')
        .replace(/^www\./u, '')
      const seen = hosts.get(host)
      if (!seen) hosts.set(host, { page, pages: 1 })
      else if (seen.page !== page) {
        seen.page = page
        seen.pages++
      }
    }
    // A link cut by the end of the chunk is read with the next one.
    rest = read.slice(Math.max(end, read.length - 4000))
  }
  if (hosts.size === 0) throw new Error(`${url}: no link read`)
  return Object.fromEntries(
    [...hosts]
      .filter(([host, { pages }]) => pages >= MIN_KEPT && /\.[a-z][a-z\d-]+$/u.test(host))
      .map(([host, { pages }]) => [host, pages]),
  )
}
