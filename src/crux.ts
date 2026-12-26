import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

import { CACHE_DIR } from './cache.ts'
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

/** The ranks Chrome's report gives, each a bucket down to it. */
const BUCKETS = [1000, 5000, 10_000, 50_000, 100_000, 500_000, 1_000_000]

/**
 * Whether a site is read, down to a rank. A bucket is not sorted inside: down to 20,000, the bucket from
 * 10,000 to 50,000 has a quarter of its sites read, drawn by their names, so the same ones each month.
 */
function isWithin(host: string, rank: number, maxRank: number): boolean {
  if (rank <= maxRank) return true
  const above = BUCKETS[BUCKETS.indexOf(rank) - 1] ?? 0
  if (above >= maxRank) return false
  const draw = createHash('sha256').update(host).digest().readUInt32BE() / 2 ** 32
  return draw < (maxRank - above) / (rank - above)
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
      if (!host || !isWithin(host, rank, source.maxRank)) continue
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
