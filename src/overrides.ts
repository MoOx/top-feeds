import { readFileSync } from 'node:fs'

import type { CategoryId } from './api.ts'
import { hostOf } from './feed.ts'
import { parse } from './validate.ts'

/**
 * Corrections made by hand in overrides.json, by host without "www.". They win over the model
 * and last from one month to the next.
 */
export type Override = {
  /** Never listed. */
  exclude?: true
  /** Listed in this category, whatever the model says. */
  category?: CategoryId
  name?: string
  /** The feed to follow, when the one found is wrong or none is. */
  feed?: string
}

export type Overrides = Record<string, Override>

const overrides = parse('Overrides', JSON.parse(readFileSync(new URL('../overrides.json', import.meta.url), 'utf8')))

/** The correction for a site, by the host it is ranked under or the one it leads to. */
export function overrideFor(host: string, site?: string | null): Override {
  return overrides[host] ?? overrides[hostOf(site ?? '')] ?? {}
}
