import { createHash } from 'node:crypto'

import { CATEGORIES, OTHER } from './config.ts'
import type { Probe } from './probe.ts'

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
  category: string
}

const OLLAMA = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434'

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

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    language: { type: 'string' },
    editorial: { type: 'boolean' },
    adult: { type: 'boolean' },
    category: { type: 'string', enum: [...CATEGORIES.map((category) => category.id), OTHER] },
  },
  required: ['name', 'language', 'editorial', 'adult', 'category'],
}

function describe(site: Probe): string {
  const feed = site.feed
  const lines = [`Address: ${site.host}`]
  if (site.siteName) lines.push(`Site name: ${site.siteName}`)
  if (site.pageTitle) lines.push(`Page title: ${site.pageTitle}`)
  if (feed?.title) lines.push(`Feed title: ${feed.title}`)
  if (site.description) lines.push(`Description: ${site.description.slice(0, 240)}`)
  if (feed) lines.push('Latest titles:', ...feed.items.map((item) => `- ${item.title.slice(0, 120)}`))
  return lines.join('\n')
}

/** One question to the local model, answered in JSON that follows the schema. */
async function ask<T>(model: string, system: string, user: string, schema: object): Promise<T> {
  const response = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      format: schema,
      think: false,
      stream: false,
      keep_alive: '30m',
      options: { temperature: 0, num_ctx: 4096 },
    }),
  })
  if (!response.ok) throw new Error(`Ollama: HTTP ${response.status} ${await response.text()}`)
  const body = (await response.json()) as { message: { content: string } }
  return JSON.parse(body.message.content) as T
}

export async function classify(site: Probe, model: string): Promise<Verdict> {
  if (!site.feed) throw new Error(`${site.host} has no feed to read`)
  const answer = await ask<Omit<Verdict, 'host' | 'model' | 'prompt' | 'feedUrl'>>(
    model,
    SYSTEM,
    describe(site),
    SCHEMA,
  )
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
].join('\n')

export const CHECK_VERSION = createHash('sha256')
  .update(CHECK_SYSTEM + JSON.stringify(CATEGORIES.map(({ id, about }) => [id, about])))
  .digest('hex')
  .slice(0, 8)

export async function check(site: Probe, category: string, model: string): Promise<Check> {
  if (!site.feed) throw new Error(`${site.host} has no feed to read`)
  const about = CATEGORIES.find((known) => known.id === category)?.about ?? category
  const answer = await ask<{ fits: boolean }>(model, CHECK_SYSTEM, `${describe(site)}\n\nSubject: ${about}`, {
    type: 'object',
    properties: { fits: { type: 'boolean' } },
    required: ['fits'],
  })
  return { host: site.host, model, prompt: CHECK_VERSION, feedUrl: site.feed.url, category, fits: answer.fits }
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
  const answer = await ask<{ piracy: boolean; gambling: boolean }>(model, VET_SYSTEM, describe(site), {
    type: 'object',
    properties: { piracy: { type: 'boolean' }, gambling: { type: 'boolean' } },
    required: ['piracy', 'gambling'],
  })
  return {
    host: site.host,
    model,
    prompt: VET_VERSION,
    feedUrl: site.feed.url,
    piracy: answer.piracy,
    gambling: answer.gambling,
  }
}
