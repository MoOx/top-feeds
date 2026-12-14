import { readFileSync } from 'node:fs'

import { CATEGORIES } from './config.ts'
import { hostOf } from './feed.ts'

/**
 * Corrections made by hand in overrides.json, by host without "www.". They win over the model
 * and last from one month to the next.
 */
export type Override = {
  /** Never listed. */
  exclude?: true
  /** Listed in this category, whatever the model says. */
  category?: string
  name?: string
  /** The feed to follow, when the one found is wrong or none is. */
  feed?: string
}

const overrides = JSON.parse(readFileSync(new URL('../overrides.json', import.meta.url), 'utf8')) as Record<
  string,
  Override
>

const FIELDS = ['exclude', 'category', 'name', 'feed']
for (const [host, override] of Object.entries(overrides)) {
  const unknown = Object.keys(override).find((field) => !FIELDS.includes(field))
  if (unknown) throw new Error(`overrides.json: ${host} has an unknown field "${unknown}"`)
  if (override.category && !CATEGORIES.some(({ id }) => id === override.category))
    throw new Error(`overrides.json: ${host} has an unknown category "${override.category}"`)
}

/** The correction for a site, by the host it is ranked under or the one it leads to. */
export function overrideFor(host: string, site?: string | null): Override {
  return overrides[host] ?? overrides[hostOf(site ?? '')] ?? {}
}
