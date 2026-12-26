import type { Catalog, Site } from './api.ts'
import { originsOf, readClues } from './country.ts'
import { catalogIds, readCatalog, writeCatalog, writeIndex } from './publish.ts'

/**
 * Gives the catalogs already built the country of their sites, without a build: nothing else in
 * them changes. `npm run countries -- fr pt` does only these.
 */

const asked = process.argv.slice(2)
const catalogs = (asked.length > 0 ? asked : catalogIds()).map((id) => readCatalog(id))
const sitesOf = (catalog: Catalog): string[] =>
  catalog.categories.flatMap((category) => category.sites.map((one) => one.site))

for (const [month, ofMonth] of Map.groupBy(catalogs, (catalog) => catalog.month)) {
  const clues = await readClues(
    ofMonth.flatMap((catalog) => sitesOf(catalog)),
    month,
  )
  for (const catalog of ofMonth) {
    const origins = originsOf(sitesOf(catalog), clues)
    const withCountry = (site: Site): Site => {
      const { country: _, ...rest } = site
      const origin = origins.get(site.site)
      return origin ? { ...rest, country: origin.country } : rest
    }
    const categories = catalog.categories.map((one) => ({ ...one, sites: one.sites.map(withCountry) }))
    if (JSON.stringify(categories) === JSON.stringify(catalog.categories)) continue
    writeCatalog({ ...catalog, updated: new Date().toISOString(), categories })
    console.error(`${catalog.id}: ${origins.size} sites with a country`)
  }
}
writeIndex()
