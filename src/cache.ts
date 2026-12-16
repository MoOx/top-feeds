import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Shapes } from './shapes.ts'
import { is } from './validate.ts'

const ROOT = dirname(import.meta.dirname)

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
export class JsonLines<K extends keyof Shapes> {
  public readonly path: string
  public readonly records = new Map<string, Shapes[K]>()
  private readonly keyOf: (record: Shapes[K]) => string

  /** A line that is not of the shape given, written by an older version, is left aside. */
  public constructor(shape: K, path: string, keyOf: (record: Shapes[K]) => string) {
    this.path = path
    this.keyOf = keyOf
    if (!existsSync(path)) return
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const record: unknown = JSON.parse(line)
        if (is(shape, record)) this.records.set(keyOf(record), record)
      } catch {
        // A line cut by an interrupted run: its work is done again.
      }
    }
  }

  public get(key: string): Shapes[K] | undefined {
    return this.records.get(key)
  }

  public add(record: Shapes[K]): void {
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
  // One iterator for every worker: each takes the next item.
  const queue = items.values()
  let done = 0
  let lastReport = Date.now()
  const started = Date.now()
  const worker = async (): Promise<void> => {
    for (const item of queue) {
      await work(item)
      done += 1
      if (Date.now() - lastReport > 15_000 || done === items.length) {
        lastReport = Date.now()
        const seconds = Math.round((Date.now() - started) / 1000)
        console.error(`${label}: ${done}/${items.length} in ${seconds}s`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}
