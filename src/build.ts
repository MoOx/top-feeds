import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

import { API_DIR, CACHE_DIR, forEachLimit, JsonLines, REPORT_DIR } from './cache.ts'
import {
  type Check,
  check,
  CHECK_VERSION,
  classify,
  PROMPT_VERSION,
  type Verdict,
  vet,
  VET_VERSION,
  type Vetting,
} from './classify.ts'
import {
  ACTIVE_DAYS,
  CATEGORIES,
  type CatalogList,
  DEFAULT_MODEL,
  DEFAULT_TOP,
  LISTS,
  ODDS_CATEGORIES,
  OTHER,
} from './config.ts'
import { type Candidate, candidates, previousMonth } from './crux.ts'
import { overrideFor } from './overrides.ts'
import { isActive, type Probe, probe, screen, type Screening, weeklyItems } from './probe.ts'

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
  },
})

const top = Number(values.top ?? DEFAULT_TOP)
const model = values.model ?? DEFAULT_MODEL
const limit = values.limit ? Number(values.limit) : Infinity
const lists = (positionals.length > 0 ? positionals : Object.keys(LISTS)).map((id) => {
  const list = LISTS[id]
  if (!list) throw new Error(`No list "${id}". Lists: ${Object.keys(LISTS).join(', ')}`)
  return list
})

type Entry = {
  name: string
  host: string
  site: string
  feed: string
  language: string
  category: string
  rank: number
  presence: number
  weekly: number
  titles: string[]
  /** What the second look said of its category: null when it was not asked. */
  check: boolean | null
}

type Found = { funnel: Funnel; ranked: Entry[]; rejected: Entry[] }

type Funnel = Record<string, number>

async function main(): Promise<void> {
  const month = values.month ?? (await availableMonth(lists[0]))
  const dir = join(CACHE_DIR, month)
  const screenings = new JsonLines<Screening>(join(dir, 'screen.jsonl'), (s) => s.host)
  const probes = new JsonLines<Probe>(join(dir, 'probe.jsonl'), (p) => p.host)
  const known = earlierProbes(month)
  // A site's nature does not change with the month: the model's answers are kept for good.
  const verdicts = new JsonLines<Verdict>(join(CACHE_DIR, 'classify.jsonl'), (v) =>
    verdictKey(v.host, v.model, v.prompt, v.feedUrl),
  )
  const checks = new JsonLines<Check>(join(CACHE_DIR, 'check.jsonl'), (c) =>
    checkKey(c.host, c.model, c.prompt, c.feedUrl, c.category),
  )

  const vettings = new JsonLines<Vetting>(join(CACHE_DIR, 'vet.jsonl'), (v) =>
    verdictKey(v.host, v.model, v.prompt, v.feedUrl),
  )

  for (const list of lists) {
    const sites = (await candidates(list, month)).slice(0, limit)
    console.error(`${list.id}: ${sites.length} sites from CrUX ${month}`)

    await forEachLimit(
      sites.filter((site) => !screenings.get(site.host)),
      64,
      `${list.id} screen`,
      async (site) => screenings.add(await screen(site.host)),
    )
    const reachable = sites.filter(
      (site) => screenings.get(site.host)?.verdict !== 'blocked' && !overrideFor(site.host).exclude,
    )
    await forEachLimit(
      reachable.filter((site) => {
        const read = probes.get(site.host)
        const { feed } = overrideFor(site.host)
        return !read || (feed !== undefined && read.feed?.url !== feed)
      }),
      48,
      `${list.id} read`,
      async (site) =>
        probes.add(await probe(site.host, site.origin, month, known.get(site.host), overrideFor(site.host).feed)),
    )
    if (values['read-only']) continue
    const active = reachable.filter((site) => isActive(probes.get(site.host)))
    await forEachLimit(
      active.filter((site) => {
        const feed = probes.get(site.host)?.feed
        return feed && !verdicts.get(verdictKey(site.host, model, PROMPT_VERSION, feed.url))
      }),
      2,
      `${list.id} classify`,
      async (site) => {
        try {
          verdicts.add(await classify(probes.get(site.host)!, model))
        } catch (error) {
          console.error(`${site.host}: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    )

    const found = collect(list, sites, screenings, probes, verdicts)
    // The first sites of each category get a second look, until enough of them are confirmed.
    for (const category of CATEGORIES) {
      const inCategory = found.ranked.filter((entry) => entry.category === category.id)
      let next = 0
      let confirmed = 0
      while (confirmed < top && next < inCategory.length) {
        const batch = inCategory.slice(next, next + top - confirmed)
        next += batch.length
        await forEachLimit(
          batch.filter(
            (entry) => !entry.check && !checks.get(checkKey(entry.host, model, CHECK_VERSION, entry.feed, category.id)),
          ),
          2,
          `${list.id} check ${category.id}`,
          async (entry) => {
            try {
              checks.add(await check(probes.get(entry.host)!, category.id, model))
            } catch (error) {
              console.error(`${entry.host}: ${error instanceof Error ? error.message : String(error)}`)
            }
          },
        )
        confirmed += batch.filter((entry) => entry.check).length
        const fitting = batch.filter((entry) => {
          if (entry.check) return false
          const checked = checks.get(checkKey(entry.host, model, CHECK_VERSION, entry.feed, category.id))
          entry.check = checked ? checked.fits : null
          return entry.check
        })
        await forEachLimit(
          fitting.filter((entry) => !vettings.get(verdictKey(entry.host, model, VET_VERSION, entry.feed))),
          2,
          `${list.id} vet ${category.id}`,
          async (entry) => {
            try {
              vettings.add(await vet(probes.get(entry.host)!, model))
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
    write(list, month, found)
  }
}

/** What the months before this one found at each site, the latest reading of each. */
function earlierProbes(month: string): Map<string, Probe> {
  const known = new Map<string, Probe>()
  const months = existsSync(CACHE_DIR)
    ? readdirSync(CACHE_DIR).filter((name) => /^\d{6}$/.test(name) && name < month)
    : []
  for (const earlier of months.sort()) {
    const { records } = new JsonLines<Probe>(join(CACHE_DIR, earlier, 'probe.jsonl'), (p) => p.host)
    for (const [host, record] of records) known.set(host, { ...record, pageMonth: record.pageMonth ?? earlier })
  }
  return known
}

function verdictKey(host: string, model: string, prompt: string | undefined, feedUrl: string): string {
  return `${host} ${model} ${prompt ?? ''} ${feedUrl}`
}

function checkKey(host: string, model: string, prompt: string, feedUrl: string, category: string): string {
  return `${host} ${model} ${prompt} ${feedUrl} ${category}`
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
  sites: Candidate[],
  screenings: JsonLines<Screening>,
  probes: JsonLines<Probe>,
  verdicts: JsonLines<Verdict>,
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
    if (!isActive(read)) continue
    count(`active (${ACTIVE_DAYS} days)`)
    const verdict = verdicts.get(verdictKey(site.host, model, PROMPT_VERSION, read.feed.url))
    const override = overrideFor(site.host, read.url)
    if (!verdict || override.exclude) continue
    count('classified')
    if (verdict.adult) continue
    count('not adult (model)')
    const entry: Entry = {
      name: override.name ?? verdict.name,
      host: site.host,
      site: read.url ?? site.origin,
      feed: read.feed.url,
      language: verdict.language,
      category: override.category ?? verdict.category,
      rank: site.rank,
      presence: site.presence,
      weekly: weeklyItems(read.feed),
      titles: read.feed.items.slice(0, 3).map((item) => item.title),
      check: override.category ? true : null,
    }
    if (list.language && verdict.language !== list.language) continue
    count(list.language ? `in ${list.language}` : 'any language')
    if (!verdict.editorial && !override.category) {
      rejected.push(entry)
      continue
    }
    count('editorial')
    entries.push(entry)
    if (entry.category !== OTHER) count('in a category')
  }

  const sorted = [...entries].sort(
    (a, b) => a.rank - b.rank || b.presence - a.presence || b.weekly - a.weekly || a.host.localeCompare(b.host),
  )
  // Several addresses can lead to one site, or to one feed: the most visited stands for them.
  const seen = new Set<string>()
  const ranked = sorted.filter(({ site, feed }) => {
    const keys = [site, feed].map((url) => url.replace(/^https?:\/\/(?:www\.)?|[?#].*$/g, '').replace(/\/+$/, ''))
    const known = keys.some((key) => seen.has(key))
    for (const key of keys) seen.add(key)
    return !known
  })
  return { funnel, ranked, rejected }
}

/** Sites shown in a category: the first ones its second look confirmed. */
function shown(ranked: Entry[], category: string): Entry[] {
  return ranked.filter((entry) => entry.category === category && entry.check === true).slice(0, top)
}

function write(list: CatalogList, month: string, { funnel, ranked, rejected }: Found): void {
  funnel['checked in their category'] = ranked.filter((entry) => entry.check !== null).length
  funnel['confirmed in their category'] = ranked.filter((entry) => entry.check === true).length
  const categories = CATEGORIES.map((category) => ({
    id: category.id,
    name: category.names[list.namesIn] ?? category.names.en,
    sites: shown(ranked, category.id).map((entry) => ({
      name: entry.name,
      site: entry.site,
      feed: entry.feed,
      ...(list.language ? {} : { language: entry.language }),
    })),
  })).filter((category) => category.sites.length > 0)
  const json = JSON.stringify({ id: list.id, language: list.language && list.id, month, categories })

  mkdirSync(API_DIR, { recursive: true })
  mkdirSync(REPORT_DIR, { recursive: true })
  writeFileSync(join(API_DIR, `${list.id}.json`), json)
  writeFileSync(join(REPORT_DIR, `${list.id}.md`), report(list, month, funnel, json, ranked, rejected))
  writeIndex()
  console.error(`${list.id}: ${kb(Buffer.byteLength(json))}, ${kb(gzipSync(json).length)} compressed`)
}

/** The catalogs there are, from the files themselves: a run may build only one of them. */
function writeIndex(): void {
  const catalogs = Object.keys(LISTS)
    .filter((id) => existsSync(join(API_DIR, `${id}.json`)))
    .map((id) => {
      const { language, month, categories } = JSON.parse(readFileSync(join(API_DIR, `${id}.json`), 'utf8')) as {
        language: string | null
        month: string
        categories: { sites: unknown[] }[]
      }
      return { id, language, month, sites: categories.reduce((total, category) => total + category.sites.length, 0) }
    })
  writeFileSync(join(API_DIR, 'index.json'), JSON.stringify({ catalogs }))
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
  const cell = (text: string): string => text.replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 90)
  const rows = (entries: Entry[], language: boolean): string[] => [
    `| # | Site | Rank | ${language ? 'Lang | ' : ''}Latest titles |`,
    `|---|---|---|${language ? '---|' : ''}---|`,
    ...entries.map(
      (entry, i) =>
        `| ${i + 1} | ${cell(entry.name)} (${entry.host}) | ${entry.rank}${entry.presence > 1 ? ` ×${entry.presence}` : ''} | ${
          language ? `${entry.language} | ` : ''
        }${entry.titles.slice(0, 2).map(cell).join('<br>')} |`,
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
        `| ${cell(entry.name)} (${entry.host}) | ${entry.category} | ${entry.rank} | ${entry.titles.slice(0, 2).map(cell).join('<br>')} |`,
    ),
    '',
  )
  const others = ranked.filter((entry) => entry.category === OTHER)
  lines.push(`## No category (${others.length}, first 20)`, '', ...rows(others.slice(0, 20), !list.language), '')
  lines.push(
    `## Not editorial according to the model (${rejected.length}, first 30)`,
    '',
    ...rows(rejected.slice(0, 30), !list.language),
    '',
  )
  return lines.join('\n')
}

// Node's fetch can lose an HTTP/2 connection without handing the error to the request: the
// request still ends through its timeout, so one bad server must not stop thousands of reads.
process.on('uncaughtException', (error: Error & { code?: string }) => {
  if (!/^(?:UND_ERR|ERR_HTTP2|ECONNRESET|EPIPE|ETIMEDOUT)/.test(error.code ?? '')) throw error
  console.error(`network: ${error.message}`)
})

// Idle connections can keep Node waiting after the work is done.
main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error)
    process.exit(1)
  },
)
