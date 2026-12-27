import { isIP } from 'node:net'
import type { Proxy, CheckResult, DirectDiagnostic } from '../shared/ipc'
import { allowStrictRequest, allowStrictSubframe, topOrigin } from './strict-isolation'

/** A missing/stale library selection is not an explicit direct diagnostic. */
export async function checkStoredProxy(id: unknown, lookup: (id: number) => Proxy | undefined,
  password: (id: number) => string | null, check: (proxy: Proxy, password: string | null) => Promise<CheckResult>): Promise<CheckResult | null> {
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return null
  const proxy = lookup(id)
  if (!proxy || (proxy.type !== 'http' && proxy.type !== 'socks5')) return null
  return check(proxy, password(id))
}

// Accept exactly one endpoint. A malformed persisted/imported setting must never
// enter Chromium's permissive proxy-rule parser or fall back to direct routing.
export function endpointRule(type: unknown, host: unknown, port: unknown): string {
  if ((type !== 'http' && type !== 'socks5') || typeof host !== 'string' ||
      typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid proxy endpoint')
  let address = host
  if (host.startsWith('[') && host.endsWith(']')) address = host.slice(1, -1)
  if (isIP(address) === 6) address = '[' + address + ']'
  else if (!/^[A-Za-z0-9.-]{1,253}$/.test(address) || address !== host) throw new Error('Invalid proxy endpoint')
  return `${type}://${address}:${port}`
}

/** A diagnostic must be tied to the selected saved route, or to an explicit
 * draft. Missing or malformed input is never an instruction to connect directly. */
export function diagnosticRouteIdentity(value: unknown): string | null {
  if (value === undefined || value === null) return 'direct'
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const p = value as Partial<Proxy>
  if (p.type === 'net') return 'direct'
  if (p.type === 'vpn') return typeof p.vpn === 'string' && p.vpn.length > 0 ? JSON.stringify(['vpn', p.vpn]) : null
  if (p.type !== 'http' && p.type !== 'socks5') return null
  if (p.login !== undefined && typeof p.login !== 'string') return null
  if (p.libraryId !== undefined && (!Number.isSafeInteger(p.libraryId) || p.libraryId <= 0)) return null
  try { return JSON.stringify([endpointRule(p.type,p.host,p.port).toLowerCase(), p.login ?? '', p.libraryId ?? null]) }
  catch { return null }
}
export function batchDirectDiagnostic(id: number, explicitlyDirectIds: unknown): 'ip-only' | undefined {
  return Array.isArray(explicitlyDirectIds) && explicitlyDirectIds.includes(id) ? 'ip-only' : undefined
}

type DiagnosticProfile = { id: number; proxy?: Proxy }
export interface ResolvedProfileDiagnostic {
  profileId: number
  proxy?: Proxy
  direct?: DirectDiagnostic
  pass?: string
  savedIdentity: string
  routeIdentity: string
}
export function resolveProfileDiagnostic(input: unknown, find: (id: number) => DiagnosticProfile | undefined): ResolvedProfileDiagnostic | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const r = input as Record<string,unknown>
  if (r.intent !== 'saved-profile' && r.intent !== 'draft') return null
  if (typeof r.profileId !== 'number' || !Number.isSafeInteger(r.profileId) || r.profileId <= 0) return null
  const profile = find(r.profileId)
  if (!profile || profile.id !== r.profileId || !Object.hasOwn(r, 'expectedProxy') || r.expectedProxy === undefined) return null
  const savedIdentity = diagnosticRouteIdentity(profile.proxy)
  if (savedIdentity === null || diagnosticRouteIdentity(r.expectedProxy) !== savedIdentity) return null
  const saved = r.intent === 'saved-profile'
  if (!saved && (!Object.hasOwn(r, 'proxy') || r.proxy === undefined)) return null
  const value = saved ? profile.proxy : r.proxy
  const routeIdentity = diagnosticRouteIdentity(value)
  if (routeIdentity === null) return null
  let direct: DirectDiagnostic | undefined
  if (routeIdentity === 'direct') {
    if (r.direct !== 'ip-only' && (saved || r.direct !== 'with-dnsbl')) return null
    direct = r.direct as DirectDiagnostic
  } else if (r.direct !== undefined) return null
  // Capture a copy before any await. The saved-profile request never supplies
  // either the proxy or its password from the renderer.
  const proxy = routeIdentity === 'direct' ? undefined : { ...(value as Proxy) }
  // An explicitly empty draft password means the user chose no password;
  // it must not silently reuse the stored credential.
  const pass = !saved && proxy && typeof r.pass === 'string' ? r.pass : undefined
  return { profileId:r.profileId, proxy, direct, pass, savedIdentity, routeIdentity }
}

/** Capture the actual saved object/route before any await. The identity
 * catches in-place changes; the reference also catches replacement/ABA edits. */
export function captureDiagnosticCurrent(id: number, find: (id: number) => DiagnosticProfile | undefined): () => boolean {
  const profile = find(id), proxy = profile?.proxy
  const identity = profile && diagnosticRouteIdentity(proxy)
  return () => {
    const current = find(id)
    return !!profile && !!current && current === profile && current.proxy === proxy &&
      identity !== null && diagnosticRouteIdentity(current.proxy) === identity
  }
}

export function profileProxy(rule: string): Electron.ProxyConfig {
  return { mode: 'fixed_servers', proxyRules: rule, proxyBypassRules: '<-loopback>' }
}

export function isProxyRoute(route: string): boolean {
  // resolveProxy reports a semicolon-separated fallback list.
  return !!route.trim() && route.split(';').every((part) => /^(?:PROXY|HTTPS|SOCKS|SOCKS5)\s+\S+$/i.test(part.trim()))
}

type RequestFilter = (details: Electron.OnBeforeRequestListenerDetails, callback: (response: Electron.CallbackResponse) => void) => void
interface RoutingState {
  blocked: boolean
  strict: boolean
  filter?: RequestFilter
  tail: Promise<void>
  pending?: { owner: object; rule: string | null; allowTraffic: boolean; ready: Promise<void> }
  applied?: { owner: object; rule: string | null; allowTraffic: boolean }
}
const routing = new WeakMap<Electron.Session, RoutingState>()
/** Optional app services must not create or use a direct/unprepared partition. */
export function profileTrafficReady(ses: Electron.Session, owner: object): boolean {
  const state=routing.get(ses)
  return !!state && !state.blocked && !state.pending && state.applied?.owner===owner && state.applied.allowTraffic
}
function stateFor(ses: Electron.Session): RoutingState {
  let state = routing.get(ses)
  if (!state) {
    state = { blocked: false, strict: false, tail: Promise.resolve() }
    routing.set(ses, state)
    installGuard(ses, state)
  }
  return state
}
function installGuard(ses: Electron.Session, state: RoutingState): void {
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    if (state.blocked && /^(https?|wss?|ftp):/i.test(details.url)) { callback({ cancel: true }); return }
    if (state.strict && !allowStrictRequest(details)) { callback({ cancel: true }); return }
    if (state.filter) state.filter(details, callback)
    else callback({})
  })
}
export function setStrictProfileGuard(ses:Electron.Session, enabled:boolean):void {
  const state=stateFor(ses)
  state.strict=enabled
  installGuard(ses,state)
}
export const strictProfileEnabled=(ses:Electron.Session):boolean=>routing.get(ses)?.strict===true
/** Guard subframe navigations even when a cached or offline response has no
 * network headers. All profile renderers share the same session policy. */
export function applyStrictNavigationGuard(wc:Electron.WebContents):void {
  const guard=(e:{isMainFrame:boolean;url:string;frame:Electron.WebFrameMain|null;preventDefault():void})=>{
    if(!e.isMainFrame&&strictProfileEnabled(wc.session)&&!allowStrictSubframe(e.url,topOrigin(e.frame,wc)))e.preventDefault()
  }
  wc.on('will-frame-navigate',guard)
  wc.on('will-redirect',guard)
}


// Electron has just one onBeforeRequest slot. Preserve the blocker in that slot,
// instead of allowing an asynchronous proxy change to replace its filters.
export function attachGuardedFilter(ses: Electron.Session, filter: RequestFilter): void {
  const state = stateFor(ses)
  state.filter = filter
  installGuard(ses, state)
}

function routeMatches(route: string, rule: string | null): boolean {
  if (!rule) return route.trim().toUpperCase() === 'DIRECT'
  if (!isProxyRoute(route)) return false
  const [scheme, address] = rule.split('://')
  const prefix = scheme === 'socks5' ? 'SOCKS5' : 'PROXY'
  // A fixed single route has no fallback. Compare host/port as well as type so
  // a response from the previous network configuration cannot satisfy this check.
  return route.trim().toLowerCase() === (prefix + ' ' + address).toLowerCase()
}

const routeSamples = ['http://127.0.0.1/', 'http://[::1]/', 'https://proxy-check.invalid/']
export async function awaitProxyRoute(ses: Electron.Session, rule: string | null): Promise<void> {
  // setProxy resolves before Chromium's network service always sees the update.
  // These are resolution-only probes, never HTTP or DNS requests in fixed mode.
  for (let attempt = 0; attempt < 20; attempt++) {
    const resolved = await Promise.all(routeSamples.map((sample) => ses.resolveProxy(sample)))
    if (resolved.every((route) => routeMatches(route, rule))) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('Proxy routing did not apply')
}

export function configureProfileRoute(ses: Electron.Session, rule: string | null, allowTraffic: boolean, owner: object,
  current: () => boolean = () => true): Promise<void> {
  const state = stateFor(ses)
  const existing = state.pending
  if (existing?.owner === owner && existing.rule === rule && existing.allowTraffic === allowTraffic) return existing.ready
  const applied = state.applied
  if (!existing && applied?.owner === owner && applied.rule === rule && applied.allowTraffic === allowTraffic && current() && state.blocked === !allowTraffic) return Promise.resolve()
  state.blocked = true
  let job: NonNullable<RoutingState['pending']>
  const ready = state.tail.catch(() => {}).then(async () => {
    if (!current()) throw new Error('Proxy configuration changed')
    await ses.closeAllConnections()
    await ses.setProxy(rule ? profileProxy(rule) : { mode: 'direct' })
    await awaitProxyRoute(ses, rule)
    await ses.closeAllConnections()
    if (!current()) throw new Error('Proxy configuration changed')
    if (state.pending === job) { state.blocked = !allowTraffic; state.applied = { owner, rule, allowTraffic } }
  })
  job = { owner, rule, allowTraffic, ready }
  state.pending = job
  state.tail = ready
  void ready.finally(() => { if (state.pending === job) state.pending = undefined }).catch(() => {})
  return ready
}

export function matchingProxyAuth(proxy: Proxy | undefined, info: {isProxy: boolean; host: string; port: number}): boolean {
  if (!info.isProxy || proxy?.type !== 'http' || typeof proxy.host !== 'string') return false
  return proxy.host.toLowerCase().replace(/^\[|\]$/g, '') === info.host.toLowerCase().replace(/^\[|\]$/g, '') && proxy.port === info.port
}

const rtcPolicies = new WeakMap<Electron.Session, boolean>()
export function rememberProfileRtc(ses: Electron.Session, hide: boolean, proxy: Proxy | undefined): void {
  rtcPolicies.set(ses, hide || !!(proxy && proxy.type !== 'net'))
}
export function applyKnownProfileRtc(wc: Electron.WebContents): void {
  const strict = rtcPolicies.get(wc.session)
  if (strict !== undefined) wc.setWebRTCIPHandlingPolicy(strict ? 'disable_non_proxied_udp' : 'default')
}
