// Reported public IP and latency through the selected route, over HTTPS. Geography is optional and local.
// The request goes only on an explicit "Check"; the password is taken from storage at check time and is not written to logs.
// Chromium cannot do SOCKS5 with a login, so for the check a temporary relay (socks-relay.ts) is brought up and closed afterwards.
import { net, session } from 'electron'
import { randomInt } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { Proxy, CheckResult, DirectDiagnostic, ExitDiagnostic } from '../shared/ipc'
import { Relay, ProxyError, TEXT } from './socks-relay'
import { tr } from '../shared/i18n'
import { endpointRule, profileProxy, awaitProxyRoute, matchingProxyAuth } from './proxy-routing'
import { IP_REFLECTION_URL, parseReflectedIp, lookupLocalCountry } from './ip-diagnostic'

const MAX_IP_REPLY = 1024

// DNSBL is explicit, direct-only and IPv4-only. Returned positive A records are
// observations, not proof of reputation. Failure or no listing never means clean.
const DNSBL_ZONES = ['zen.spamhaus.org', 'bl.spamcop.net', 'dnsbl.dronebl.org', 'psbl.surriel.com', 'all.s5h.net']
async function inBlacklists(ip: string): Promise<ExitDiagnostic['dnsbl']> {
  if (isIP(ip) !== 4) return {lists:[],queried:0,answered:0}
  const nameText = ip.split('.').reverse().join('.')
  const rr = new Resolver({ timeout: 2500, tries: 1 })
  const answers = await Promise.all(DNSBL_ZONES.map(async (zone) => {
    try {
      const addresses = await rr.resolve4(nameText + '.' + zone)
      return {answered:true, listed: addresses.length > 0 && addresses.every(x => /^127\.0\.0\.(?:[2-9]|[1-9]\d|1\d\d|2[0-4]\d|25[0-4])$/.test(x)) ? zone : null}
    } catch { return {answered:false,listed:null} }
  }))
  return {lists:answers.flatMap(a=>a.listed?[a.listed]:[]),queried:DNSBL_ZONES.length,answered:answers.filter(a=>a.answered).length}
}

/**
 * @param ready is an already built proxy rule. Needed for VPN: its tunnel is brought up by main (vpn.ts) and given out as its
 * own loopback port, such a rule cannot be built from the profile's host/port: a VPN simply has none.
 */
export interface ProxyDiagnosticOptions { direct?: DirectDiagnostic; current?: () => boolean }
export async function checkProxy(pp: Proxy | undefined, password: string | null, ready3?: string, options: ProxyDiagnosticOptions = {}): Promise<CheckResult> {
  const current = options.current ?? (() => true)
  const direct = !ready3 && (!pp || pp.type === 'net')
  if (!current() || (direct && options.direct !== 'ip-only' && options.direct !== 'with-dnsbl')) return { ok:false, error: tr('m.proxycheck.couldNotCheck') }
  // A temporary in-memory session: cookies and cache of the check do not mix with profiles
  // Protection from a silent exit DIRECTLY: there is a proxy but a rule cannot be built from it (VPN without a ready port, empty host or port): this is an error,
  // not "we will check without the proxy". Chromium silently bypassed a garbage rule, and the user saw the home address instead of the proxy.
  if (!ready3 && pp?.type === 'vpn') return { ok: false, error: tr('m.proxycheck.couldNotCheck') }
  const ses = session.fromPartition('proxycheck-' + randomInt(1, 2 ** 31))
  let retr: Relay | null = null
  try {
    if (ready3 && (!/^socks5:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(ready3) || Number(ready3.split(':').at(-1)) > 65535)) throw new Error('Invalid VPN proxy endpoint')
    let rule = ready3 ?? (pp && pp.type !== 'net' ? endpointRule(pp.type, pp.host, pp.port) : null)
    if (!ready3 && pp && pp.type === 'socks5' && pp.login) {
      // A trial authorization inside the run gives a clear reason: password not accepted / not responding / not SOCKS5
      retr = await Relay.launch({ host: pp.host, port: pp.port, login: pp.login, password: password ?? '' })
      rule = `socks5://127.0.0.1:${retr.port}`
    }
    await ses.setProxy(rule ? profileProxy(rule) : { mode: 'direct' })
    await awaitProxyRoute(ses, rule)
    if (!current()) return { ok:false, error: tr('m.proxycheck.couldNotCheck') }
    const t0 = Date.now()
    const bodyData = await new Promise<string>((resolve, reject) => {
      const req = net.request({ url: IP_REFLECTION_URL, session: ses, useSessionCookies: false, redirect: 'error' })
      req.on('login', (info, cb) => (pp?.login && matchingProxyAuth(pp, info) ? cb(pp.login, password ?? '') : cb()))
      let settled = false
      const fail = (error: Error) => {
        if (settled) return
        settled = true; clearTimeout(timer); reject(error); req.abort()
      }
      const timer = setTimeout(() => fail(new Error(tr('m.proxycheck.proxyDidNotRespondWithin'))), 12000)
      req.on('response', (r) => {
        if (r.statusCode === 407) { fail(new Error(TEXT.authorization)); return }
        if (r.statusCode !== 200) { fail(new Error(tr('m.proxycheck.couldNotCheck'))); return }
        // The IP reflection service supplies a tiny JSON object. Bound actual received
        // bytes before decoding; an untrusted proxy or endpoint can lie about
        // Content-Length and split UTF-8 characters across data chunks.
        let bytes = 0
        const chunks: Buffer[] = []
        r.on('data', (ch: Buffer) => {
          if (settled) return
          if (ch.length > MAX_IP_REPLY - bytes) { fail(new Error(tr('m.proxycheck.couldNotCheck'))); return }
          chunks.push(ch); bytes += ch.length
        })
        r.on('end', () => {
          if (settled) return
          settled = true; clearTimeout(timer); resolve(Buffer.concat(chunks, bytes).toString('utf8'))
        })
        r.on('error', () => fail(new Error(tr('m.proxycheck.couldNotCheck'))))
      })
      req.on('error', (e) => {
        // Chromium codes are of no use to the user: we translate them to plain text (the password does not appear in messages: it is not there)
        const mm = e.message
        fail(new Error(/PROXY_CONNECTION_FAILED|CONNECTION_REFUSED|CONNECTION_TIMED_OUT|NAME_NOT_RESOLVED/.test(mm) ? TEXT['net-reply'] : /TUNNEL_CONNECTION_FAILED|PROXY_AUTH/.test(mm) ? TEXT.authorization : mm.replace(/net::/, '')))
      })
      req.end()
    })
    if (!current()) return { ok:false, error: tr('m.proxycheck.couldNotCheck') }
    const ms = Date.now() - t0, at = Date.now()
    const ip = parseReflectedIp(bodyData)
    if (!ip) return {ok:false,error:tr('m.proxycheck.geolocationServiceRefused')}
    const location = await lookupLocalCountry(ip)
    if (!current()) return {ok:false,error:tr('m.proxycheck.couldNotCheck')}
    const dnsbl = !rule && options.direct === 'with-dnsbl' ? await inBlacklists(ip).catch(()=>({lists:[],queried:0,answered:0})) : undefined
    if (!current()) return {ok:false,error:tr('m.proxycheck.couldNotCheck')}
    return {ok:true,verified:false,diagnostic:{ip,ms,at,...(location?{location}:{}),...(dnsbl?{dnsbl}:{})}}

  } catch (e) {
    return { ok: false, error: e instanceof ProxyError || e instanceof Error ? e.message : tr('m.proxycheck.couldNotCheck') }
  } finally {
    retr?.close()
    // Every check creates its own partition, and without explicit cleanup they would pile up until the app ends:
    // they hold connections and cache. Cleanup must not drop the check result, so we swallow its errors.
    try { await ses.clearStorageData() } catch { /* the session is already dead: nothing to remove */ }
    try { await ses.closeAllConnections() } catch { /* the same */ }
  }
}
