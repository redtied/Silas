// Talking to our Worker: the only place in the browser from which a purchase goes out to the network. The purchase talks to no one else:
// neither an exchange for the rate (the Worker computes the amount and sends it ready: a browser going to Kraken itself would expose the fact of a purchase),
// nor a QR generator (we draw locally), nor analytics.
//
// All requests are POST, everything substantive in the body. The address holds only a path: addresses settle in any intermediary's logs, bodies do not.
//
// WHAT THE REQUEST GOES THROUGH. If the profile from which the purchase was opened has a proxy, through that profile's session, i.e. through its
// proxy. And here is the main trap: the session of a profile that has had no tabs brought up in this run does NOT know the proxy and would go
// directly, from the home IP. So before every request we ask the session itself how it will go to this address (resolveProxy), and
// if it answers DIRECT we do not go at all: a refusal is better than an exposed address. There is no downgrade "proxy not ready, go direct" anywhere.
import { session, type Session } from 'electron'
import { ROUTE, type OrderReply, type PurchaseMenu, type OrderStatus, type PurchaseError } from '../shared/pro'
import { workerAddresses } from './pay-config'
import { isProxyRoute } from './proxy-routing'
import { readBoundedText } from './read-bounded-response'

const TIMEOUT = 12_000
const REPLY_LIMIT = 32 * 1024 // our Worker answers in hundreds of bytes; a megabyte in a reply is no longer it

export type Reply<T> = { ok: T } | { error: PurchaseError }

// 0 means no proxy: a separate in-memory session, not the profile's session (the profile's cookies and cache have no use for a purchase).
// GOTCHA (caught by net-log): a new Electron session by default takes "system proxy settings", where auto-detect is on,
// and Chromium before the very first request goes looking in the local network for the host "wpad". That is both a leak to the LAN ("someone here is
// requesting something") and a hole: whoever answers wpad assigns the proxy to our purchase. So an explicit direct, as with profile tabs without a proxy.
let directReady: Promise<Session> | null = null
export async function purchaseSession(profileNumber: number, sample: string): Promise<Session | null> {
  if (!Number.isInteger(profileNumber) || profileNumber < 0) return null
  if (profileNumber === 0) {
    directReady ??= (async () => { const s = session.fromPartition('silas-pay'); await s.setProxy({ mode: 'direct' }); return s })()
    return directReady
  }
  const ses = session.fromPartition(`persist:profile-${profileNumber}`)
  try { if (!isProxyRoute(await ses.resolveProxy(sample))) return null } catch { return null }
  return ses
}

export async function ask<T>(pathName: string, bodyData: unknown, profileNumber: number, parse: (j: unknown) => T | null,
  allowed: () => boolean = () => true): Promise<Reply<T>> {
  const addresses = workerAddresses()
  if (!addresses.length) return { error: 'unconfigured' }
  let bypassProxy = 0
  for (const address of addresses) {
    if (!allowed()) return { error: 'profil' }
    // The check is for EACH address separately: the profile session may lead one address through the proxy and another (loopback, an exception
    // from the rules) directly. Such an address is skipped, not "tried as it goes".
    const ses = await purchaseSession(profileNumber, address)
    if (!allowed()) return { error: 'profil' }
    if (!ses) { bypassProxy++; continue }
    let r: Response
    try {
      r = await ses.fetch(address + pathName, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bodyData ?? {}),
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT),
      })
    } catch { continue } // could not reach it: try the fallback address
    // Reached it: from here the answer of THIS address is final. Going to the fallback with the same request after a clear refusal is not allowed:
    // that way "too often" would turn into "let's try again from another entrance".
    if (r.status === 429) { await r.body?.cancel().catch(() => {}); return { error: 'tooOften' } }
    if (r.status >= 500) { await r.body?.cancel().catch(() => {}); continue } // The Worker fell at this entrance: the fallback may be alive
    try {
      const text = await readBoundedText(r, REPLY_LIMIT)
      if (text === null) return { error: 'refusal' }
      const j = JSON.parse(text) as { error?: unknown }
      if (j && typeof j === 'object' && typeof j.error === 'string') return { error: j.error === 'tooOften' ? 'tooOften' : j.error === 'taken' ? 'taken' : 'refusal' }
      if (!r.ok) return { error: 'refusal' }
      const rr = parse(j)
      return rr === null ? { error: 'refusal' } : { ok: rr }
    } catch { return { error: 'refusal' } }
  }
  return { error: bypassProxy === addresses.length ? 'profil' : 'connection' }
}

// ---- parsing replies. Everything that came from the network lands on the user's screen and clipboard, and they will send money by the address and amount.
// So fields are checked by shape, not "any string will do": the address and amount only from the characters they consist of.
const line = (vv: unknown, re: RegExp): string | null => (typeof vv === 'string' && re.test(vv) ? vv : null)
const TICKER = /^[A-Z0-9]{2,10}$/, SIGNATURE = /^[\p{L}\p{N} ()._-]{1,40}$/u
const STATUSES: OrderStatus[] = ['zhdet', 'oplachena', 'vydana', 'prosrochena', 'cancelled']

export function parseOrder(j: unknown): OrderReply | null {
  if (!j || typeof j !== 'object') return null
  const oo = j as Record<string, unknown>
  const id = line(oo.id, /^[A-Za-z0-9_-]{22,64}$/), asset = line(oo.asset, TICKER), network = line(oo.network, TICKER)
  const signature = line(oo.signature, SIGNATURE), networkId = line(oo.networkId, SIGNATURE)
  const address = line(oo.address, /^[A-Za-z0-9]{24,100}$/), sum = line(oo.sum, /^\d{1,12}(\.\d{1,18})?$/)
  const status = STATUSES.find((ss) => ss === oo.status)
  if (!id || !asset || !network || !signature || !networkId || !address || !sum || !status) return null
  if (!Number.isInteger(oo.days) || (oo.days as number) < 1 || (oo.days as number) > 3660 || typeof oo.until !== 'number' || !Number.isFinite(oo.until)) return null
  const key = oo.key === undefined ? undefined : line(oo.key, /^[A-Za-z0-9_-]{20,300}$/)
  if (key === null) return null
  return { id, asset, network, signature, networkId, address, sum, days: oo.days as number, until: oo.until, status, ...(key ? { key } : {}) }
}

export function parseMenu(j: unknown): PurchaseMenu | null {
  if (!j || typeof j !== 'object') return null
  const oo = j as { plans?: unknown; methods?: unknown }
  if (!Array.isArray(oo.plans) || !Array.isArray(oo.methods)) return null
  const plans = oo.plans.slice(0, 8).flatMap((tt: Record<string, unknown>) => {
    const id = line(tt?.id, /^[a-z0-9_-]{1,16}$/)
    return id && Number.isInteger(tt.days) && (tt.days as number) > 0 && Number.isInteger(tt.cents) && (tt.cents as number) > 0 ? [{ id, days: tt.days as number, cents: tt.cents as number }] : []
  })
  const methods = oo.methods.slice(0, 24).flatMap((ss: Record<string, unknown>) => {
    const asset = line(ss?.asset, TICKER), network = line(ss?.network, TICKER), signature = line(ss?.signature, SIGNATURE), networkId = line(ss?.networkId, SIGNATURE)
    return asset && network && signature && networkId ? [{ asset, network, signature, networkId }] : []
  })
  return plans.length && methods.length ? { plans, methods } : null
}

export const requestMenu = (profileNumber: number, allowed?: () => boolean) => ask(ROUTE.menu, {}, profileNumber, parseMenu, allowed)
