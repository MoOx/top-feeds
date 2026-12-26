import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

import { CACHE_DIR, forEachLimit, JsonLines } from './cache.ts'

/**
 * The countries Wikidata gives the items whose official site is one of the catalogs', whatever
 * they are: a newspaper, but also a radio station, a club or a museum.
 */
export type Places = {
  host: string
  /** The item's country. */
  country: string[]
  /** The country it was first published in, or has its seat in. */
  other: string[]
  /** The territory it is in, when it has a code of its own: Hong Kong, Réunion, Puerto Rico. */
  territory: string[]
}

const BATCH = 150
const ENDPOINT = 'https://query.wikidata.org/sparql'

/** What Wikidata says of each host, kept for the month: a run only asks about new ones. */
export async function placesOf(hosts: string[], month: string): Promise<JsonLines<'Places'>> {
  const places = new JsonLines('Places', join(CACHE_DIR, month, 'places.jsonl'), (one) => one.host)
  // Anything else could not be written in a query.
  const missing = hosts.filter((host) => !places.get(host) && /^[a-z\d.-]+$/u.test(host))
  const batches: string[][] = []
  for (let start = 0; start < missing.length; start += BATCH) batches.push(missing.slice(start, start + BATCH))
  await forEachLimit(batches, 2, 'countries in Wikidata', async (batch) => {
    for (const one of await ask(batch)) places.add(one)
  })
  return places
}

async function ask(hosts: string[]): Promise<Places[]> {
  const found = new Map(hosts.map((host) => [host, { host, country: [], other: [], territory: [] } satisfies Places]))
  const byHost: Map<string, Places> = found
  const csv = await query(hosts.flatMap((host) => addressesOf(host)).map((address) => `<${address}>`))
  for (const line of csv.trim().split(/\r?\n/u).slice(1)) {
    const [site = '', kind, country = ''] = line.split(',')
    const places = byHost.get(new URL(site).hostname.replace(/^www\./u, ''))
    if (!places || !/^[A-Z]{2}$/u.test(country)) continue
    const list = kind === 'country' || kind === 'territory' ? places[kind] : places.other
    const code = currentCode(country)
    if (!list.includes(code)) list.push(code)
  }
  return [...byHost.values()]
}

/** Every way the home page of a host is written. A page under it is often a local branch of a foreign site. */
function addressesOf(host: string): string[] {
  return ['http://', 'https://', 'http://www.', 'https://www.'].flatMap((start) => [
    `${start}${host}`,
    `${start}${host}/`,
  ])
}

/** A territory is a place with a code of its own in a state with another: not Denmark, in a kingdom without one. */
async function query(addresses: string[]): Promise<string> {
  const text = `SELECT DISTINCT ?site ?kind ?country WHERE {
  VALUES ?site { ${addresses.join(' ')} }
  ?item wdt:P856 ?site .
  FILTER NOT EXISTS { ?item wdt:P576 ?end }
  { ?item wdt:P17 ?c . BIND("country" AS ?kind) }
  UNION { ?item wdt:P495 ?c . BIND("origin" AS ?kind) }
  UNION { ?item wdt:P291/wdt:P17 ?c . BIND("place" AS ?kind) }
  UNION { ?item wdt:P159/wdt:P17 ?c . BIND("seat" AS ?kind) }
  UNION {
    ?item (wdt:P159|wdt:P291)/wdt:P131* ?c . ?c wdt:P17 ?state .
    ?state wdt:P297 ?code . FILTER(?state != ?c) BIND("territory" AS ?kind)
  }
  ?c wdt:P297 ?country
}`
  for (let attempt = 1; ; attempt++) {
    const answer = await post(text)
    // An answer cut by the time limit still says 200, and ends with the error.
    if (answer?.startsWith('site,') === true && !answer.includes('Exception')) return answer
    if (attempt === 5) throw new Error('Wikidata did not answer about countries')
    await setTimeout(6000 * attempt)
  }
}

async function post(text: string): Promise<string | null> {
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Accept: 'text/csv', 'User-Agent': 'top-feeds/1 (+https://github.com/MoOx/top-feeds)' },
      body: new URLSearchParams({ query: text }),
      signal: AbortSignal.timeout(70_000),
    })
    return response.ok ? await response.text() : null
  } catch {
    return null
  }
}

/** The code in use today: East Germany's "DD" is "DE". */
export function currentCode(country: string): string {
  return new Intl.Locale(`und-${country.toUpperCase()}`).region ?? country.toUpperCase()
}
