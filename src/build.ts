import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

import type { Catalog, CatalogIndex, Section as ApiSection, Site as ApiSite } from './api.ts'
import { API_DIR, CACHE_DIR, forEachLimit, JsonLines, REPORT_DIR } from './cache.ts'
import {
  check,
  checkSection,
  CHECK_VERSION,
  classify,
  kind,
  KIND_VERSION,
  PROMPT_VERSION,
  section,
  SECTION_CHECK_VERSION,
  SECTION_VERSION,
  setRest,
  vet,
  VET_VERSION,
} from './classify.ts'
import type { Check, Section, Verdict } from './classify.ts'
import {
  ACTIVE_DAYS,
  ACTIVE_DAYS_BY_CATEGORY,
  CATEGORIES,
  DEFAULT_MODEL,
  DEFAULT_TOP,
  LISTS,
  LONGEST_ACTIVE_DAYS,
  ODDS_CATEGORIES,
  OTHER,
} from './config.ts'
import type { CatalogList } from './config.ts'
import { isComplete, measureCoverage } from './coverage.ts'
import type { Coverage } from './coverage.ts'
import { candidates, previousMonth } from './crux.ts'
import type { Candidate } from './crux.ts'
import { domainOf, findDirectory } from './directory.ts'
import { findIcon } from './icon.ts'
import { overrideFor } from './overrides.ts'
import { isActive, newsSitemap, probe, screen, weeklyItems } from './probe.ts'
import type { Probe } from './probe.ts'
import { isTraditionalChinese, nameOf } from './scripts.ts'
import { knownSites } from './sources.ts'
import type { Known } from './sources.ts'
import { parse } from './validate.ts'

/**
 * Builds the catalog of sites to follow, one file per list (a language, or the international
 * one), from the most visited sites of the Chrome UX Report:
 *
 *   npm run build -- [list...] [--top 50] [--model qwen3:8b] [--month 202611] [--limit 200] [--read-only]
 *
 * Every slow step keeps its answers in .cache: running it again with another --top only writes
 * the files again, and a new month only reads known feeds and asks the model about new sites. --read-only stops after reading the sites, to classify them later.
 */

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    top: { type: 'string' },
    model: { type: 'string' },
    month: { type: 'string' },
    limit: { type: 'string' },
    'read-only': { type: 'boolean' },
    'no-crux': { type: 'boolean' },
    // Leaves the machine half free: the model rests as long as it worked, one question at a time.
    gentle: { type: 'boolean' },
  },
})

const top = Number(values.top ?? DEFAULT_TOP)
const model = values.model ?? DEFAULT_MODEL
if (values.gentle === true) setRest(1)
// Telling a publication from a shop or an organization needs the larger model: with qwen3:14b, 45 of 190 wrong sites pass instead of 103.
const KIND_MODEL = 'qwen3:14b'
/** Chrome's rank under which a site counts as large. */
const LARGE_RANK = 10_000
const limit = values.limit ? Number(values.limit) : Infinity
const lists = (positionals.length > 0 ? positionals : Object.keys(LISTS)).map((id) => {
  const list = LISTS[id]
  if (!list) throw new Error(`No list "${id}". Lists: ${Object.keys(LISTS).join(', ')}`)
  return list
})

/** A site to look at: from the visits Chrome counts, from the other sources, or both. */
type Site = Candidate & { known?: Known }

/**
 * Sites only the open data knows are many, most of them small or gone: those few Wikipedias
 * write about are left out, as are, among those it does not call publications, those even
 * fewer do.
 */
const MIN_LINKS = { publication: 2, other: 5 }

type Entry = {
  name: string
  host: string
  site: string
  /** Its feed, or its sitemap for news when it has no feed. */
  feed: string
  sitemap: boolean
  language: string
  category: string
  rank: number
  presence: number
  weekly: number
  titles: string[]
  links: number
  shared: number
  /** How many follow its author on GitHub. */
  followers: number
  /** Where it was found: "crux", then the other sources. */
  from: string[]
  /** What the second look said of its category: null when it was not asked. */
  check: boolean | null
  /** The model's category, tried when the second look refuses the one a source gave. */
  alternatives: string[]
  /**
   * A source names it as a publication: the second look only chooses between the source's
   * category and the model's, and never leaves it out. Adult, pirated and gambling sites still are.
   */
  trusted: boolean
  /** It writes in the other script of the list's language: listed after those in the list's own. */
  otherScript: boolean
}

type Found = { funnel: Funnel; ranked: Entry[]; rejected: Entry[] }

type Funnel = Record<string, number>

async function main(): Promise<void> {
  const [first] = lists
  if (!first) throw new Error('No catalog to build')
  const month = values.month ?? (await availableMonth(first))
  const dir = join(CACHE_DIR, month)
  const screenings = new JsonLines('Screening', join(dir, 'screen.jsonl'), (s) => s.host)
  const probes = new JsonLines('Probe', join(dir, 'probe.jsonl'), (p) => p.host)
  const known = earlierProbes(month)
  // A site's nature does not change with the month: the model's answers are kept for good.
  const verdicts = new JsonLines('Verdict', join(CACHE_DIR, 'classify.jsonl'), (v) =>
    verdictKey(v.host, v.model, v.prompt, v.feedUrl),
  )
  const checks = new JsonLines('Check', join(CACHE_DIR, 'check.jsonl'), (c) =>
    checkKey(c.host, c.model, c.prompt, c.feedUrl, c.category),
  )

  const vettings = new JsonLines('Vetting', join(CACHE_DIR, 'vet.jsonl'), (v) =>
    verdictKey(v.host, v.model, v.prompt, v.feedUrl),
  )

  const signals = new JsonLines('Signal', join(dir, 'signals.jsonl'), (s) => s.host)
  // An icon found is kept for good, a missing one is looked for again the next month.
  const icons = new JsonLines('Icon', join(CACHE_DIR, 'icon.jsonl'), (i) => i.host)
  // A site's page of feeds is looked for each month, what each feed is about is kept for good.
  const directories = new JsonLines('Directory', join(dir, 'directory.jsonl'), (d) => d.host)
  const sections = new JsonLines('Section', join(CACHE_DIR, 'section.jsonl'), (s) =>
    sectionKey(s.host, s.model, s.prompt, s.feedUrl),
  )
  // What a main feed holds of its sections is measured again each month: a site can change its feeds.
  const coverages = new JsonLines('Coverage', join(dir, 'coverage.jsonl'), (c) => coverageKey(c.host, c.feed))
  const kinds = new JsonLines('Kind', join(CACHE_DIR, 'kind.jsonl'), (k) =>
    verdictKey(k.host, k.model, k.prompt, k.feedUrl),
  )

  for (const list of lists) {
    const sites = await sitesOf(list, month)
    console.error(
      `${list.id}: ${sites.length} sites, ${sites.filter((site) => site.known).length} known to other sources`,
    )

    await forEachLimit(
      sites.filter((site) => !screenings.get(site.host)),
      64,
      `${list.id} screen`,
      async (site) => {
        screenings.add(await screen(site.host))
      },
    )
    const reachable = sites.filter(
      (site) => screenings.get(site.host)?.verdict !== 'blocked' && !overrideFor(site.host).exclude,
    )
    await forEachLimit(
      reachable.filter((site) => {
        const read = probes.get(site.host)
        const feed = givenFeed(site, read)
        if (!read) return true
        // Read before sitemaps for news were looked for: they are, once.
        if (!read.feed && read.url !== null && read.sitemapChecked !== true) return true
        return feed !== undefined && read.feed?.url !== feed
      }),
      48,
      `${list.id} read`,
      async (site) => {
        probes.add(
          await probe(site.host, site.origin, month, known.get(site.host), givenFeed(site, probes.get(site.host))),
        )
      },
    )
    if (values['read-only']) continue
    const active = reachable.filter((site) => isActive(probes.get(site.host), LONGEST_ACTIVE_DAYS))
    await forEachLimit(
      active.filter((site) => {
        const feed = probes.get(site.host)?.feed
        return feed && !verdictOf(verdicts, site.host, feed.url)
      }),
      2,
      `${list.id} classify`,
      async (site) => {
        try {
          verdicts.add(await classify(readOf(probes, site.host), model))
        } catch (error) {
          console.error(`${site.host}: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    )

    // Sites no source vouches for: a sitemap for news says they are publications, else the model is asked.
    const unvouched = active.filter((site) => !site.known?.publication && !overrideFor(site.host).category)
    await forEachLimit(
      unvouched.filter((site) => !signals.get(site.host)),
      32,
      `${list.id} news sitemap`,
      async (site) => {
        signals.add(await newsSitemap(site.host, originOf(probes.get(site.host), site)))
      },
    )
    await forEachLimit(
      unvouched.filter((site) => {
        const feed = probes.get(site.host)?.feed
        if (!feed || signals.get(site.host)?.newsSitemap) return false
        const verdict = verdictOf(verdicts, site.host, feed.url)
        if (!verdict?.editorial || (list.language && verdict.language !== list.language)) return false
        return !kinds.get(verdictKey(site.host, KIND_MODEL, KIND_VERSION, feed.url))
      }),
      2,
      `${list.id} kind`,
      async (site) => {
        try {
          kinds.add(await kind(readOf(probes, site.host), KIND_MODEL))
        } catch (error) {
          console.error(`${site.host}: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    )

    const found = collect(list, sites, screenings, probes, verdicts, signals, kinds)
    // The first sites of each category get a second look, until enough of them are confirmed.
    // A second pass gives a site the second look refused its source's category the model's.
    for (const pass of [1, 2]) {
      if (pass === 2) {
        for (const entry of found.ranked) {
          const [next] = entry.alternatives
          if (next === undefined || checkOf(checks, entry.host, entry.feed, entry.category)?.fits !== false) continue
          entry.category = next
          entry.alternatives = entry.alternatives.slice(1)
          entry.check = null
        }
      }
      for (const category of CATEGORIES) {
        const inCategory = found.ranked.filter((entry) => entry.category === category.id)
        let next = 0
        let confirmed = 0
        while (confirmed < top && next < inCategory.length) {
          const batch = inCategory.slice(next, next + top - confirmed)
          next += batch.length
          await forEachLimit(
            batch.filter((entry) => !entry.check && !checkOf(checks, entry.host, entry.feed, category.id)),
            2,
            `${list.id} check ${category.id}`,
            async (entry) => {
              try {
                checks.add(await check(readOf(probes, entry.host), category.id, model))
              } catch (error) {
                console.error(`${entry.host}: ${error instanceof Error ? error.message : String(error)}`)
              }
            },
          )
          confirmed += batch.filter((entry) => entry.check).length
          const fitting = batch.filter((entry) => {
            if (entry.check) return false
            const checked = checkOf(checks, entry.host, entry.feed, category.id)
            // A trusted site is kept in the last category it can be given.
            entry.check = checked ? checked.fits || (entry.trusted && entry.alternatives.length === 0) : null
            return entry.check
          })
          await forEachLimit(
            fitting.filter((entry) => !vettings.get(verdictKey(entry.host, model, VET_VERSION, entry.feed))),
            2,
            `${list.id} vet ${category.id}`,
            async (entry) => {
              try {
                vettings.add(await vet(readOf(probes, entry.host), model))
              } catch (error) {
                console.error(`${entry.host}: ${error instanceof Error ? error.message : String(error)}`)
              }
            },
          )
          for (const entry of fitting) {
            const vetting = vettings.get(verdictKey(entry.host, model, VET_VERSION, entry.feed))
            entry.check = vetting
              ? !vetting.piracy && !(vetting.gambling && !ODDS_CATEGORIES.includes(category.id))
              : null
            if (entry.check) confirmed += 1
          }
        }
      }
    }
    const showing = CATEGORIES.flatMap((category) => shown(found.ranked, category.id))
    // Large sites keep a feed per section: they are found on the page that lists them.
    await forEachLimit(
      showing.filter((entry) => {
        const looked = directories.get(entry.host)
        if (looked?.month !== month) return true
        // Looked for before menus were: a large site without a page of feeds has its menu tried.
        return isLarge(entry) && looked.page === null && looked.menuChecked !== true
      }),
      8,
      `${list.id} feeds page`,
      async (entry) => {
        directories.add(
          await findDirectory(entry.host, new URL(entry.site).origin, month, {
            large: isLarge(entry),
            mainFeed: entry.feed,
          }),
        )
      },
    )
    const feeds = showing.flatMap((entry) =>
      (directories.get(entry.host)?.feeds ?? []).map((feed) => ({ entry, feed })),
    )
    await forEachLimit(
      feeds.filter(({ entry, feed }) => !subjectOf(sections, entry.host, feed.url)),
      2,
      `${list.id} section`,
      async ({ entry, feed }) => {
        try {
          sections.add(await section(entry.host, entry.name, feed, model))
        } catch (error) {
          console.error(`${feed.url}: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    )
    // A section filed under another subject than its site's is looked at again: words mislead.
    const elsewhere = feeds.filter(({ entry, feed }) => {
      const about = subjectOf(sections, entry.host, feed.url)
      return about !== undefined && isElsewhere(entry, feed.url, about.category)
    })
    await forEachLimit(
      elsewhere.filter(({ entry, feed }) => {
        const about = subjectOf(sections, entry.host, feed.url)
        return about && !checks.get(checkKey(entry.host, model, SECTION_CHECK_VERSION, feed.url, about.category))
      }),
      2,
      `${list.id} section check`,
      async ({ entry, feed }) => {
        const about = subjectOf(sections, entry.host, feed.url)
        if (!about) return
        try {
          checks.add(await checkSection(entry.host, entry.name, feed, about.category, model))
        } catch (error) {
          console.error(`${feed.url}: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    )
    await forEachLimit(
      showing.filter((entry) => {
        const looked = icons.get(entry.host)
        return !looked || (looked.icon === null && looked.month !== month)
      }),
      16,
      `${list.id} icon`,
      async (entry) => {
        icons.add(await findIcon(entry.host, entry.site, month))
      },
    )
    const sectionsFor = (entry: Entry): SiteSections => sectionsOf(entry, directories, sections, checks)
    await forEachLimit(
      showing
        .map((entry) => ({ entry, mains: mainsOf(entry, sectionsFor(entry)), feeds: sectionFeeds(sectionsFor(entry)) }))
        .filter(({ entry, mains, feeds: own }) => {
          const measured = mains.every(({ url }) => coverages.get(coverageKey(entry.host, url)))
          return own.length > 0 && !measured
        }),
      12,
      `${list.id} coverage`,
      async ({ entry, mains, feeds: own }) => {
        for (const coverage of await measureCoverage(entry.host, mains, own, entry.language)) coverages.add(coverage)
      },
    )
    write(list, month, found, icons, sectionsFor, coverages)
  }
}

/** The sites of a list: the most visited, and those the other sources know in its language. */
async function sitesOf(list: CatalogList, month: string): Promise<Site[]> {
  const all: Site[] = values['no-crux'] ? [] : await candidates(list, month)
  const crux = all.filter((site) => site.presence >= (list.minPresence ?? 0))
  const byHost = new Map(crux.map((site) => [site.host, site]))
  const sources = await knownSites(list, month)
  for (const known of sources.values()) {
    const site = byHost.get(known.host)
    if (site) {
      site.known = known
      continue
    }
    const vouched = known.from.some((from) => !from.startsWith('wikidata:'))
    if (!vouched && known.links < (known.publication ? MIN_LINKS.publication : MIN_LINKS.other)) continue
    byHost.set(known.host, { host: known.host, origin: known.origin, rank: Infinity, presence: 0, known })
  }
  return [...byHost.values()].slice(0, limit)
}

/** The feed to read when the page points at none: the one given by hand, else by a source. */
function givenFeed(site: Site, read: Probe | undefined): string | undefined {
  const { feed } = overrideFor(site.host)
  if (feed) return feed
  // A feed a source gives is worth more than a sitemap for news.
  return read?.feed && read.feed.format !== 'sitemap' ? undefined : site.known?.feed
}

function originOf(read: Probe | undefined, site: Site): string {
  try {
    return new URL(read?.url ?? site.origin).origin
  } catch {
    return site.origin
  }
}

/** What the months before this one found at each site, the latest reading of each. */
function earlierProbes(month: string): Map<string, Probe> {
  const known = new Map<string, Probe>()
  const months = existsSync(CACHE_DIR)
    ? readdirSync(CACHE_DIR).filter((name) => /^\d{6}$/u.test(name) && name < month)
    : []
  for (const earlier of months.toSorted()) {
    const { records } = new JsonLines('Probe', join(CACHE_DIR, earlier, 'probe.jsonl'), (p) => p.host)
    for (const [host, record] of records) known.set(host, { ...record, pageMonth: record.pageMonth ?? earlier })
  }
  return known
}

/**
 * Answers to earlier wordings of the instructions, still taken: asking thousands of sites again
 * for each change of the categories takes hours. Their categories, as they are called now.
 */
const EARLIER_PROMPTS: Record<string, Record<string, string>> = { c92e6e88: {} }

function verdictOf(verdicts: JsonLines<'Verdict'>, host: string, feedUrl: string): Verdict | undefined {
  const current = verdicts.get(verdictKey(host, model, PROMPT_VERSION, feedUrl))
  if (current) return current
  for (const [prompt, renamed] of Object.entries(EARLIER_PROMPTS)) {
    const earlier = verdicts.get(verdictKey(host, model, prompt, feedUrl))
    if (earlier) return { ...earlier, category: renamed[earlier.category] ?? earlier.category }
  }
  return undefined
}

function verdictKey(host: string, asked: string, prompt: string | undefined, feedUrl: string): string {
  return `${host} ${asked} ${prompt ?? ''} ${feedUrl}`
}

/** Second looks given under earlier categories, for the categories whose description has not changed since. */
const EARLIER_CHECKS: Record<string, string[]> = { d941875f: ['deals'] }

function checkOf(checks: JsonLines<'Check'>, host: string, feed: string, category: string): Check | undefined {
  const current = checks.get(checkKey(host, model, CHECK_VERSION, feed, category))
  if (current) return current
  for (const [prompt, changed] of Object.entries(EARLIER_CHECKS)) {
    if (changed.includes(category)) continue
    const earlier = checks.get(checkKey(host, model, prompt, feed, category))
    if (earlier) return earlier
  }
  return undefined
}

/** Sections sorted under earlier categories, still taken unless filed under one described anew since. */
const EARLIER_SECTIONS: Record<string, string[]> = { e7d773e9: ['deals'] }

function subjectOf(sections: JsonLines<'Section'>, host: string, feedUrl: string): Section | undefined {
  const current = sections.get(sectionKey(host, model, SECTION_VERSION, feedUrl))
  if (current) return current
  for (const [prompt, changed] of Object.entries(EARLIER_SECTIONS)) {
    const earlier = sections.get(sectionKey(host, model, prompt, feedUrl))
    if (earlier && !changed.includes(earlier.category)) return earlier
  }
  return undefined
}

function checkKey(host: string, asked: string, prompt: string, feedUrl: string, category: string): string {
  return `${host} ${asked} ${prompt} ${feedUrl} ${category}`
}

/** The month asked for, or the latest one published: a month's lists come out in the next. */
async function availableMonth(list: CatalogList): Promise<string> {
  const latest = previousMonth()
  try {
    await candidates({ ...list, sources: list.sources.slice(0, 1) }, latest)
    return latest
  } catch {
    const [year, month] = [Number(latest.slice(0, 4)), Number(latest.slice(4))]
    return previousMonth(new Date(Date.UTC(year, month - 1, 1)))
  }
}

/** The publications of a list, most visited first, with what each step kept. */
function collect(
  list: CatalogList,
  sites: Site[],
  screenings: JsonLines<'Screening'>,
  probes: JsonLines<'Probe'>,
  verdicts: JsonLines<'Verdict'>,
  signals: JsonLines<'Signal'>,
  kinds: JsonLines<'Kind'>,
): Found {
  const funnel: Funnel = {}
  const count = (step: string): void => {
    funnel[step] = (funnel[step] ?? 0) + 1
  }
  const entries: Entry[] = []
  const rejected: Entry[] = []
  for (const site of sites) {
    count('candidates')
    const screening = screenings.get(site.host)?.verdict
    if (screening === 'blocked') continue
    count('not blocked (adult, malware)')
    const read = probes.get(site.host)
    if (read?.url) count('home page read')
    if (!read?.feed) continue
    count('with a feed')
    if (!isActive(read, LONGEST_ACTIVE_DAYS)) continue
    count(`active (${LONGEST_ACTIVE_DAYS} days)`)
    const verdict = verdictOf(verdicts, site.host, read.feed.url)
    const override = overrideFor(site.host, read.url)
    if (!verdict || override.exclude) continue
    count('classified')
    if (verdict.adult) continue
    count('not adult (model)')
    if (hostsAnotherFeed(site, read)) continue
    count('its own feed')
    const entry: Entry = {
      name: override.name ?? nameOf(verdict.name, read),
      host: site.host,
      site: read.url ?? site.origin,
      feed: read.feed.url,
      sitemap: read.feed.format === 'sitemap',
      language: verdict.language,
      category: override.category ?? site.known?.category ?? verdict.category,
      alternatives: override.category || site.known?.category === verdict.category ? [] : [verdict.category],
      trusted: site.known?.publication === true,
      rank: site.rank,
      presence: site.presence,
      links: site.known?.links ?? 0,
      shared: site.known?.shared ?? 0,
      followers: site.known?.followers ?? 0,
      from: [...(Number.isFinite(site.rank) ? [`crux:${site.rank}`] : []), ...(site.known?.from ?? [])],
      weekly: weeklyItems(read.feed),
      otherScript: list.id === 'zh-Hans' && isTraditionalChinese(read),
      titles: read.feed.items.slice(0, 3).map((item) => item.title),
      // A list's subject is checked like the model's: some lists file a site under the wrong one.
      check: override.category ? true : null,
    }
    // A quiet feed stays only in a category that allows it.
    if (!isActive(read, ACTIVE_DAYS_BY_CATEGORY[entry.category] ?? ACTIVE_DAYS)) continue
    count(`active for its category (${ACTIVE_DAYS} days, ${activeDaysNote()})`)
    if (list.language && verdict.language !== list.language) continue
    count(list.language ? `in ${list.language}` : 'any language')
    // A publication by a source's word, a sitemap for news, or the model's, asked twice.
    const vouched =
      site.known?.publication === true ||
      override.category !== undefined ||
      signals.get(site.host)?.newsSitemap === true
    if (vouched) count('vouched for (source, news sitemap)')
    else {
      const asked = kinds.get(verdictKey(site.host, KIND_MODEL, KIND_VERSION, read.feed.url))
      if (!verdict.editorial || asked?.kind !== 'publication') {
        rejected.push(entry)
        continue
      }
      count('publication according to the model')
    }
    entries.push(entry)
    if (entry.category !== OTHER) count('in a category')
  }

  const sorted = entries.toSorted((a, b) =>
    firstDifference(
      // A reader of simplified Chinese gets it first, sites in traditional characters after.
      Number(a.otherScript) - Number(b.otherScript),
      bucket(a.rank) - bucket(b.rank),
      b.links - a.links,
      b.shared - a.shared,
      b.followers - a.followers,
      b.presence - a.presence,
      b.weekly - a.weekly,
      a.host.localeCompare(b.host),
    ),
  )
  // Several addresses can lead to one site, or to one feed: the one they lead to stands for them
  // (huffpost.com, not huffingtonpost.com that redirects to it), else the most visited.
  const seen = new Set<string>()
  const kept = new Set<Entry>()
  for (const entry of sorted.toSorted((x, y) => ownAddresses(y) - ownAddresses(x))) {
    const keys = [entry.site, entry.feed].map((url) =>
      url.replaceAll(/^https?:\/\/(?:www\.)?|[?#].*$/gu, '').replace(/\/+$/u, ''),
    )
    if (!keys.some((key) => seen.has(key))) kept.add(entry)
    for (const key of keys) seen.add(key)
  }
  const ranked = sorted.filter((entry) => kept.has(entry))
  return { funnel, ranked, rejected }
}

/**
 * How much of a site is at its own host: its page counts more than its feed, often served elsewhere. A feed on a
 * subdomain is the domain's own, so that zeit.de stands for newsfeed.zeit.de, which only serves its feed.
 */
function ownAddresses({ host, site, feed }: Entry): number {
  const isOwn = (url: string): boolean => new URL(url).hostname.replace(/^www\./u, '') === host
  const isDomainFeed = domainOf(host) === host && domainOf(new URL(feed).hostname) === host
  const isHome = isOwn(site) && new URL(site).pathname === '/'
  return (isHome ? 2 : 0) + (isOwn(feed) || isDomainFeed ? 1 : 0)
}

/**
 * A feed a source gives for a host that only hosts it (a podcast or feed service): nothing in
 * its title recalls the home page it is shown under.
 */
function hostsAnotherFeed(site: Site, read: Probe): boolean {
  if (!read.feed || read.feed.url !== site.known?.feed || overrideFor(site.host).feed) return false
  const title = words(read.feed.title)
  const page = words([read.siteName, read.pageTitle].join(' '))
  // Nothing to compare: the page could not be read, or the feed has no title.
  if (title.size === 0 || page.size === 0) return false
  const host = fold(site.host)
    .replaceAll(/[^a-z0-9.]/gu, '')
    .split('.')
    .filter((part) => part.length >= 3)
    .join('')
  return ![...title].some((word) => page.has(word) || host.includes(word))
}

const COMMON_WORDS = new Set([
  'the',
  'and',
  'news',
  'blog',
  'feed',
  'rss',
  'www',
  'com',
  'latest',
  'articles',
  'all',
  'home',
  'top',
  'stories',
])

function words(text: string | null): Set<string> {
  return new Set(
    fold(text ?? '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3 && !COMMON_WORDS.has(word)),
  )
}

function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036F]/gu, '')
}

/** What a site's read says, which the steps after it need: its absence is a bug. */
function readOf(probes: JsonLines<'Probe'>, host: string): Probe {
  const read = probes.get(host)
  if (!read) throw new Error(`${host} was not read`)
  return read
}

/** The site's icon for the API, when one was found. */
function iconOf(icons: JsonLines<'Icon'>, host: string): { icon?: string } {
  const icon = icons.get(host)?.icon
  return icon === null || icon === undefined ? {} : { icon }
}

/** For sorting by several keys: the first one on which two items differ. */
function firstDifference(...differences: number[]): number {
  return differences.find((difference) => difference !== 0) ?? 0
}

/** The categories with a window of their own, as "dev 182 days". */
function activeDaysNote(): string {
  return Object.entries(ACTIVE_DAYS_BY_CATEGORY)
    .map(([category, days]) => `${category} ${days} days`)
    .join(', ')
}

/** Chrome's rank, a site it does not rank last: Infinity - Infinity would not sort. */
function bucket(rank: number): number {
  return Number.isFinite(rank) ? rank : Number.MAX_SAFE_INTEGER
}

/** Sites shown in a category: the first ones its second look confirmed. */
function shown(ranked: Entry[], category: string): Entry[] {
  return ranked.filter((entry) => entry.category === category && entry.check === true).slice(0, top)
}

function write(
  list: CatalogList,
  month: string,
  { funnel, ranked, rejected }: Found,
  icons: JsonLines<'Icon'>,
  sectionsFor: (entry: Entry) => SiteSections,
  coverages: JsonLines<'Coverage'>,
): void {
  funnel['checked in their category'] = ranked.filter((entry) => entry.check !== null).length
  funnel['confirmed in their category'] = ranked.filter((entry) => entry.check === true).length
  const confirmed = ranked.filter((entry) => entry.check === true)
  const found = new Map(confirmed.map((entry) => [entry, sectionsFor(entry)]))
  funnel['with feeds of sections'] = [...found.values()].filter((sections) => sections.byCategory.size > 0).length
  const siteOf = (
    entry: Entry,
    feed: string,
    isSitemap: boolean,
    sections: ApiSection[],
    complete?: boolean,
  ): ApiSite => ({
    name: entry.name,
    site: entry.site,
    ...(isSitemap ? { sitemap: feed } : { feed }),
    ...(complete === undefined ? {} : { complete }),
    ...(sections.length > 0 ? { sections } : {}),
    ...iconOf(icons, entry.host),
    ...(list.language ? {} : { language: entry.language }),
  })
  const categories = CATEGORIES.map((category) => {
    const sites = confirmed.flatMap((entry): ApiSite[] => {
      const { mainFeed, byCategory } = found.get(entry) ?? {
        mainFeed: null,
        byCategory: new Map<string, ApiSection[]>(),
      }
      const inCategory = byCategory.get(category.id) ?? []
      if (entry.category === category.id) {
        const chosen = chosenMain(entry, mainFeed, coverages)
        return [
          siteOf(
            entry,
            chosen.url,
            chosen.sitemap,
            inCategory.filter((one) => one.feed !== chosen.url),
            byCategory.size > 0 ? isComplete(coverages.get(coverageKey(entry.host, chosen.url))) : undefined,
          ),
        ]
      }
      // A site whose own category is another one is listed here by its sections about this one.
      const [first] = inCategory
      // Its first section is its feed here, and stays among its sections so that its name shows.
      return first === undefined ? [] : [siteOf(entry, first.feed, false, inCategory)]
    })
    return { id: category.id, name: category.names[list.namesIn] ?? category.names.en, sites: withoutTwins(sites) }
  }).filter((category) => category.sites.length > 0)
  const catalog: Catalog = {
    id: list.id,
    language: list.language === null ? null : list.id,
    month,
    updated: new Date().toISOString(),
    categories,
  }
  // What others read is held to its published schema.
  const json = JSON.stringify(parse('Catalog', catalog))

  mkdirSync(API_DIR, { recursive: true })
  mkdirSync(REPORT_DIR, { recursive: true })
  writeFileSync(join(API_DIR, `${list.id}.json`), json)
  writeFileSync(join(REPORT_DIR, `${list.id}.md`), report(list, month, funnel, json, ranked, rejected))
  writeIndex()
  console.error(`${list.id}: ${kb(Buffer.byteLength(json))}, ${kb(gzipSync(json).length)} compressed`)
}

/**
 * One publication reached by two doors is listed once, at the better one's place: a site sharing a feed with
 * one above it (franceinfo.fr and francetvinfo.fr), or bearing its name on the same domain (video.lefigaro.fr).
 */
function withoutTwins(sites: ApiSite[]): ApiSite[] {
  const kept: ApiSite[] = []
  for (const site of sites) {
    const feeds = new Set(feedsOf(site))
    const domain = domainOf(new URL(site.site).hostname)
    const name = bareName(site.name)
    const twin = kept.some(
      (one) =>
        (bareName(one.name) === name && domainOf(new URL(one.site).hostname) === domain) ||
        feedsOf(one).some((feed) => feeds.has(feed)),
    )
    if (!twin) kept.push(site)
  }
  return kept
}

/** A name without case, spaces or signs: "LeFigaro" and "Le Figaro" are one. */
function bareName(name: string): string {
  return name.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')
}

function feedsOf(site: ApiSite): string[] {
  return [site.feed ?? site.sitemap ?? '', ...(site.sections ?? []).map((one) => one.feed)].filter(Boolean)
}

/** What a site's feeds of sections are about, by category, and its main feed among them. */
type SiteSections = { mainFeed: string | null; byCategory: Map<string, ApiSection[]> }

type Main = { url: string; sitemap: boolean }

/** The addresses that can stand for a whole site: its own, and for a sitemap the feed found on its page of feeds. */
function mainsOf(entry: Entry, { mainFeed }: SiteSections): Main[] {
  const own = { url: entry.feed, sitemap: entry.sitemap }
  return entry.sitemap && mainFeed ? [{ url: mainFeed, sitemap: false }, own] : [own]
}

/**
 * A feed found on its page of feeds is worth more than a sitemap, since it gives each article's
 * text, unless it leaves out more of the site: it is then the front page, or one section.
 */
function chosenMain(entry: Entry, mainFeed: string | null, coverages: JsonLines<'Coverage'>): Main {
  const own = { url: entry.feed, sitemap: entry.sitemap }
  if (!entry.sitemap || !mainFeed) return own
  const feed = coverages.get(coverageKey(entry.host, mainFeed))
  const sitemap = coverages.get(coverageKey(entry.host, entry.feed))
  const isLess = isComplete(feed) === false && sitemap !== undefined && shareOf(sitemap) > shareOf(feed)
  return isLess ? own : { url: mainFeed, sitemap: false }
}

function shareOf(coverage: Coverage | undefined): number {
  return coverage && coverage.compared > 0 ? coverage.found / coverage.compared : 0
}

function coverageKey(host: string, feed: string): string {
  return `${host} ${feed}`
}

/** The feeds of a site's sections, of every category, each once. */
function sectionFeeds({ byCategory }: SiteSections): string[] {
  return [...new Set([...byCategory.values()].flat().map((one) => one.feed))]
}

/** Whether a section is filed under a subject other than its site's own: then it is checked. */
function isElsewhere(entry: Entry, feedUrl: string, category: string): boolean {
  return category !== 'general' && category !== OTHER && category !== entry.category && feedUrl !== entry.feed
}

function sectionsOf(
  entry: Entry,
  directories: JsonLines<'Directory'>,
  sections: JsonLines<'Section'>,
  checks: JsonLines<'Check'>,
): SiteSections {
  const byCategory = new Map<string, ApiSection[]>()
  let mainFeed: string | null = null
  for (const feed of directories.get(entry.host)?.feeds ?? []) {
    const about: Section | undefined = subjectOf(sections, entry.host, feed.url)
    if (!about || about.category === OTHER) continue
    // The first feed about the site's own subject, or about all of it, is its main one.
    if (about.category === 'general' || about.category === entry.category) mainFeed ??= feed.url
    if (about.category === 'general' || feed.url === entry.feed) continue
    if (
      isElsewhere(entry, feed.url, about.category) &&
      checks.get(checkKey(entry.host, model, SECTION_CHECK_VERSION, feed.url, about.category))?.fits !== true
    ) {
      continue
    }
    const inCategory = byCategory.get(about.category) ?? []
    // Two feeds of one section ("Bourse" twice): the first is kept.
    if (!inCategory.some((one) => one.name.toLowerCase() === about.name.toLowerCase())) {
      inCategory.push({ name: sectionName(about.name, entry.language), feed: feed.url })
    }
    byCategory.set(about.category, inCategory)
  }
  return { mainFeed, byCategory }
}

/** A name some sites write in capitals, as "GOLF", written as a name: "Golf". */
function sectionName(name: string, language: string): string {
  if (name.length <= 3 || name !== name.toLocaleUpperCase(language)) return name
  const lower = name.toLocaleLowerCase(language)
  return lower.charAt(0).toLocaleUpperCase(language) + lower.slice(1)
}

/**
 * A large site, which may keep a feed per section: among the most visited, or named as a
 * publication by a source.
 */
function isLarge(entry: Entry): boolean {
  return entry.rank <= LARGE_RANK || entry.trusted
}

function sectionKey(host: string, asked: string, prompt: string, feedUrl: string): string {
  return `${host} ${asked} ${prompt} ${feedUrl}`
}

/** The catalogs there are, from the files themselves: a run may build only one of them. */
function writeIndex(): void {
  const catalogs = Object.keys(LISTS)
    .filter((id) => existsSync(join(API_DIR, `${id}.json`)))
    .map((id) => {
      const { language, month, updated, categories } = parse(
        'Catalog',
        JSON.parse(readFileSync(join(API_DIR, `${id}.json`), 'utf8')),
      )
      return {
        id,
        language,
        month,
        updated,
        sites: categories.reduce((total, category) => total + category.sites.length, 0),
      }
    })
  const index: CatalogIndex = { catalogs }
  writeFileSync(join(API_DIR, 'index.json'), JSON.stringify(parse('CatalogIndex', index)))
}

/** Text fit for a cell of a Markdown table. */
function cell(text: string): string {
  return text.replaceAll('|', '/').replaceAll(/\s+/gu, ' ').slice(0, 90)
}

function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

function report(
  list: CatalogList,
  month: string,
  funnel: Funnel,
  json: string,
  ranked: Entry[],
  rejected: Entry[],
): string {
  const rows = (entries: Entry[], language: boolean): string[] => [
    `| # | Site | Found in | ${language ? 'Lang | ' : ''}Latest titles |`,
    `|---|---|---|${language ? '---|' : ''}---|`,
    ...entries.map(
      (entry, i) =>
        `| ${i + 1} | ${cell(entry.name)} (${entry.host}) | ${entry.from.join(' ')}${entry.links > 0 ? ` wp:${entry.links}` : ''} | ${
          language ? `${entry.language} | ` : ''
        }${entry.titles
          .slice(0, 2)
          .map((title) => cell(title))
          .join('<br>')} |`,
    ),
  ]
  const lines = [
    `# ${list.id}`,
    '',
    `CrUX ${month}: ${list.sources.map((source) => `${source.list} to ${source.maxRank}`).join(', ')}. Model ${model}, prompt ${PROMPT_VERSION}.`,
    '',
    '## Funnel',
    '',
    '| Step | Sites |',
    '|---|---|',
    ...Object.entries(funnel).map(([step, n]) => `| ${step} | ${n} |`),
    '',
    `${list.id}.json: ${kb(Buffer.byteLength(json))}, ${kb(gzipSync(json).length)} compressed`,
    '',
  ]
  for (const category of CATEGORIES) {
    const inCategory = shown(ranked, category.id)
    const found = ranked.filter((entry) => entry.category === category.id).length
    lines.push(
      `## ${category.names[list.namesIn] ?? category.names.en} (${inCategory.length} confirmed of ${found})`,
      '',
    )
    if (!list.language) {
      // Which languages the picks of an international list are in, to judge its balance.
      const languages = new Map<string, number>()
      for (const entry of inCategory) languages.set(entry.language, (languages.get(entry.language) ?? 0) + 1)
      lines.push(`Languages: ${[...languages].map(([language, n]) => `${language} ${n}`).join(', ')}`, '')
    }
    lines.push(...rows(inCategory, !list.language), '')
  }
  const refused = ranked.filter((entry) => entry.check === false)
  lines.push(
    `## Left out by the second look (${refused.length})`,
    '',
    '| Site | Category | Rank | Latest titles |',
    '|---|---|---|---|',
    ...refused.map(
      (entry) =>
        `| ${cell(entry.name)} (${entry.host}) | ${entry.category} | ${entry.from.join(' ')} | ${entry.titles
          .slice(0, 2)
          .map((title) => cell(title))
          .join('<br>')} |`,
    ),
    '',
  )
  const others = ranked.filter((entry) => entry.category === OTHER)
  lines.push(
    `## No category (${others.length}, first 20)`,
    '',
    ...rows(others.slice(0, 20), !list.language),
    '',
    `## Not editorial according to the model (${rejected.length}, first 30)`,
    '',
    ...rows(rejected.slice(0, 30), !list.language),
    '',
  )
  return lines.join('\n')
}

// Node's fetch can lose an HTTP/2 connection without handing the error to the request: the
// request still ends through its timeout, so one bad server, or the network lost for a while,
// must not stop thousands of reads.
const NETWORK_ERROR =
  /^(?:UND_ERR|ERR_HTTP2|ECONNRESET|ECONNABORTED|EPIPE|ETIMEDOUT|EHOST|ENET|ENOTCONN|EADDRNOTAVAIL)/u
process.on('uncaughtException', (error: Error & { code?: string }) => {
  if (!NETWORK_ERROR.test(error.code ?? '')) throw error
  console.error(`network: ${error.message}`)
})

// Idle connections can keep Node waiting after the work is done.
try {
  await main()
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
