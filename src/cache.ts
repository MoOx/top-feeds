import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/** Where downloads and the answers of slow steps are kept, so that a run picks up where it stopped. */
export const CACHE_DIR = join(ROOT, '.cache')

/** The API's files, served by GitHub Pages next to the page that browses them. */
export const API_DIR = join(ROOT, 'docs', 'v1')

/** Reports to judge a run by. Not published. */
export const REPORT_DIR = join(ROOT, 'reports')

/**
 * Records kept one JSON line each: a line is written as soon as its work is done, so an
 * interrupted run loses nothing, and the next one only does what is missing.
 */
export class JsonLines<T> {
  readonly path: string
  readonly records = new Map<string, T>()
  private readonly keyOf: (record: T) => string

  constructor(path: string, keyOf: (record: T) => string) {
    this.path = path
    this.keyOf = keyOf
    if (!existsSync(path)) return
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const record = JSON.parse(line) as T
        this.records.set(keyOf(record), record)
      } catch {
        // A line cut by an interrupted run: its work is done again.
      }
    }
  }

  get(key: string): T | undefined {
    return this.records.get(key)
  }

  add(record: T): void {
    mkdirSync(dirname(this.path), { recursive: true })
    appendFileSync(this.path, `${JSON.stringify(record)}\n`)
    this.records.set(this.keyOf(record), record)
  }
}

/** Runs the work for every item, a few at a time, and says how far it is now and then. */
export async function forEachLimit<T>(
  items: T[],
  limit: number,
  label: string,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0
  let done = 0
  let lastReport = Date.now()
  const started = Date.now()
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next]
      next += 1
      await work(item)
      done += 1
      if (Date.now() - lastReport > 15000 || done === items.length) {
        lastReport = Date.now()
        const seconds = Math.round((Date.now() - started) / 1000)
        console.error(`${label}: ${done}/${items.length} in ${seconds}s`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}
