// Parsing cookie sets for import: JSON (EditThisCookie, Cookie-Editor) and Netscape txt (cookies.txt). A pure function without DOM and electron:
// the page calls it (the "what is inside" preview) and main must call it before writing to the session (we do not trust the page, the parsing is repeated).
// Where import usually breaks, and what is held here deliberately:
//  - httpOnly: in Netscape it is the prefix "#HttpOnly_" before the domain (easy to take for a comment and lose);
//  - sameSite: in different exports "no_restriction / None / unspecified / lax / Lax / strict": we bring to the values Electron understands;
//  - expirationDate: seconds since the epoch (a number with a fraction is allowed); some exports use milliseconds: we convert; a session cookie (session:true,
//    no expiry or 0) stays a SESSION one: we do not write the expiry field, otherwise it would become eternal and survive closing the window;
//  - a domain with a leading dot (".example.com") means "and subdomains", without a dot only this host (hostOnly): we neither lose nor add the dot.
export type SameSite = 'unspecified' | 'no_restriction' | 'lax' | 'strict'
export interface ImportedCookie {
  name: string; value: string; domain: string; path: string
  secure: boolean; httpOnly: boolean; hostOnly: boolean; sameSite: SameSite
  expirationDate?: number // seconds; no field means a session cookie
}
export interface CookieParse { records: ImportedCookie[]; errors: string[]; format: 'json' | 'netscape' | '' }

export const MAX_COOKIES = 5000
const DOMAIN = /^\.?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i
const FORBIDDEN_ONES = /[\u0000-\u001f\u007f;,\s=]/ // in the name: spaces, control characters, separators

function sameSite(v: unknown): SameSite {
  const s = String(v ?? '').toLowerCase().replace(/[\s-]/g, '_')
  if (s === 'no_restriction' || s === 'none') return 'no_restriction'
  if (s === 'lax') return 'lax'
  if (s === 'strict') return 'strict'
  return 'unspecified'
}
// Expiry: seconds; a 13-digit number is milliseconds; 0, empty, NaN, session mean a session cookie (undefined)
function term(v: unknown, sess: unknown): number | undefined {
  if (sess === true) return undefined
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n) || n <= 0) return undefined
  return n > 1e11 ? n / 1000 : n
}

function check(kk: Partial<ImportedCookie>, whence: string, errors: string[]): ImportedCookie | null {
  const name = String(kk.name ?? ''), value = String(valueString(kk.value))
  let domain = String(kk.domain ?? '').trim().toLowerCase()
  if (!name || FORBIDDEN_ONES.test(name)) { errors.push(`${whence}: invalid cookie name`); return null }
  if (value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) { errors.push(`${whence}: invalid value "${name}»`); return null }
  if (!domain || !DOMAIN.test(domain)) { errors.push(`${whence}: invalid domain "${domain.slice(0, 60)}" for "${name}»`); return null }
  const path = String(kk.path ?? '/') || '/'
  if (!path.startsWith('/') || /[\u0000-\u001f\u007f;]/.test(path)) { errors.push(`${whence}: invalid path for "${name}»`); return null }
  // hostOnly: an explicit JSON flag; in Netscape it is "without a dot" (includeSubdomains=FALSE)
  const hostOnly = kk.hostOnly ?? !domain.startsWith('.')
  if (hostOnly && domain.startsWith('.')) domain = domain.slice(1)
  if (!hostOnly && !domain.startsWith('.')) domain = '.' + domain
  return { name, value, domain, path, secure: !!kk.secure, httpOnly: !!kk.httpOnly, hostOnly, sameSite: kk.sameSite ?? 'unspecified', ...(kk.expirationDate !== undefined ? { expirationDate: kk.expirationDate } : {}) }
}
const valueString = (v: unknown): string => (v === undefined || v === null ? '' : String(v))

function fromJSON(text: string): CookieParse {
  const errors: string[] = []
  let j: unknown
  try { j = JSON.parse(text) } catch { return { records: [], errors: ['This is not JSON: the file must start with [ (an EditThisCookie or Cookie-Editor export)'], format: 'json' } }
  const list = Array.isArray(j) ? j : Array.isArray((j as { cookies?: unknown })?.cookies) ? (j as { cookies: unknown[] }).cookies : null
  if (!list) return { records: [], errors: ['The JSON has no cookie list (an array of objects is expected)'], format: 'json' }
  const records: ImportedCookie[] = []
  list.slice(0, MAX_COOKIES).forEach((x, i) => {
    const oo = x as Record<string, unknown>
    if (!oo || typeof oo !== 'object') { errors.push(`entry ${i + 1}: not an object`); return }
    const src = oo.expirationDate ?? oo.expires ?? oo.expiry
    const kk = check({
      name: nameFrom(oo), value: oo.value as string, domain: (oo.domain ?? oo.host) as string, path: oo.path as string, secure: !!oo.secure, httpOnly: !!(oo.httpOnly ?? oo.httponly),
      hostOnly: typeof oo.hostOnly === 'boolean' ? oo.hostOnly : undefined, sameSite: sameSite(oo.sameSite ?? oo.same_site), expirationDate: term(src, oo.session),
    }, `entry ${i + 1}`, errors)
    if (kk) records.push(kk)
  })
  if (list.length > MAX_COOKIES) errors.push(`too many entries: taking the first ${MAX_COOKIES} of ${list.length}`)
  return { records, errors, format: 'json' }
}
const nameFrom = (oo: Record<string, unknown>): string => String(oo.name ?? '')

function fromNetscape(text: string): CookieParse {
  const errors: string[] = [], records: ImportedCookie[] = []
  text.split(/\r?\n/).forEach((line, i) => {
    let ll = line.replace(/﻿/g, '')
    if (!ll.trim()) return
    let httpOnly = false
    if (ll.startsWith('#HttpOnly_')) { httpOnly = true; ll = ll.slice('#HttpOnly_'.length) } // this is NOT a comment
    else if (ll.trimStart().startsWith('#')) return
    const pp = ll.split('\t')
    if (pp.length < 7) { errors.push(`line ${i + 1}: 7 tab-separated fields expected (got ${pp.length})`); return }
    const [domain, subd, path, secure, exp, name, ...val] = pp
    const kk = check({ name, value: val.join('\t'), domain, path, secure: secure.trim().toUpperCase() === 'TRUE', httpOnly, hostOnly: subd.trim().toUpperCase() !== 'TRUE' && !domain.startsWith('.'), sameSite: 'unspecified', expirationDate: term(exp, false) }, `line ${i + 1}`, errors)
    if (kk) records.push(kk)
  })
  if (records.length > MAX_COOKIES) { errors.push(`too many entries: taking the first ${MAX_COOKIES}`); records.length = MAX_COOKIES }
  return { records, errors, format: 'netscape' }
}

export function parseCookies(text: string): CookieParse {
  const tt = text.replace(/^﻿/, '').trim()
  if (!tt) return { records: [], errors: ['Empty'], format: '' }
  if (tt.startsWith('[') || tt.startsWith('{')) return fromJSON(tt)
  return fromNetscape(tt)
}

// A summary for the preview: what is inside, by which domains
export function cookieDigest(records: ImportedCookie[], now = Date.now() / 1000): { total: number; domainCount: number; byDomains: Array<{ domainName: string; num: number }>; httpOnly: number; sessionOnes: number; expiredOnes: number } {
  const mm = new Map<string, number>()
  for (const kk of records) { const dd = kk.domain.replace(/^\./, ''); mm.set(dd, (mm.get(dd) ?? 0) + 1) }
  return {
    total: records.length, domainCount: mm.size, byDomains: [...mm].map(([domainName, num]) => ({ domainName, num })).sort((a, b) => b.num - a.num),
    httpOnly: records.filter((kk) => kk.httpOnly).length, sessionOnes: records.filter((kk) => kk.expirationDate === undefined).length,
    expiredOnes: records.filter((kk) => kk.expirationDate !== undefined && kk.expirationDate < now).length,
  }
}
