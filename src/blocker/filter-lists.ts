import { CosmeticFilter } from '@ghostery/adblocker'
import { readBoundedText } from '../main/read-bounded-response'

export const UPSTREAM_FILTERS = 'https://raw.githubusercontent.com/uBlockOrigin/uAssetsCDN/main/filters/'
// The upstream advblock.txt subscription is an HTTP redirect to ruadlist.txt.
// Use the canonical subscription, keeping redirect-error behavior for all lists.
export const RUSSIAN_FILTERS = [
  'https://easylist-downloads.adblockplus.org/ruadlist.txt',
  'https://easylist-downloads.adblockplus.org/cntblock.txt',
] as const
const FILTER_REPLY_LIMIT = 8 * 1024 * 1024

export function encodeScriptletArguments(text: string): string {
  return text.split('\n').map((line) => {
    const filter = CosmeticFilter.parse(line)
    if (!filter?.isScriptInject()) return line
    const script = filter.parseScript()
    if (!script) return line
    const start = line.indexOf('+js(')
    if (start < 0) return line
    const argumentsText = script.args.map((argument) => encodeURIComponent(argument)).join(', ')
    return line.slice(0, start) + '+js(' + script.name + (script.args.length ? ', ' + argumentsText : '') + ')'
  }).join('\n')
}

export async function fetchFilters(url: string): Promise<Response> {
  const endpoint = new URL(url)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) throw new Error('Invalid filter endpoint')
  // An app-wide refresh has no profile credentials or referrer. Static list
  // URLs must not silently initiate a connection to a redirect destination.
  const response = await fetch(endpoint.href, { signal: AbortSignal.timeout(15_000), credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error('Filter download failed: HTTP ' + response.status)
  }
  // Ghostery would otherwise call response.text() without a size bound.
  // Limit both direct filter lists/resources and converted upstream lists.
  const text = await readBoundedText(response, FILTER_REPLY_LIMIT)
  if (text === null) throw new Error('Filter download exceeded the response limit or was unreadable')
  const result = endpoint.href.startsWith(UPSTREAM_FILTERS) ? encodeScriptletArguments(text) : text
  if (Buffer.byteLength(result, 'utf8') > FILTER_REPLY_LIMIT) throw new Error('Converted filter list exceeded the response limit')
  // Rebuild only the decoded content type: an upstream Content-Encoding or
  // Content-Length describes the original transport, not this new body.
  return new Response(result, { headers: { 'content-type': response.headers.get('content-type') ?? 'text/plain; charset=utf-8' } })
}
