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
  /** How many of the list's sources rank it: a site visited in several countries counts more. */
  presence: number
}

/** The month before the given date, as the lists name it: "202611". */
export function previousMonth(date = new Date()): string {
  const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1))
  return `${month.getUTCFullYear()}${String(month.getUTCMonth() + 1).padStart(2, '0')}`
}

async function download(list: string, month: string): Promise<string> {
  const path = join(CACHE_DIR, 'crux', `${list.replace(/\//g, '-')}-${month}.csv.gz`)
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
  return hostOf(origin).replace(/^m\./, '')
}

/** The sites of a catalog list, most visited first. */
export async function candidates(list: CatalogList, month: string): Promise<Candidate[]> {
  const sites = new Map<string, Candidate>()
  for (const source of list.sources) {
    const csv = await download(source.list, month)
    const seenHere = new Set<string>()
    for (const line of csv.split('\n').slice(1)) {
      const [origin, rankText] = line.split(',')
      const rank = Number(rankText)
      if (!origin || !(rank > 0) || rank > source.maxRank) continue
      const host = siteHost(origin)
      if (!host) continue
      const weighted = rank * source.weight
      const known = sites.get(host)
      if (!known && source.presenceOnly) continue
      if (!known) {
        sites.set(host, { host, origin: origin.replace(/^http:/, 'https:'), rank: weighted, presence: 1 })
      } else {
        if (weighted < known.rank && !source.presenceOnly) known.rank = weighted
        if (!seenHere.has(host)) known.presence += 1
        // The "www." or bare form over the mobile one, https over http.
        if (/^https:\/\/m\./.test(known.origin) && !/^https?:\/\/m\./.test(origin)) {
          known.origin = origin.replace(/^http:/, 'https:')
        }
      }
      seenHere.add(host)
    }
  }
  return [...sites.values()].sort((a, b) => a.rank - b.rank || b.presence - a.presence || a.host.localeCompare(b.host))
}
