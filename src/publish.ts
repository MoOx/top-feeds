import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Catalog, CatalogIndex } from './api.ts'
import { API_DIR } from './cache.ts'
import { LISTS } from './config.ts'
import { countCountries } from './country.ts'
import { parse } from './validate.ts'

/** The API's files, read and written: each is held to its published schema. */

export function catalogIds(): string[] {
  return Object.keys(LISTS).filter((id) => existsSync(catalogPath(id)))
}

export function readCatalog(id: string): Catalog {
  return parse('Catalog', JSON.parse(readFileSync(catalogPath(id), 'utf8')))
}

/** Writes a catalog and gives the text written. */
export function writeCatalog(catalog: Catalog): string {
  const json = JSON.stringify(parse('Catalog', catalog))
  writeFileSync(catalogPath(catalog.id), json)
  return json
}

/** The catalogs there are, from the files themselves: a run may build only one of them. */
export function writeIndex(): void {
  const catalogs = catalogIds().map((id) => {
    const { language, month, updated, categories } = readCatalog(id)
    const sites = categories.flatMap((category) => category.sites)
    const countries = language === null ? [] : countCountries(sites)
    return { id, language, month, updated, sites: sites.length, ...(countries.length > 0 ? { countries } : {}) }
  })
  const index: CatalogIndex = { catalogs }
  writeFileSync(join(API_DIR, 'index.json'), JSON.stringify(parse('CatalogIndex', index)))
}

function catalogPath(id: string): string {
  return join(API_DIR, `${id}.json`)
}
