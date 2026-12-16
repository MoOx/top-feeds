import { parseHTML } from 'linkedom'

import { fetchText, USER_AGENT } from './feed.ts'

/**
 * A site's icon, for apps that show one next to its name: the icon it gives the home screen of a
 * phone, else the largest one it declares, else the usual addresses. Each is checked to answer an
 * image before it is kept.
 */

export type Icon = { host: string; month: string; icon: string | null }

const TIMEOUT_MS = 10_000

export async function findIcon(host: string, site: string, month: string): Promise<Icon> {
  const candidates: string[] = []
  try {
    const page = await fetchText(site, 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8')
    const { document } = parseHTML(page.text)
    const base = URL.parse(document.querySelector('base[href]')?.getAttribute('href') ?? '', page.url)?.href ?? page.url
    const declared: { url: string; rank: number }[] = []
    for (const link of document.querySelectorAll('link[rel][href]')) {
      const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/u)
      const url = URL.parse(link.getAttribute('href')?.trim() ?? '', base)
      if (!url || !/^https?:$/u.test(url.protocol)) continue
      const size = Math.max(
        0,
        ...(link.getAttribute('sizes') ?? '')
          .split(/\s+/u)
          .map((sizes) => Number(sizes.split('x')[0]))
          .filter((side) => Number.isFinite(side)),
      )
      if (rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed')) {
        declared.push({ url: url.href, rank: 2000 + (size > 0 ? size : 180) })
      } else if (rel.includes('icon')) {
        const svg = url.pathname.endsWith('.svg') || link.getAttribute('type') === 'image/svg+xml'
        declared.push({ url: url.href, rank: svg ? 1000 : Math.max(size, 16) })
      }
    }
    candidates.push(...declared.toSorted((a, b) => b.rank - a.rank).map(({ url }) => url))
  } catch {
    // The page refused: the usual addresses may still answer.
  }
  const origin = URL.parse(site)?.origin ?? `https://${host}`
  candidates.push(`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`)
  const secure = candidates.map((url) => url.replace(/^http:\/\//iu, 'https://'))
  for (const url of [...new Set(secure)].slice(0, 6)) if (await isImage(url)) return { host, month, icon: url }
  return { host, month, icon: null }
}

async function isImage(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'image/*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return false
    const type = response.headers.get('content-type') ?? ''
    const body = await response.arrayBuffer()
    // Some servers send icons without a type, never as a page.
    const untyped =
      (type === '' || type.startsWith('application/octet-stream')) && /\.(?:ico|png|svg)(?:\?|$)/iu.test(url)
    return body.byteLength > 0 && (type.startsWith('image/') || untyped)
  } catch {
    return false
  }
}
