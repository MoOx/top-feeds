import type { Site } from './api.ts'
import type { JsonLines } from './cache.ts'
import { LISTS } from './config.ts'
import { countryRanks } from './crux.ts'
import { currentCode, placesOf } from './places.ts'
import type { Places } from './places.ts'
import { hostOfUrl, wikidataRows } from './sources.ts'
import type { WikidataRow } from './sources.ts'

/**
 * The country a publication comes from, not those it is read in, told by three clues: what
 * Wikidata says of it, else its national domain, else the country where Chrome's report ranks it
 * far above every other. No country rather than a doubtful one: when Wikidata and the domain
 * disagree (the Spanish edition of an American magazine), nothing is said.
 */

export type CountryClue = 'wikidata' | 'domain' | 'chrome'
export type Origin = { country: string; from: CountryClue }

/**
 * A national domain counts when this share of the sites Wikidata places under it are from its
 * country: ".fr" and ".ca" do, ".tv", ".io" or ".co", sold to everyone, do not.
 */
const MIN_AGREEMENT = 0.9
/** The sites needed to judge a domain such as ".com.co" by itself, and a whole ".co". */
const MIN_SITES = { suffix: 10, whole: 5 }
/** How many times better a site must rank in its country than in any other, and the rank it needs there. */
const MIN_LEAD = 10
const MAX_RANK = 50_000
/**
 * Few people of some countries are counted, and foreign sites lead there by chance: a country's
 * ranks count in a catalog when this share of the sites they place there, among those whose
 * country another clue gives, are from it. One wrong site is let pass: Wikidata has mistakes too.
 */
const MIN_RANK_AGREEMENT = 0.9
const MIN_RANKED_SITES = 3

type Count = { sites: number; agreeing: number }

function count(counts: Map<string, Count>, key: string, isAgreeing: boolean): void {
  const found = counts.get(key) ?? { sites: 0, agreeing: 0 }
  counts.set(key, found)
  found.sites++
  if (isAgreeing) found.agreeing++
}

function agrees(found: Count | undefined, minSites: number, share: number): boolean {
  return found !== undefined && found.sites >= minSites && found.agreeing >= share * found.sites
}

/** National domains, trusted as far as the sites Wikidata knows under them bear them out. */
class NationalDomains {
  private readonly counts = new Map<string, Count>()

  public constructor(known: Map<string, Set<string>>) {
    for (const [host, countries] of known) {
      const own = countryOfDomain(host)
      if (own === undefined || countries.size !== 1) continue
      for (const part of new Set([suffixOf(host), lastLabel(host)])) count(this.counts, part, countries.has(own))
    }
  }

  /** Whether a host's domain tells its country, is sold to everyone, or is too rare to say. */
  public judge(host: string): 'national' | 'sold' | 'unknown' {
    if (countryOfDomain(host) === undefined) return 'sold'
    const suffix = this.counts.get(suffixOf(host))
    const judged = suffix && suffix.sites >= MIN_SITES.suffix ? suffix : this.counts.get(lastLabel(host))
    if (!judged || judged.sites < MIN_SITES.whole) return 'unknown'
    return agrees(judged, MIN_SITES.whole, MIN_AGREEMENT) ? 'national' : 'sold'
  }
}

/** What is known of the countries of some sites. */
export type Clues = {
  places: JsonLines<'Places'>
  domains: NationalDomains
  /** The rank of each host in each country. */
  ranks: Map<string, Map<string, number>>
}

export async function readClues(sites: string[], month: string): Promise<Clues> {
  const hosts = [...new Set(sites.flatMap((site) => hostOfUrl(site) ?? []))]
  return {
    places: await placesOf(hosts, month),
    domains: new NationalDomains(wikidataCountries(await wikidataRows(month))),
    ranks: await countryRanks(new Set(hosts), month),
  }
}

/** Where the sites of a catalog come from, by the address of their home page: those it can tell. */
export function originsOf(sites: string[], { places, domains, ranks }: Clues): Map<string, Origin> {
  const origins = new Map<string, Origin>()
  const leaders = new Map<string, string>()
  const counts = new Map<string, Count>()
  for (const site of new Set(sites)) {
    const host = hostOfUrl(site)
    if (host === null) continue
    const given = givenCountries(places.get(host))
    const judged = domains.judge(host)
    const domain = judged === 'national' ? countryOfDomain(host) : undefined
    const leading = leadingCountry(ranks.get(host))
    // Several countries in Wikidata: another clue may choose between them, not add one.
    if (given.size > 0) {
      const chosen = given.size === 1 ? [...given][0] : (domain ?? furthestAhead(ranks.get(host), given))
      const isAgreed = chosen !== undefined && given.has(chosen) && (domain === undefined || domain === chosen)
      if (isAgreed) origins.set(site, { country: chosen, from: 'wikidata' })
    } else if (domain !== undefined) {
      origins.set(site, { country: domain, from: 'domain' })
    } else if (leading !== undefined && judged === 'sold') {
      // Under the domain of a country too small to be judged, ranks would name a larger neighbor.
      leaders.set(site, leading)
    }
    const origin = origins.get(site)
    if (origin && leading !== undefined) count(counts, leading, origin.country === leading)
  }
  for (const [site, country] of leaders) {
    const { sites: judged, agreeing } = counts.get(country) ?? { sites: 0, agreeing: 0 }
    const isTrusted =
      agreeing >= MIN_RANKED_SITES && judged - agreeing <= Math.max(1, judged * (1 - MIN_RANK_AGREEMENT))
    if (isTrusted) origins.set(site, { country, from: 'chrome' })
  }
  return origins
}

/**
 * The countries Wikidata leaves possible: one when it is sure. A territory with its own code is
 * more precise than the state it belongs to; a country its seat or its origin contradicts is not sure.
 */
function givenCountries(places: Places | undefined): Set<string> {
  if (!places) return new Set()
  const { country, other, territory } = places
  // Offices in several countries say nothing of the territory being the one it is from.
  const states = new Set([...country, ...other].filter((code) => !territory.includes(code)))
  if (territory.length === 1 && states.size <= 1) return new Set(territory)
  const both = country.filter((code) => other.includes(code))
  if (both.length === 1) return new Set(both)
  return new Set([...country, ...other])
}

/** The countries the catalogs read: large enough for their ranks to be compared with each other. */
const READ = new Set(
  Object.values(LISTS)
    .flatMap((list) => list.sources)
    .flatMap((source) => /^country\/(\w+)$/u.exec(source.list)?.[1]?.toUpperCase() ?? []),
)

/** How many sites of a catalog come from each country, each site once, the most first. */
export function countCountries(sites: Site[]): { country: string; sites: number }[] {
  const byCountry = new Map<string, Set<string>>()
  for (const { country, site } of sites) {
    if (country !== undefined) byCountry.set(country, (byCountry.get(country) ?? new Set()).add(site))
  }
  return [...byCountry]
    .map(([country, found]) => ({ country, sites: found.size }))
    .toSorted((a, b) => (a.sites === b.sites ? a.country.localeCompare(b.country) : b.sites - a.sites))
}

/** The countries of the items at a site's home page: one under a path is often a local branch of a foreign site. */
function wikidataCountries(rows: WikidataRow[]): Map<string, Set<string>> {
  const known = new Map<string, Set<string>>()
  for (const { site, country } of rows) {
    const host = hostOfUrl(site)
    if (host === null || !country || new URL(site).pathname.length > 1) continue
    known.set(host, (known.get(host) ?? new Set()).add(currentCode(country)))
  }
  return known
}

function lastLabel(host: string): string {
  return host.slice(host.lastIndexOf('.') + 1)
}

/** What a site is registered under: "com.br" for "folha.uol.com.br", "fr" for "lemonde.fr". */
function suffixOf(host: string): string {
  const labels = host.split('.')
  return labels.slice(labels.length > 2 && (labels.at(-2)?.length ?? 0) <= 3 ? -2 : -1).join('.')
}

function countryOfDomain(host: string): string | undefined {
  const label = lastLabel(host)
  if (!/^[a-z]{2}$/u.test(label)) return undefined
  // The one national domain that is not its country's ISO code.
  return label === 'uk' ? 'GB' : label.toUpperCase()
}

/** The country far ahead of the others read, when no smaller one ranks the site even better. */
function leadingCountry(ranks: Map<string, number> | undefined): string | undefined {
  const first = furthestAhead(ranks, READ)
  const rank = first === undefined ? undefined : ranks?.get(first)
  if (ranks === undefined || rank === undefined) return undefined
  return [...ranks.values()].some((other) => other < rank) ? undefined : first
}

/** Among some countries, the one that ranks the site far better than each other one does. */
function furthestAhead(ranks: Map<string, number> | undefined, countries: Set<string>): string | undefined {
  const [first, second] = [...(ranks ?? [])]
    .filter(([country]) => countries.has(country))
    .toSorted((a, b) => a[1] - b[1])
  if (!first || first[1] > MAX_RANK || first[1] * MIN_LEAD > (second?.[1] ?? Infinity)) return undefined
  return first[0]
}
