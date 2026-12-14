# Top Feeds

The most visited sites you can follow by RSS or Atom, by language and category.

- **Browse**: https://moox.github.io/top-feeds/
- **API**: static JSON files, no key, about 10 KB compressed per catalog

## API

| File | Content |
|---|---|
| [`v1/index.json`](https://moox.github.io/top-feeds/v1/index.json) | the catalogs there are, with their language, month and number of sites |
| `v1/<language>.json` | sites in a language, such as [`v1/fr.json`](https://moox.github.io/top-feeds/v1/fr.json) |
| [`v1/global.json`](https://moox.github.io/top-feeds/v1/global.json) | the most visited sites worldwide, in any language |

```json
{
  "id": "fr",
  "language": "fr",
  "month": "202611",
  "categories": [
    {
      "id": "news",
      "name": "Actualité",
      "sites": [{ "name": "Le Monde", "site": "https://www.lemonde.fr/", "feed": "https://www.lemonde.fr/rss/une.xml" }]
    }
  ]
}
```

Categories hold 50 sites at most, the most visited first: take the first 10 for a short
list. Category ids are the same in every catalog. A category without a site is left out. In
`global.json`, `language` is null and each site has its own.

## How sites are chosen

Nobody pays for a place. `src/config.ts` holds the settings, and no site is named in the
code: the few corrections made by hand are in `overrides.json`.

1. **Candidates**: the most visited sites of the Chrome UX Report, by country or worldwide.
2. **Screening**: Cloudflare's family resolver (1.1.1.3) leaves out adult and malware sites.
3. **Reading**: the home page, and the feed it declares or keeps at a usual address.
4. **Activity**: a feed with nothing new for 30 days is left out.
5. **Classification**: a local model (`qwen3:8b`, through Ollama) reads the site's names and
   latest titles. It gives the language, the category, and whether it is a publication.
6. **Second look**: the model is asked again whether the category is the site's main subject,
   then whether the site offers pirated works or gambling.

A small model makes mistakes: some sites are in the wrong category, missing, or should not
be there. Being listed is not an endorsement.

## Correct a mistake

Edit [`overrides.json`](overrides.json) and open a pull request, or open an issue. It wins
over the model, and lasts. Sites are named by host, without `www.`:

```json
{
  "example.com": { "exclude": true },
  "example.org": { "category": "tech" },
  "example.net": { "category": "news", "name": "Example", "feed": "https://example.net/rss.xml" }
}
```

A site must still be among the most visited ones, with an active feed. Excluded: pirated
works, gambling, shops, and companies' own pages, as none of them is something to read.

## Build

Needs Node 24 or later, and [Ollama](https://ollama.com) with `ollama pull qwen3:8b`.

```sh
npm install
npm run build            # every catalog
npm run build -- fr      # one catalog
```

Options: `--top 50` (sites per category), `--limit 200` (first sites only, for a quick try),
`--month 202611`, `--model`, `--read-only` (stop before the model).

The API files go to `docs/v1/`, and a report to judge them by to `reports/`. The first build
of a catalog takes a few hours on a laptop. Answers are kept in `.cache/`, so the next months
are much faster: only new sites and changed feeds go to the model, known feeds are read
without their home page, and a site without a feed is tried again after 3 months.

## License

Code: [MIT](LICENSE). Data in `docs/v1/`: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
credit "Top Feeds" with a link to this repository.

Built from the [Chrome UX Report](https://developer.chrome.com/docs/crux) by Google (CC BY
4.0), through [zakird/crux-top-lists](https://github.com/zakird/crux-top-lists). Changes:
filtered and classified as described above. Names and feeds belong to their publishers.
