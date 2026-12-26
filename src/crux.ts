import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { CACHE_DIR, forEachLimit } from './cache.ts'
import type { CatalogList } from './config.ts'
import { hostOf } from './feed.ts'

/**
 * The Chrome UX Report's lists of the most visited sites, worldwide and country by country,
 * as published each month at github.com/zakird/crux-top-lists. A rank is a bucket: 1000 means
 * among the thousand most visited, 5000 among the five thousand, and so on.
 */

const RAW = 'https://raw.githubusercontent.com/zakird/crux-top-lists/main/data'

export type Candidate = {
  /** The host without "www.". */
  host: string
  /** The address to read it at. */
  origin: string
  /** Its best rank across the list's sources, weighted. Lower is more visited. */
  rank: number
  /** How many of the list's sources rank it, an area counted once: a site visited in several countries counts more. */
  presence: number
}

/** The month before the given date, as the lists name it: "202611". */
export function previousMonth(date = new Date()): string {
  const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1))
  return `${month.getUTCFullYear()}${String(month.getUTCMonth() + 1).padStart(2, '0')}`
}

async function download(list: string, month: string): Promise<string> {
  const path = join(CACHE_DIR, 'crux', `${list.replaceAll('/', '-')}-${month}.csv.gz`)
  if (!existsSync(path)) {
    const response = await fetch(`${RAW}/${list}/${month}.csv.gz`)
    if (!response.ok) throw new Error(`CrUX ${list} ${month}: HTTP ${response.status}`)
    mkdirSync(join(CACHE_DIR, 'crux'), { recursive: true })
    writeFileSync(path, Buffer.from(await response.arrayBuffer()))
  }
  return gunzipSync(readFileSync(path)).toString('utf8')
}

/** "m.example.com" is the mobile face of "example.com". */
function siteHost(origin: string): string {
  return hostOf(origin).replace(/^m\./u, '')
}

/** The rank some hosts have in every country the report covers, by host then country. */
export async function countryRanks(hosts: Set<string>, month: string): Promise<Map<string, Map<string, number>>> {
  const ranks = new Map<string, Map<string, number>>()
  const read = async (country: string): Promise<void> => {
    const code = country.toUpperCase()
    const csv = await download(`country/${country}`, month)
    for (const line of csv.split('\n')) {
      const comma = line.indexOf(',')
      // Tens of millions of lines: read by hand, a URL parser would take minutes.
      const host = line.slice(line.indexOf('//') + 2, comma).replace(/^(?:www\d?|m)\./u, '')
      if (!hosts.has(host)) continue
      const rank = Number(line.slice(comma + 1))
      const found = ranks.get(host) ?? new Map<string, number>()
      ranks.set(host, found)
      if (rank > 0 && rank < (found.get(code) ?? Infinity)) found.set(code, rank)
    }
  }
  await forEachLimit(await countriesCovered(month), 6, 'ranks by country', read)
  return ranks
}

/** The codes of the countries the report has a list for. */
async function countriesCovered(month: string): Promise<string[]> {
  const path = join(CACHE_DIR, month, 'sources', 'crux-countries.txt')
  if (!existsSync(path)) {
    const response = await fetch('https://api.github.com/repos/zakird/crux-top-lists/git/trees/main?recursive=1')
    if (!response.ok) throw new Error(`CrUX countries: HTTP ${response.status}`)
    const files = await response.text()
    const codes = [...files.matchAll(/data\/country\/(\w+)\/(\d+)\.csv\.gz/gu)].filter((file) => file[2] === month)
    if (codes.length === 0) throw new Error(`CrUX has no country for ${month}`)
    mkdirSync(join(CACHE_DIR, month, 'sources'), { recursive: true })
    writeFileSync(path, codes.map((file) => file[1]).join(' '))
  }
  return readFileSync(path, 'utf8').split(' ')
}

/** The sites of a catalog list, most visited first. */
export async function candidates(list: CatalogList, month: string): Promise<Candidate[]> {
  const sites = new Map<string, Candidate>()
  // The hosts already counted in each language area, or in each list without one.
  const seenIn = new Map<string, Set<string>>()
  for (const source of list.sources) {
    const csv = await download(source.list, month)
    const area = source.area ?? source.list
    const seenHere = seenIn.get(area) ?? new Set<string>()
    seenIn.set(area, seenHere)
    for (const line of csv.split('\n').slice(1)) {
      const [origin, rankText] = line.split(',')
      const rank = Number(rankText)
      if (!origin || !(rank > 0)) continue
      const host = siteHost(origin)
      if (!host || rank > source.maxRank) continue
      const weighted = rank * source.weight
      const known = sites.get(host)
      if (!known && source.presenceOnly) continue
      if (known) {
        if (weighted < known.rank && !source.presenceOnly) known.rank = weighted
        if (!seenHere.has(host)) known.presence += 1
        // The "www." or bare form over the mobile one, https over http.
        if (known.origin.startsWith('https://m.') && !/^https?:\/\/m\./u.test(origin)) {
          known.origin = origin.replace(/^http:/u, 'https:')
        }
      } else {
        sites.set(host, { host, origin: origin.replace(/^http:/u, 'https:'), rank: weighted, presence: 1 })
      }
      seenHere.add(host)
    }
  }
  return [...sites.values()].toSorted((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank
    if (a.presence !== b.presence) return b.presence - a.presence
    return a.host.localeCompare(b.host)
  })
}
