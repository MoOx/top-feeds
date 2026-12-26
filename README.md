# Top Feeds

Sites worth following, by their RSS or Atom feed or their sitemap for news, by language and category: publications that several sources
vouch for, ordered by how much they are visited.

- **Browse**: https://moox.github.io/top-feeds/
- **API**: static JSON files, no key, about 10 KB compressed per catalog

## API

| File                                                                | Content                                                                                  |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [`v1/index.json`](https://moox.github.io/top-feeds/v1/index.json)   | the catalogs there are, with their language, month and number of sites                   |
| `v1/<language>.json`                                                | sites in a language, such as [`v1/fr.json`](https://moox.github.io/top-feeds/v1/fr.json) |
| [`v1/global.json`](https://moox.github.io/top-feeds/v1/global.json) | international sites: among the most visited in six language areas or more, any language  |

```json
{
  "id": "fr",
  "language": "fr",
  "month": "202611",
  "categories": [
    {
      "id": "news",
      "name": "Actualité",
      "sites": [
        {
          "name": "Le Monde",
          "site": "https://www.lemonde.fr/",
          "feed": "https://www.lemonde.fr/rss/une.xml",
          "icon": "https://www.lemonde.fr/bucket/resources/front/static/img/logos/pwa-180.png"
        }
      ]
    }
  ]
}
```

| Field      | Content                                                                                                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | the publication's name                                                                                                                                                                                           |
| `site`     | its home page                                                                                                                                                                                                    |
| `feed`     | its RSS or Atom feed, checked to have published in the last 90 days                                                                                                                                              |
| `sitemap`  | for a site without a feed, in place of `feed`: its sitemap for news, which lists the articles of its last two days with their titles and dates                                                                   |
| `complete` | optional, for a site with sections: `true` when its feed or sitemap lists everything its sections publish, so that following it is enough, `false` when it is only a selection. Absent when it could not be told |
| `sections` | optional: feeds of the site's sections about the category, each a `name` ("Golf") and a `feed`. A site is listed once in a category, and may be in several through its sections                                  |
| `icon`     | optional: the icon it gives phones' home screens, else the largest it declares, else `/favicon.ico`, checked to answer an image. Size and format vary: draw it in a fixed square                                 |
| `country`  | optional: the country it comes from, not those it is read in, as an ISO 3166-1 alpha-2 code ("CA"). Absent when in doubt                                                                                         |
| `language` | only in `global.json`, where the catalog's `language` is null                                                                                                                                                    |

In `index.json`, the catalog of a language also has `countries`, when known: the countries its
sites come from and how many `sites` each has, the most first. A site counts once there, whatever
its categories. With both, an app can show the press of its reader's country first.

Categories hold every site found, best first: take the first 10 for a short list. A category
without a site is left out of a catalog. Category ids are the same in every catalog,
and `name` is given in the catalog's language: `news`, `local`, `business`, `marketing`,
`tech`, `dev`, `security`, `design`, `science`, `health`, `sports`, `gaming`, `screen` (films
and series), `music`, `culture`, `food`, `travel`, `style`, `home`, `auto`, `parenting`, `planet`,
`deals`. Ids can be added, never changed: an app should skip one it does not know.

### Types

The shapes above are TypeScript types in [`src/api.ts`](src/api.ts), which has no import. To use them:

- download [`v1/api.d.ts`](https://moox.github.io/top-feeds/v1/api.d.ts) next to your code;
- or install the repository and import them:

  ```sh
  npm install --save-dev github:MoOx/top-feeds
  ```

  ```ts
  import type { Catalog, CatalogIndex, CategoryId } from 'top-feeds/api'
  ```

[`v1/schema.json`](https://moox.github.io/top-feeds/v1/schema.json) is the JSON Schema generated
from these types, to check a file before trusting it. Each build checks the files it writes
against it.

Files are rebuilt each month and keep their shape within `v1`. Served by GitHub Pages, with
CORS open to every origin.

## How sites are chosen

Nobody pays for a place. `src/config.ts` holds the settings, and no site is named in the
code: the few corrections made by hand are in `overrides.json`.

1. **Candidates**, from several sources:
   - [Wikidata](https://www.wikidata.org): newspapers, magazines, news sites and agencies, blogs,
     with their official site, language and country;
   - [awesome-rss-feeds](https://github.com/plenaryapp/awesome-rss-feeds): feeds picked by
     subject and by country;
   - the news outlets [GDELT](https://www.gdeltproject.org) reads, by country, where the two
     above know little: Asia and the Arab world;
   - [chinese-independent-blogs](https://github.com/timqian/chinese-independent-blogs), for Chinese;
   - the sites the [Wikipedia](https://dumps.wikimedia.org) of the language cites far more than
     the others do: the press its editors rely on;
   - the sites most shared on [Hacker News](https://news.ycombinator.com) and
     [Lobsters](https://lobste.rs) over a year, for development and security;
   - the most visited sites of the Chrome UX Report, by country or worldwide, which also give
     the order;
   - the sites of the most followed developers and of the organizations on
     [GitHub](https://github.com), by the place their profile gives, for the blogs too little
     visited for Chrome's report;
   - the sites that the publications of the last catalog link to in their own feeds, when at
     least two of them do.
2. **Screening**: Cloudflare's family resolver (1.1.1.3) leaves out adult and malware sites.
3. **Reading**: the home page, and the feed it declares or keeps at a usual address, else the
   one a source gives, else the sitemap for news its robots.txt declares: every article of its
   last two days with its title and date, the format search engines read for news. A feed a source gives that only a hosting service serves is left out.
4. **Activity**: a feed or sitemap with nothing new for 90 days is left out: a slow publication or a seasonal section stays. A development blog may stay six months.
5. **Classification**: a local model (`qwen3:8b`, through Ollama) reads the site's names and
   latest titles. It gives the language, the category, and whether it is a publication.
6. **Publication or not**: a site no source vouches for, and without a sitemap for news, is kept
   only when a larger model (`qwen3:14b`) also calls it a publication rather than a shop, a
   service, an organization or a forum.
7. **Second look**: the model is asked again whether the category is the site's main subject
   (a site devoted to one artist, team or game does not fit), then whether the site offers
   pirated works or gambling. A site a source names as a publication is never left out here:
   when the second look refuses the source's category, it takes the model's.
8. **Sections**: a site that lists its feeds on a page of its own, linked from its home page
   as "RSS" or kept at an address such as `/rss`, has each feed of that page that published in
   the last 90 days sorted into a category by the model. A site is then listed in each category
   with its sections about it, and a feed found there replaces a sitemap for news, unless it
   holds less of the site. A large site
   (in the 10,000 most visited, or named by a source) without such a page has the sections of
   its menu tried at the addresses its main feed suggests (`/sport/rss.xml` for `/rss.xml`).
9. **Complete or not**: the recent articles of a site's sections are looked for in its main
   feed, over the time that feed spans. With 90% of them or more it is said to be complete, else
   a selection. Under 8 articles to compare, nothing is said. No model is asked.
10. **Twins**: one publication reached at two addresses (a second domain, a subdomain for its
    videos) is listed once per category, at the better place.
11. **Icon**: read from the home page of each site shown.
12. **Country**: the one [Wikidata](https://www.wikidata.org) gives the site's owner (its country,
    where it was first published, its seat), else the national domain, else the country where
    Chrome's report ranks the site ten times better than in any other the catalogs read, when none
    of the 200 others ranks it better still. A domain counts when nine in ten of the sites Wikidata
    knows under it are from its country (`.ca` does, `.tv` does not), and the ranks of a country
    count in a catalog when they are right for its sites whose country is known. When the clues
    disagree, no country is given.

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

Needs Node 24 or later, and [Ollama](https://ollama.com) with `ollama pull qwen3:8b` and
`ollama pull qwen3:14b`.

```sh
npm install
npm run build            # every catalog
npm run build -- fr      # one catalog
npm run countries        # only the countries of the sites, in the files already built
```

Options: `--top 50` (sites per category at most, all by default), `--limit 200` (first sites only, for a quick try),
`--month 202611`, `--model`, `--read-only` (stop before the model), `--no-crux` (other sources only), `--gentle` (the model rests as long as it works, one question at a time: half the speed, the machine half free).

Before a commit, `npm run check` regenerates the schemas from the types (`npm run schema`) and
fails if they changed, then runs TypeScript, [oxlint](https://oxc.rs) with type-aware rules, and
[oxfmt](https://oxc.rs). Every shape read from outside (the model's answers, Hacker News, the
cache, `overrides.json`) is checked against a JSON Schema generated from its type, listed in
`src/shapes.ts`: none is written by hand.

The API files go to `docs/v1/`, and a report to judge them by to `reports/`. The first build
of a catalog takes a few hours on a laptop. Answers are kept in `.cache/`, so the next months
are much faster: only new sites and changed feeds go to the model, known feeds are read
without their home page, and a site without a feed is tried again after 3 months.

## License

Code: [MIT](LICENSE). Data in `docs/v1/`: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
credit "Top Feeds" with a link to this repository.

Built from the [Chrome UX Report](https://developer.chrome.com/docs/crux) by Google (CC BY
4.0), through [zakird/crux-top-lists](https://github.com/zakird/crux-top-lists), from
[Wikidata](https://www.wikidata.org) (CC0) and from
[awesome-rss-feeds](https://github.com/plenaryapp/awesome-rss-feeds) (CC0), the
[GDELT Project](https://www.gdeltproject.org)'s list of news outlets and
[chinese-independent-blogs](https://github.com/timqian/chinese-independent-blogs) (MIT). Hacker News,
Lobsters and the links of Wikipedia only tell which sites are shared or cited often: nothing of theirs is republished. Changes:
filtered and classified as described above. Names, feeds and icons belong to their publishers.
