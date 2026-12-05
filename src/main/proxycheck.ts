// Proxy check: external IP, country, city, latency and that country's time zone in one request to ip-api.com THROUGH the proxy itself.
// The request goes only on an explicit "Check"; the password is taken from storage at check time and is not written to logs.
// Chromium cannot do SOCKS5 with a login, so for the check a temporary relay (socks-relay.ts) is brought up and closed afterwards.
import { net, session } from 'electron'
import { randomInt } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import type { Proxy, CheckResult } from '../shared/ipc'
import { Relay, ProxyError, TEXT } from './socks-relay'
import { tr } from '../shared/i18n'

const CHECK_URL = 'http://ip-api.com/json/?fields=status,message,country,countryCode,city,query,timezone,lat,lon,isp,proxy,hosting,mobile'

// BLACKLISTS (DNSBL). We ask plain DNS: "address d.c.b.a.zone": an answer 127.0.0.x means the address is listed. We have no server, no keys needed.
// WHAT GOES OUT: a name like "4.3.2.1.zone" goes from THIS machine to its DNS. It is the address of the PROXY the user checks themselves, not profile traffic and not their
// own IP, so this is no profile leak. An answer 127.255.255.x from Spamhaus means "you were blocked for frequent requests", it is not a listing.
const DNSBL_ZONES = ['zen.spamhaus.org', 'bl.spamcop.net', 'dnsbl.dronebl.org', 'psbl.surriel.com', 'all.s5h.net']
async function inBlacklists(ip: string): Promise<string[]> {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return [] // we do not check IPv6 against the lists
  const nameText = ip.split('.').reverse().join('.')
  const rr = new Resolver({ timeout: 2500, tries: 1 })
  const answers = await Promise.all(DNSBL_ZONES.map(async (zz) => { try { const aa = await rr.resolve4(nameText + '.' + zz); return aa.length && !aa.some((x) => x.startsWith('127.255.255.')) ? zz : null } catch { return null } }))
  return answers.filter((hh): hh is string => !!hh)
}

/**
 * @param ready is an already built proxy rule. Needed for VPN: its tunnel is brought up by main (vpn.ts) and given out as its
 * own loopback port, such a rule cannot be built from the profile's host/port: a VPN simply has none.
 */
export async function checkProxy(pp: Proxy | undefined, password: string | null, ready3?: string): Promise<CheckResult> {
  // A temporary in-memory session: cookies and cache of the check do not mix with profiles
  // Protection from a silent exit DIRECTLY: there is a proxy but a rule cannot be built from it (VPN without a ready port, empty host or port): this is an error,
  // not "we will check without the proxy". Chromium silently bypassed a garbage rule, and the user saw the home address instead of the proxy.
  if (!ready3 && pp && pp.type !== 'net' && (pp.type === 'vpn' || !pp.host || !Number.isInteger(pp.port))) return { ok: false, error: tr('m.proxycheck.couldNotCheck') }
  const ses = session.fromPartition('proxycheck-' + randomInt(1, 2 ** 31))
  let retr: Relay | null = null
  try {
    let rule = ready3 ?? (pp && pp.type !== 'net' ? `${pp.type === 'socks5' ? 'socks5' : 'http'}://${pp.host}:${pp.port}` : null)
    if (!ready3 && pp && pp.type === 'socks5' && pp.login) {
      // A trial authorization inside the run gives a clear reason: password not accepted / not responding / not SOCKS5
      retr = await Relay.launch({ host: pp.host, port: pp.port, login: pp.login, password: password ?? '' })
      rule = `socks5://127.0.0.1:${retr.port}`
    }
    await ses.setProxy(rule ? { proxyRules: rule } : { mode: 'direct' })
    const t0 = Date.now()
    const bodyData = await new Promise<string>((resolve, reject) => {
      const req = net.request({ url: CHECK_URL, session: ses, useSessionCookies: false })
      req.on('login', (_i, cb) => (pp?.login ? cb(pp.login, password ?? '') : cb()))
      const timer = setTimeout(() => { req.abort(); reject(new Error(tr('m.proxycheck.proxyDidNotRespondWithin'))) }, 12000)
      req.on('response', (r) => {
        if (r.statusCode === 407) { clearTimeout(timer); reject(new Error(TEXT.authorization)); return }
        let buffer = ''
        r.on('data', (ch) => (buffer += ch.toString()))
        r.on('end', () => { clearTimeout(timer); resolve(buffer) })
      })
      req.on('error', (e) => {
        clearTimeout(timer)
        // Chromium codes are of no use to the user: we translate them to plain text (the password does not appear in messages: it is not there)
        const mm = e.message
        reject(new Error(/PROXY_CONNECTION_FAILED|CONNECTION_REFUSED|CONNECTION_TIMED_OUT|NAME_NOT_RESOLVED/.test(mm) ? TEXT['net-reply'] : /TUNNEL_CONNECTION_FAILED|PROXY_AUTH/.test(mm) ? TEXT.authorization : mm.replace(/net::/, '')))
      })
      req.end()
    })
    const j = JSON.parse(bodyData)
    // The time is taken HERE, right after the answer: the blacklist lookups below (five DNS queries, seconds on a slow resolver) used to be counted into it, so every proxy looked like 3-4 seconds.
    const answerMs = Date.now() - t0
    if (j.status !== 'success') return { ok: false, error: String(j.message ?? tr('m.proxycheck.geolocationServiceRefused')) }
    const lists = await inBlacklists(String(j.query)).catch(() => [] as string[])
    const hosting = j.hosting === true, proxy = j.proxy === true, mobile = j.mobile === true
    const reasons: string[] = []
    if (lists.length) reasons.push(tr('rep.listed', { lists: lists.join(', ') }))
    if (hosting) reasons.push(tr('rep.hosting'))
    if (proxy) reasons.push(tr('rep.proxy'))
    const reputation = { verdict: lists.length ? 'bad' as const : hosting || proxy ? 'warn' as const : 'clean' as const, reasons, lists, hosting, proxy, mobile, isp: String(j.isp ?? '') }
    return { ok: true, reputation, geo: { ip: String(j.query), country: String(j.country), countryCode: String(j.countryCode), city: String(j.city ?? ''), tz: String(j.timezone), ...(Number.isFinite(j.lat) && Number.isFinite(j.lon) ? { lat: j.lat, lon: j.lon } : {}), ms: answerMs, at: Date.now() } }
  } catch (e) {
    return { ok: false, error: e instanceof ProxyError || e instanceof Error ? e.message : tr('m.proxycheck.couldNotCheck') }
  } finally {
    retr?.close()
    // Every check creates its own partition, and without explicit cleanup they would pile up until the app ends:
    // they hold connections and cache. Cleanup must not drop the check result, so we swallow its errors.
    try { await ses.clearStorageData() } catch { /* the session is already dead: nothing to remove */ }
    try { ses.closeAllConnections() } catch { /* the same */ }
  }
}