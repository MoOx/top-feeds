import type { Probe } from './probe.ts'

/** The alphabets a name can be written in. Latin is left out: a name in Latin letters is common in every language. */
const ALPHABETS = ['Arabic', 'Cyrillic', 'Devanagari', 'Bengali', 'Greek', 'Hangul', 'Hebrew', 'Thai'].map(
  (script) => new RegExp(`\\p{Script=${script}}`, 'u'),
)

/**
 * The name the model gives a site, unless it is misspelled: it sometimes slips a letter of another alphabet
 * into a name ("لакوم" for "لكم"). A name with an alphabet the site never uses is replaced by the site's own.
 */
export function nameOf(name: string, read: Probe): string {
  const own = [read.siteName, read.feed?.title, read.pageTitle].find((text) => text?.trim())
  if (!own) return name
  const titles = read.feed?.items.map((item) => item.title) ?? []
  const texts = [read.siteName, read.pageTitle, read.description, read.feed?.title, ...titles].join(' ')
  return ALPHABETS.some((alphabet) => alphabet.test(name) && !alphabet.test(texts)) ? own.trim() : name
}

/** Common characters that differ between the two ways to write Chinese, one for one. */
const TRADITIONAL = new Set(
  '們這來時會說國對發經過還沒學樣開關點電網灣報導與為於業產務實際將應該機車長門問間題體現後裡',
)
const SIMPLIFIED = new Set('们这来时会说国对发经过还没学样开关点电网湾报导与为于业产务实际将应该机车长门问间题体现后里')

/** Whether a Chinese site writes in traditional characters, by the titles of its articles. */
export function isTraditionalChinese(read: Probe): boolean {
  let balance = 0
  for (const char of read.feed?.items.map((item) => item.title).join('') ?? '') {
    if (TRADITIONAL.has(char) && !SIMPLIFIED.has(char)) balance += 1
    if (SIMPLIFIED.has(char) && !TRADITIONAL.has(char)) balance -= 1
  }
  return balance > 0
}
