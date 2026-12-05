// Importing profiles from other anti-detect browsers (Dolphin Anty, GoLogin, AdsPower, Incogniton).
//
// WHY. A user will not move from a paid service if they have to create forty profiles by hand. That is the main reason
// to stay where they already paid, and our only job here: read someone else's export and make our own profiles.
//
// THE HONEST LIMIT, written right in the interface. These services have no official format descriptions: parsing
// is done BY FIELD NAMES that appear in their exports. So:
//   - we do NOT guess: a field we did not understand goes to the "not understood" list and is shown to the user before creating
//     profiles, so they see what moves over and what has to be filled in by hand;
//   - nothing is created before confirmation: first parse and show, then the button;
//   - cookies in these services' exports are more often separate files or not exported at all. If cookies turn out
//     to be inside, we take them; if not, the profile has its own cookie import, and the screen says so.
//
// PROXY PASSWORDS. A password from a foreign file is a secret, and it does not go into profiles.json: it goes to secrets.bin (DPAPI),
// like all other proxy passwords. It is never given to the log or to page replies.
import type { Proxy, ProxyType } from '../shared/ipc'
import { tr } from '../shared/i18n'

export interface ParsedProfile {
  name: string
  proxy?: Proxy
  proxyPassword?: string // does NOT go in the reply to the page: main takes it and puts it into secrets
  userAgent?: string
  timezone?: string
  languages?: string[]
  screen?: { width: number; height: number }
  webglVendor?: string
  webglRenderer?: string
  cores?: number
  memory?: number
  notes?: string
  group?: string
  cookies?: unknown[] // if the export brought cookies right inside the profile
  understood: string[] // which fields were parsed (shown to the user)
  notUnderstood: string[] // what we found but did not understand: honestly into the list
  // What we FOUND but deliberately do NOT carry over, and why. It is not a gap but a decision: a foreign userAgent put in
  // as is would diverge from our Client Hints and engine version, i.e. give away the spoof instead of hiding it.
  notPortable: string[]
}

export interface ImportParse {
  source: string // what the export looks like (by the set of fields), or "unknown format"
  profiles: ParsedProfile[]
  errors: string[]
}

const MAX_PROFILES = 500
const line = (vv: unknown, limit = 200): string => (typeof vv === 'string' ? vv.trim().slice(0, limit) : '')
const num = (vv: unknown): number => { const n = Number(vv); return Number.isFinite(n) ? n : 0 }

/** Names under which different services keep the same thing. Order matters: we take the first found. */
const ALIASES = {
  name: ['name', 'title', 'profileName', 'profile_name', 'profilename'],
  notes: ['notes', 'note', 'comment', 'description', 'remark'],
  group: ['group', 'groupName', 'group_name', 'folder', 'tags', 'category'],
  userAgent: ['useragent', 'userAgent', 'user_agent', 'ua'],
  timezone: ['timezone', 'timeZone', 'time_zone', 'tz'],
  languages: ['languages', 'language', 'locale', 'lang', 'accept_language', 'acceptLanguage'],
} as const

// The proxy is stored differently in all four: as a separate object, as flat fields or as a "host:port:login:pass" string
const PROXY_OBJECTS = ['proxy', 'proxyConfig', 'proxy_config', 'user_proxy_config', 'proxySettings', 'proxyString', 'proxy_url', 'proxyUrl', 'network']
const TYPES: Record<string, ProxyType> = { http: 'http', https: 'http', socks5: 'socks5', socks: 'socks5', socks4: 'socks5' }

function parseProxyList(oo: Record<string, unknown>): { proxy?: Proxy; password?: string; understood: string[]; notUnderstood: string[] } {
  const understood: string[] = [], notUnderstood: string[] = []
  // 1) a nested object
  let pp: Record<string, unknown> | null = null
  for (const nameText of PROXY_OBJECTS) {
    const vv = oo[nameText]
    if (vv && typeof vv === 'object' && !Array.isArray(vv)) { pp = vv as Record<string, unknown>; break }
    // 2) the whole string: "socks5://login:pass@host:port" or "host:port:login:pass"
    if (typeof vv === 'string' && vv.trim()) {
      const rr = fromLine(vv)
      if (rr) { understood.push(tr('m.import-profiles.proxyString')); return { proxy: rr.proxy, password: rr.password, understood, notUnderstood } }
      notUnderstood.push(tr('m.import-profiles.proxyCouldNotParseString', { p1: String(vv.slice(0, 40)) }))
      return { understood, notUnderstood }
    }
  }
  // 3) flat fields in the profile itself
  const ii = pp ?? oo
  const host = line(ii.host ?? ii.proxyHost ?? ii.proxy_host ?? ii.ip ?? ii.server, 253)
  const port = num(ii.port ?? ii.proxyPort ?? ii.proxy_port)
  if (!host || !port) {
    if (pp) notUnderstood.push(tr('m.import-profiles.proxyNoHostPort'))
    return { understood, notUnderstood }
  }
  const rawType = line(ii.type ?? ii.type ?? ii.proxyType ?? ii.proxy_type ?? i_mode(ii) ?? 'http', 20).toLowerCase()
  const type = TYPES[rawType]
  if (!type) notUnderstood.push(tr('m.import-profiles.proxyTypeSetHttp', { rawType: String(rawType) }))
  const login = line(ii.login ?? ii.username ?? i_user(ii) ?? i_proxyLogin(ii), 200)
  const password = line(ii.password ?? ii.pass ?? ii.password ?? i_proxyPass(ii), 400)
  understood.push('proxy' + (login ? tr('m.import-profiles.login') : ''))
  return { proxy: { type: type ?? 'http', host, port, ...(login ? { login } : {}) }, password: password || undefined, understood, notUnderstood }
}
const i_mode = (ii: Record<string, unknown>) => ii.mode ?? ii.scheme ?? ii.protocol
const i_user = (ii: Record<string, unknown>) => ii.user ?? ii.proxy_user ?? ii.proxyUsername
const i_proxyLogin = (ii: Record<string, unknown>) => ii.proxyLogin ?? ii.proxy_login
const i_proxyPass = (ii: Record<string, unknown>) => ii.proxyPassword ?? ii.proxy_password ?? ii.proxyPass

/** "socks5://login:pass@host:port", "host:port", "host:port:login:pass": the three forms that really occur. */
function fromLine(ss: string): { proxy: Proxy; password?: string } | null {
  const tt = ss.trim()
  const withScheme = /^([a-z0-9]+):\/\/(?:([^:@/]+):([^@/]*)@)?([^:/@]+):(\d{1,5})/i.exec(tt)
  if (withScheme) {
    const type = TYPES[withScheme[1].toLowerCase()] ?? 'http'
    return { proxy: { type, host: withScheme[4], port: Number(withScheme[5]), ...(withScheme[2] ? { login: withScheme[2] } : {}) }, password: withScheme[3] || undefined }
  }
  const parts = tt.split(':')
  if (parts.length >= 2 && /^\d{1,5}$/.test(parts[1])) {
    return { proxy: { type: 'http', host: parts[0], port: Number(parts[1]), ...(parts[2] ? { login: parts[2] } : {}) }, password: parts[3] || undefined }
  }
  return null
}

const first = (oo: Record<string, unknown>, names: readonly string[]): unknown => {
  for (const ii of names) if (oo[ii] !== undefined && oo[ii] !== null && oo[ii] !== '') return expand(oo[ii])
  return undefined
}

/**
 * Unwrap the "{ mode, value }" wrapper. In Dolphin nearly every fingerprint field looks like this: next to the value lies
 * a "manual or automatic" flag. We need only the value; without this unwrapping all such fields were read as
 * objects and silently lost (found by the test bench on a synthetic export).
 */
function expand(vv: unknown): unknown {
  if (!vv || typeof vv !== 'object' || Array.isArray(vv)) return vv
  const oo = vv as Record<string, unknown>
  for (const kk of ['value', 'values', 'val', 'current']) if (oo[kk] !== undefined && oo[kk] !== null && oo[kk] !== '') return oo[kk]
  return vv
}

// The fingerprint is in its own "pocket" in all of them: we take the first found, and look for the rest in the profile itself
// "Pockets" are nested objects in which different services keep the fingerprint. Dolphin's wrapper fields are here too
// (useragent, timezone, locale, cpu, memory): inside them lie both the value and the "manual/auto" flag.
const POCKETS = ['fingerprint', 'fingerprint_config', 'browser', 'navigator', 'fp', 'browserProfile', 'general', 'advanced',
  'webgl', 'screen', 'useragent', 'userAgent', 'timezone', 'locale', 'cpu', 'memory', 'webRTC', 'mediaDevices']

function parseProfile(raw: unknown, i: number): ParsedProfile | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return tr('m.import-profiles.entryNotProfileObject', { p1: String(i + 1) })
  const oo = raw as Record<string, unknown>
  const pockets: Record<string, unknown>[] = [oo]
  for (const kk of POCKETS) { const vv = oo[kk]; if (vv && typeof vv === 'object' && !Array.isArray(vv)) pockets.push(vv as Record<string, unknown>) }
  const fromAny = (names: readonly string[]): unknown => { for (const kk of pockets) { const vv = first(kk, names); if (vv !== undefined) return vv } return undefined }

  const understood: string[] = [], notUnderstood: string[] = [], notPortable: string[] = []
  const name = line(first(oo, ALIASES.name), 40) || tr('m.import-profiles.import', { p1: String(i + 1) })
  const pp: ParsedProfile = { name, understood, notUnderstood, notPortable }
  understood.push('name')

  // userAgent was FOUND but is not carried over: ours is built from the engine version and must match Client Hints and platform.
  // A foreign string would diverge from them and give away the spoof, exactly what we protect against.
  const ua = line(fromAny(ALIASES.userAgent), 400)
  if (ua) { pp.userAgent = ua; notPortable.push(tr('m.import-profiles.useragentOursBuiltFromEngine')) }

  const tz = line(fromAny(ALIASES.timezone), 60)
  // We accept the time zone only as "Europe/Berlin": an offset in minutes does not suit us (daylight saving breaks)
  if (tz) { if (/^[A-Za-z]+\/[A-Za-z_+-]+/.test(tz)) { pp.timezone = tz; understood.push(tr('m.import-profiles.timeZone')) } else notUnderstood.push(tr('m.import-profiles.timeZoneMustLookLike', { tz: String(tz) })) }

  const lang = fromAny(ALIASES.languages)
  const list = Array.isArray(lang) ? lang.map((x) => line(x, 20)).filter(Boolean) : line(lang, 200).split(/[,;]/).map((x) => x.trim().split(';')[0]).filter(Boolean)
  if (list.length) { pp.languages = list.slice(0, 10); understood.push('languages') }

  // Screen: either numbers or the string "1920x1080"
  const sh = num(fromAny(['width', 'screenWidth', 'screen_width', 'resolutionWidth']))
  const vv = num(fromAny(['height', 'screenHeight', 'screen_height', 'resolutionHeight']))
  const str = line(fromAny(['resolution', 'screenResolution', 'screen_resolution', 'screenSize']), 20)
  const mm = /^(\d{3,5})\s*[x×*]\s*(\d{3,5})$/.exec(str)
  if (sh >= 640 && vv >= 480) { pp.screen = { width: sh, height: vv }; understood.push('screen') }
  else if (mm) { pp.screen = { width: Number(mm[1]), height: Number(mm[2]) }; understood.push('screen') }
  else if (str) notUnderstood.push(tr('m.import-profiles.resolution', { str: String(str) }))

  // Cores and memory are carried over: they are ordinary numbers, and they are configurable with us
  const cores = num(fromAny(['cores', 'hardwareConcurrency', 'hardware_concurrency', 'cpu', 'cpuCores']))
  const mem = num(fromAny(['memory', 'deviceMemory', 'device_memory', 'ram']))
  if (cores >= 1 && cores <= 64) { pp.cores = Math.round(cores); understood.push('cores') }
  if (mem >= 1 && mem <= 64) { pp.memory = Math.round(mem); understood.push('memory') }

  // WebGL was also found and also not carried over: our GPU is taken from a pool of consistent "vendor + model" pairs.
  // A foreign model next to our set of extensions and limits is the same mismatch as a foreign userAgent.
  const ven = line(fromAny(['vendor', 'webglVendor', 'unmaskedVendor', 'webgl_vendor']), 120)
  const ren = line(fromAny(['renderer', 'webglRenderer', 'unmaskedRenderer', 'webgl_renderer']), 160)
  if (ven) pp.webglVendor = ven
  if (ren) pp.webglRenderer = ren
  if (ven || ren) notPortable.push(tr('m.import-profiles.webglGraphicsCardOursComes'))

  const rep = line(first(oo, ALIASES.notes), 500)
  if (rep) { pp.notes = rep; understood.push('notes') }
  const grp = first(oo, ALIASES.group)
  const group = Array.isArray(grp) ? line(grp[0], 40) : line(grp, 40)
  if (group) { pp.group = group; understood.push('group') }

  const pr = parseProxyList(oo)
  if (pr.proxy) { pp.proxy = pr.proxy; pp.proxyPassword = pr.password }
  understood.push(...pr.understood)
  notUnderstood.push(...pr.notUnderstood)

  // Cookies, if the export brought them inside the profile (in most services they lie separately, the screen says so)
  for (const nameText of ['cookies', 'cookie', 'cookiesData']) {
    const c = oo[nameText]
    if (Array.isArray(c) && c.length) { pp.cookies = c.slice(0, 5000); understood.push(tr('m.import-profiles.cookies', { p1: String(Math.min(c.length, 5000)) })); break }
  }

  return pp
}

/** What the export looks like. Needed only for the label "this seems to be GoLogin": it does not affect parsing. */
function identify(text: string): string {
  const tt = text.slice(0, 20000).toLowerCase()
  if (tt.includes('dolphin') || tt.includes('mainWebsite'.toLowerCase())) return 'Dolphin Anty'
  if (tt.includes('gologin') || tt.includes('"os":') && tt.includes('"navigator"')) return 'GoLogin'
  if (tt.includes('adspower') || tt.includes('user_proxy_config')) return 'AdsPower'
  if (tt.includes('incogniton')) return 'Incogniton'
  return tr('m.import-profiles.unknownFormat')
}

/**
 * Parse the export text. Creates nothing, only reads and shows. Accepts:
 *   - an array of profiles;
 *   - an object with an array inside (data / profiles / items / list / result);
 *   - a single profile as an object.
 */
export function parseImport(text: string): ImportParse {
  const errors: string[] = []
  let j: unknown
  try { j = JSON.parse(text) } catch { return { source: tr('m.import-profiles.unknownFormat'), profiles: [], errors: [tr('m.import-profiles.notJsonFileCouldNot')] } }
  let array: unknown[] | null = null
  if (Array.isArray(j)) array = j
  else if (j && typeof j === 'object') {
    const oo = j as Record<string, unknown>
    for (const kk of ['data', 'profiles', 'items', 'list', 'result', 'rows']) if (Array.isArray(oo[kk])) { array = oo[kk] as unknown[]; break }
    if (!array) array = [j] // a single profile as one object is a legitimate export too
  }
  if (!array || !array.length) return { source: identify(text), profiles: [], errors: [tr('m.import-profiles.noProfilesFoundInside')] }
  if (array.length > MAX_PROFILES) { errors.push(tr('m.import-profiles.fileHasEntriesTakingFirst', { length: String(array.length), MAX_PROFILES: String(MAX_PROFILES) })); array = array.slice(0, MAX_PROFILES) }

  const profiles: ParsedProfile[] = []
  array.forEach((raw, i) => {
    const rr = parseProfile(raw, i)
    if (typeof rr === 'string') errors.push(rr); else profiles.push(rr)
  })
  return { source: identify(text), profiles, errors }
}
