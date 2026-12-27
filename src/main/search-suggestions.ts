// Search suggestions: while the user types, a list of queries from the search engine itself appears under the field.
//
// THIS IS A LEAK BY DEFINITION, so it is off by default and explained in settings: every typed letter goes
// to the search engine before you press Enter. What we do to keep the leak minimal:
//  - the request goes through the session of THE tab it came from, i.e. through the proxy/VPN of its profile. The real address
//    is not exposed, and the search engine sees the profile, not you (a fetch from the default session would go directly, which is not allowed);
//  - without cookies and without a Referer header (credentials: 'omit'), so suggestions are not tied to a search engine account;
//  - no more than once per 150 ms on the page side, an answer shorter than 3 seconds, the excess is dropped;
//  - we trust the answer only as data: strings only, length and count limited, the page inserts them via textContent.
import { ipcMain, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'
import { isTrustedStartSender } from './internal-page'
import { CH, type SearchEngine } from '../shared/ipc'
import type { Settings } from './settings'
import { readBoundedText } from './read-bounded-response'

const SUGGESTION_REPLY_LIMIT = 64 * 1024

const ADDRESSES: Record<SearchEngine, (q: string) => string> = {
  google: (q) => `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://duckduckgo.com/ac/?type=list&q=${encodeURIComponent(q)}`,
  startpage: (q) => `https://www.startpage.com/osuggestions?q=${encodeURIComponent(q)}`,
}

/** Parsing an OpenSearch format answer: [query, [suggestions, ...], ...]. Everything else is an empty list. */
export function parseReply(data: unknown): string[] {
  if (!Array.isArray(data) || !Array.isArray(data[1])) return []
  return data[1].filter((ss): ss is string => typeof ss === 'string' && ss.length > 0 && ss.length <= 120).slice(0, 7)
}

/**
 * Ask the search engine for suggestions via the PASSED session (the profile's session: through its proxy, without cookies and referrer).
 * Shared by the start page and the address bar, so the leak rules are in one place.
 */
export async function requestTips(sess: Session, searchEngine: SearchEngine, request: string): Promise<string[]> {
  const doing = ADDRESSES[searchEngine]
  const q = request.trim().slice(0, 100)
  if (!doing || q.length < 2) return []
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 3000)
  try {
    const rr = await sess.fetch(doing(q), { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', headers: { Accept: 'application/json' } })
    if (!rr.ok) { await rr.body?.cancel().catch(() => {}); return [] }
    const text = await readBoundedText(rr, SUGGESTION_REPLY_LIMIT)
    return text === null ? [] : parseReply(JSON.parse(text))
  } catch { return [] } finally { clearTimeout(timer) }
}

export function attachSearchTips(settings: Settings, currentSession: (wc: WebContents) => Session | undefined): void {
  ipcMain.handle(CH.searchTipsInfo, async (e: IpcMainInvokeEvent, request: unknown): Promise<string[]> => {
    if (!isTrustedStartSender(e, ['index.html']) || typeof request !== 'string') return []
    const nn = settings.get()
    if (!nn.searchTips) return []
    const ses=currentSession(e.sender)
    if (!ses || ses!==e.sender.session) return []
    const found=await requestTips(ses, nn.searchEngine, request)
    return currentSession(e.sender)===ses && settings.get().searchTips ? found : []
  })
}
