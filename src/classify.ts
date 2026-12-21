import { createHash } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'

import type { CategoryId } from './api.ts'
import { CATEGORIES, OTHER } from './config.ts'
import type { FeedSample, Probe } from './probe.ts'
import type { Shapes } from './shapes.ts'
import { parse, schemaOf } from './validate.ts'

/**
 * A local model, through Ollama, reads what a site publishes and says what it
 * is: its language, whether it is a publication readers follow, and its category. Nothing
 * is sent anywhere else.
 */

export type Verdict = {
  host: string
  model: string
  /** Which wording of the instructions it was given: new instructions read the sites again. */
  prompt: string
  /** The feed the verdict was given on: a site that changes feed is read again. */
  feedUrl: string
  /** The site's name as readers know it. */
  name: string
  /** Two-letter code of the language its titles are in. */
  language: string
  /** A publication (news, magazine, blog, channel), not a shop, a brand or a service. */
  editorial: boolean
  /** Sexual or pornographic content: never offered, not even by name. */
  adult: boolean
  /** A category id, or one an earlier wording of the instructions had. */
  category: string
}

/** What the model answers, before what is known of the question is added. */
export type VerdictAnswer = {
  name: string
  language: string
  editorial: boolean
  adult: boolean
  category: CategoryId | 'other'
}

export type CheckAnswer = { fits: boolean }

/**
 * What the titles are about, then weather, then the answer: said first, they keep the model from
 * taking snow and floods for the climate, or the opening of a shop for a bargain.
 */
export type SectionCheckAnswer = { topic: string; weather: boolean; fits: boolean }

export type VetAnswer = { piracy: boolean; gambling: boolean }

export type KindName = 'publication' | 'organization' | 'shop' | 'service' | 'community'

export type KindAnswer = { kind: KindName }

/** What Ollama's chat answers, of what is read. */
export type OllamaReply = { message: { content: string } }

const OLLAMA = process.env['OLLAMA_HOST'] ?? 'http://127.0.0.1:11434'

const SYSTEM = [
  'You sort websites for the catalog of a news and feed reading app.',
  "Given a site's address, names, description and the latest titles of its feed, answer in JSON:",
  '- name: the short name readers know the site by, without slogan or description.',
  '- language: the ISO 639-1 code of the language the titles are written in.',
  '- editorial: true when the site publishes articles, news, posts, videos or podcasts that people follow for',
  '  their content (newspapers, magazines, blogs, news sites, creators, deal hunters). False for shops and their',
  "  product listings, a company's, brand's or institution's own announcements, customer or member areas, help",
  '  pages, software release notes, job offers, classified ads, forums, and reference or utility pages.',
  '- adult: true only when sexual or pornographic content, including leaked intimate content, is what the site',
  '  is for. Celebrity, dating or health topics alone are not adult.',
  '- category: the one that fits the site as a whole, from this list:',
  ...CATEGORIES.map((category) => `  ${category.id}: ${category.about}`),
  `  ${OTHER}: none of the above (horoscopes, quizzes, crosswords, weather...)`,
].join('\n')

export const PROMPT_VERSION = createHash('sha256').update(SYSTEM).digest('hex').slice(0, 8)

export function describe(site: Probe): string {
  const { feed } = site
  const lines = [`Address: ${site.host}`]
  if (site.siteName) lines.push(`Site name: ${site.siteName}`)
  if (site.pageTitle) lines.push(`Page title: ${site.pageTitle}`)
  if (feed?.title) lines.push(`Feed title: ${feed.title}`)
  if (site.description) lines.push(`Description: ${site.description.slice(0, 240)}`)
  if (feed) lines.push('Latest titles:', ...feed.items.map((item) => `- ${item.title.slice(0, 120)}`))
  return lines.join('\n')
}

/** How long the model rests after each answer, as a share of the time it took: 0 runs it flat out. */
let rest = 0
/** The question the model is on: with a rest, questions are asked one at a time. */
let turn: Promise<void> = Promise.resolve()

/**
 * Lets the model rest after each answer, for that share of the time the answer took, and asks
 * one question at a time: 1 keeps the machine half free, at half the speed.
 */
export function setRest(share: number): void {
  rest = share
}

async function paced<T>(work: () => Promise<T>): Promise<T> {
  if (rest === 0) return work()
  const previous = turn
  const run = (async (): Promise<T> => {
    await previous
    const started = Date.now()
    try {
      return await work()
    } finally {
      await setTimeout((Date.now() - started) * rest)
    }
  })()
  turn = settled(run)
  return run
}

/** Waits for a question to be answered or to fail: its caller hears of the failure. */
async function settled(question: Promise<unknown>): Promise<void> {
  try {
    await question
  } catch {
    // Told to whoever asked.
  }
}

/** Asks the model, held to the shape of the answer by its schema, and checks what comes back. */
export async function ask<
  K extends 'VerdictAnswer' | 'CheckAnswer' | 'SectionCheckAnswer' | 'VetAnswer' | 'KindAnswer' | 'SectionAnswer',
>(model: string, system: string, user: string, answer: K): Promise<Shapes[K]> {
  return paced(async () => askNow(model, system, user, answer))
}

async function askNow<
  K extends 'VerdictAnswer' | 'CheckAnswer' | 'SectionCheckAnswer' | 'VetAnswer' | 'KindAnswer' | 'SectionAnswer',
>(model: string, system: string, user: string, answer: K): Promise<Shapes[K]> {
  const response = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      format: schemaOf(answer),
      think: false,
      stream: false,
      keep_alive: '30m',
      options: { temperature: 0, num_ctx: 4096 },
    }),
  })
  if (!response.ok) throw new Error(`Ollama: HTTP ${response.status} ${await response.text()}`)
  const body = parse('OllamaReply', await response.json())
  return parse(answer, JSON.parse(body.message.content))
}

export async function classify(site: Probe, model: string): Promise<Verdict> {
  if (!site.feed) throw new Error(`${site.host} has no feed to read`)
  const answer = await ask(model, SYSTEM, describe(site), 'VerdictAnswer')
  return {
    host: site.host,
    model,
    prompt: PROMPT_VERSION,
    feedUrl: site.feed.url,
    name: answer.name.trim() || site.host,
    language: answer.language.trim().toLowerCase().slice(0, 2),
    editorial: answer.editorial,
    adult: answer.adult,
    category: answer.category,
  }
}

/**
 * A second look at a site the catalog is about to show in a category: choosing among twenty
 * categories, a small model puts some sites where they do not belong (motor racing among video
 * games, a trading platform among deals), while asking whether one subject is the site's own
 * catches most of them.
 */
export type Check = { host: string; model: string; prompt: string; feedUrl: string; category: string; fits: boolean }

const CHECK_SYSTEM = [
  'You check where a site belongs in the catalog of a news and feed reading app.',
  "Given a site's address, names, description and the latest titles of its feed, and a subject,",
  'answer in JSON with "fits": true when the site is a publication whose main subject is that subject.',
  'False when the subject is only one topic among others on the site, or when the site is a shop, a',
  "company's or organization's own pages, a service, a tool, a forum, a database or a reference, or when",
  'it offers downloads or copies of music, films, series, comics, games or apps.',
  'False as well when the site is devoted to a single artist, band, celebrity, sports team or club, or a single game: a fan site or an official site.',
].join('\n')

export const CHECK_VERSION = createHash('sha256')
  .update(CHECK_SYSTEM + JSON.stringify(CATEGORIES.map(({ id, about }) => [id, about])))
  .digest('hex')
  .slice(0, 8)

export async function check(site: Probe, category: string, model: string): Promise<Check> {
  if (!site.feed) throw new Error(`${site.host} has no feed to read`)
  const about = CATEGORIES.find((known) => known.id === category)?.about ?? category
  const answer = await ask(model, CHECK_SYSTEM, `${describe(site)}\n\nSubject: ${about}`, 'CheckAnswer')
  return { host: site.host, model, prompt: CHECK_VERSION, feedUrl: site.feed.url, category, fits: answer.fits }
}

const SECTION_CHECK_SYSTEM = [
  'You check where a section of a large site belongs in the catalog of a news and feed reading app.',
  "Given the site's name, the feed of one of its sections (its title and latest titles) and a subject,",
  'answer in JSON:',
  '- topic: in a few words, what most of the titles are about.',
  '- weather: true when the feed is a weather section: forecasts, snow, storms, floods, heat waves, road conditions.',
  '- fits: true when that topic is the subject, as it is described, and the feed is not a weather section.',
  'False when the titles are about something else that only shares a word with it: building and real',
  'estate development is not software development, a training course is not programming.',
  'Deals means offers to buy for less, product tests and buying guides: news of shops, prices or daily life is not deals.',
].join('\n')

export const SECTION_CHECK_VERSION = createHash('sha256')
  .update(SECTION_CHECK_SYSTEM + JSON.stringify(CATEGORIES.map(({ id, about }) => [id, about])))
  .digest('hex')
  .slice(0, 8)

/** A second look at a section the model filed under another subject than its site's. */
export async function checkSection(
  host: string,
  siteName: string,
  feed: FeedSample,
  category: string,
  model: string,
): Promise<Check> {
  const about = CATEGORIES.find((known) => known.id === category)?.about ?? category
  const user = [
    `Site: ${siteName} (${host})`,
    `Feed title: ${feed.title}`,
    'Latest titles:',
    ...feed.items.map((item) => `- ${item.title.slice(0, 120)}`),
    '',
    `Subject: ${about}`,
  ].join('\n')
  const answer = await ask(model, SECTION_CHECK_SYSTEM, user, 'SectionCheckAnswer')
  return {
    host,
    model,
    prompt: SECTION_CHECK_VERSION,
    feedUrl: feed.url,
    category,
    fits: answer.fits && !answer.weather,
  }
}

/**
 * A last question before a site is shown: nothing here should point at pirated works or at
 * gambling. Asked on its own, as the model misses it among other questions.
 */
export type Vetting = {
  host: string
  model: string
  prompt: string
  feedUrl: string
  piracy: boolean
  gambling: boolean
}

const VET_SYSTEM = [
  'You screen sites before they are listed in a public catalog of news and feed reading.',
  "Given a site's address, names, description and the latest titles of its feed, answer in JSON.",
  '- piracy: true when the site itself gives downloads or live streams of music, films, series, matches, games or magazines',
  "  that it does not own, such as free MP3 downloads of artists' songs or free streams of sports broadcasts.",
  '  False for news, reviews, lyrics, listings or schedules about them.',
  '- gambling: true when the site is a casino, a betting or money game operator, or mainly promotes them.',
].join('\n')

export const VET_VERSION = createHash('sha256').update(VET_SYSTEM).digest('hex').slice(0, 8)

export async function vet(site: Probe, model: string): Promise<Vetting> {
  if (!site.feed) throw new Error(`${site.host} has no feed to read`)
  const answer = await ask(model, VET_SYSTEM, describe(site), 'VetAnswer')
  return {
    host: site.host,
    model,
    prompt: VET_VERSION,
    feedUrl: site.feed.url,
    piracy: answer.piracy,
    gambling: answer.gambling,
  }
}

/**
 * What a site is, asked of sites no source vouches for: a newspaper and a hospital both have
 * a feed of news, and only one is a publication. Asked on its own, as the question of whether a
 * site is editorial, among others, lets most organizations through.
 */
export type Kind = { host: string; model: string; prompt: string; feedUrl: string; kind: KindName }

const KIND_SYSTEM = [
  'You sort websites for the catalog of a news and feed reading app, which lists publications people follow for what they write.',
  "Given a site's address, names, description and the latest titles of its feed, answer in JSON with what the site is:",
  '- publication: its purpose is publishing: a newspaper, magazine, news site, radio or TV newsroom, blog, creator,',
  '  review or recipe site, deal hunter. It may sell ads or subscriptions.',
  '- organization: a company, brand, bank, insurer, hospital, clinic, pharmacy, school, university, public body,',
  '  club, federation, association, venue or transport operator, even when it publishes news, advice or a blog.',
  '- shop: it sells products or services, even with a blog or buying guides of its own.',
  '- service: a tool, an app, a game, weather, prices, listings, downloads, streams or a database.',
  '- community: a forum or a site whose posts are written by its members.',
].join('\n')

export const KIND_VERSION = createHash('sha256').update(KIND_SYSTEM).digest('hex').slice(0, 8)

export async function kind(site: Probe, model: string): Promise<Kind> {
  if (!site.feed) throw new Error(`${site.host} has no feed to read`)
  const answer = await ask(model, KIND_SYSTEM, describe(site), 'KindAnswer')
  return { host: site.host, model, prompt: KIND_VERSION, feedUrl: site.feed.url, kind: answer.kind }
}

/**
 * One feed of a large site's sections: what it is about, in the catalog's categories, and the
 * short name of its section. Its titles tell more than its own title, often the site's name.
 */
export type Section = {
  host: string
  model: string
  prompt: string
  feedUrl: string
  /** The section's short name, without the site's: "Golf". */
  name: string
  /** A category, "general" for the feed of the whole site, or "other". */
  category: string
}

export type SectionAnswer = { name: string; category: CategoryId | 'general' | 'other' }

const SECTION_SYSTEM = [
  'You sort the feeds of a large news site for the catalog of a news and feed reading app.',
  "Given the site's name and one of its feeds (its title and latest titles), answer in JSON:",
  '- name: the short name of the section the feed covers, in the language of its titles, without the',
  '  site\'s name: "Golf", "Politique", "Recettes". For the feed of the whole site, the site\'s name.',
  "- category: general when the feed carries the whole site's news or its front page, else the one subject of",
  '  this list its titles are about:',
  ...CATEGORIES.map((category) => `  ${category.id}: ${category.about}`),
  `  ${OTHER}: none of the above (horoscopes, games, weather, obituaries, the site's own announcements, videos only...)`,
].join('\n')

export const SECTION_VERSION = createHash('sha256').update(SECTION_SYSTEM).digest('hex').slice(0, 8)

export async function section(host: string, siteName: string, feed: FeedSample, model: string): Promise<Section> {
  const user = [
    `Site: ${siteName} (${host})`,
    `Feed title: ${feed.title}`,
    'Latest titles:',
    ...feed.items.map((item) => `- ${item.title.slice(0, 120)}`),
  ].join('\n')
  const answer = await ask(model, SECTION_SYSTEM, user, 'SectionAnswer')
  return {
    host,
    model,
    prompt: SECTION_VERSION,
    feedUrl: feed.url,
    name: answer.name.trim(),
    category: answer.category,
  }
}
