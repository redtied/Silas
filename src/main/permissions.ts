// Permissions are scoped to the requesting site and profile. Never infer
// consent for microphone from camera, or for location from proxy configuration.
import { join, relative } from 'node:path'
import { lstatSync, realpathSync, readFileSync, writeFileSync, renameSync, unlinkSync, openSync, closeSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Session, WebContents } from 'electron'
import { checkedProfileDataFolder } from './profile-data'
import type { Profiles } from './profiles'
import { geoPoint, type GeoPoint } from '../fingerprint/geo'
import { renameLegacyKeys } from '../shared/legacy-keys'

export type Decision = 'allow' | 'deny'
type Map2 = Record<string, Record<string, Decision>>
const ASK = new Set(['camera', 'microphone', 'notifications', 'clipboard-read', 'geolocation'])
const ALLOW = new Set(['clipboard-sanitized-write', 'fullscreen', 'pointerLock'])
// Installed extensions have their own manifest permissions. These are separate
// browser Web API permissions; new Chromium permission names are denied by default.
// Background sync supports extension workers; sanitized clipboard writes support
// copying addresses; persistent storage protects an installed extension's own data.
const ALLOW_EXTENSION = new Set(['background-sync', 'clipboard-sanitized-write', 'persistent-storage'])
export const LABELS: Record<string, string> = { camera: 'camera', microphone: 'microphone', notifications: 'notifications', 'clipboard-read': 'clipboard', geolocation: 'geolocation' }

const originName = (u: string): string => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : '' } catch { return '' } }
// URL.origin is opaque for chrome-extension: in Node. Compare the validated
// extension identity rather than accepting any URL with the same scheme.
const extensionOrigin = (u: string): string => {
  try {
    const x = new URL(u)
    return x.protocol === 'chrome-extension:' && /^[a-p]{32}$/.test(x.hostname) && !x.username && !x.password && !x.port ? 'chrome-extension://' + x.hostname : ''
  } catch { return '' }
}
type OriginDetails = { requestingUrl?: string; securityOrigin?: string; embeddingOrigin?: string; isMainFrame?: boolean }
// The check callback supplies a real requesting origin, which can explicitly
// be empty for an opaque frame. Only the request callback lacks that argument.
function requestingSite(wc: WebContents | null, origin: string | undefined, d: OriginDetails | undefined): string {
  const explicit = d?.requestingUrl || origin
  // A subframe without a verifiable requesting URL must not inherit the parent's consent.
  if (!explicit && d?.isMainFrame === false) return ''
  // Electron's contextless worker checks have no requestingUrl. A reported
  // document without WebContents must still have a verifiable embedding origin.
  if (!wc && d?.requestingUrl !== undefined && d.embeddingOrigin === undefined) return ''
  const topMatches = (identity: (u: string) => string, requesting: string): boolean =>
    // An explicitly empty or opaque embedding origin is not an absent field.
    // If both top-origin sources are available, neither may contradict the requester.
    (d?.embeddingOrigin === undefined || identity(d.embeddingOrigin) === requesting) &&
    (!wc || identity(wc.getURL()) === requesting)
  const address = explicit || wc?.getURL() || ''
  const extension = extensionOrigin(address)
  if (extension) {
    if ([origin, d?.requestingUrl || undefined, d?.securityOrigin].some(value => value !== undefined && extensionOrigin(value) !== extension) || !topMatches(extensionOrigin, extension)) return ''
    // A worker check may have no WebContents, but must have a verified explicit origin.
    return explicit ? extension : ''
  }
  const o = originName(address)
  if (!o || (origin !== undefined && originName(origin) !== o) || (d?.securityOrigin !== undefined && originName(d.securityOrigin) !== o)) return ''
  // Sensitive requests by embedded foreign sites are not granted on behalf of the containing site.
  if (!topMatches(originName, o)) return ''
  return o
}
const keysForMedia = (v: unknown): string[] => {
  if (!Array.isArray(v) || !v.length || v.some(x => x !== 'audio' && x !== 'video')) return []
  return [...new Set(v.map(x => x === 'audio' ? 'microphone' : 'camera'))]
}
const checkKeys = (permission: string, type: unknown): string[] =>
  permission === 'media' ? (type === 'audio' ? ['microphone'] : type === 'video' ? ['camera'] : ['camera', 'microphone']) : [permission]

export class Permissions {
  private cards = new Map<number, Map2>()
  private waitingList = new Map<number, { profile: number; origin: string; permissions: string[]; requested: string[]; requester: WebContents; owner: WebContents; reply: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>()
  private bill = 0
  private attached = new Set<number>()
  private verifiedGeo = new WeakMap<WebContents, { profile: number; point: string }>()
  ask: ((wc: WebContents, id: number, text: { origin: string; permission: string; media?: string[] }) => WebContents | null) | null = null

  constructor(private profiles: Profiles) {}

  private file(id: number, create = false): string | null {
    const folder = checkedProfileDataFolder(id, create)
    if (!folder) return null
    const file = join(folder, 'permissions.json')
    try {
      const st = lstatSync(file)
      if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1 || relative(folder, realpathSync(file)) !== 'permissions.json') throw new Error('Unsafe permission data file')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    return file
  }
  private card(id: number): Map2 {
    let kk = this.cards.get(id)
    if (kk) return kk
    kk = Object.create(null) as Map2
    try {
      const file = this.file(id)
      if (file) {
        const j: unknown = renameLegacyKeys(JSON.parse(readFileSync(file, 'utf8')))
        if (j && typeof j === 'object' && !Array.isArray(j)) for (const [o, rr] of Object.entries(j)) {
          if (originName(o) !== o || !rr || typeof rr !== 'object' || Array.isArray(rr)) continue
          // The old 'media' decision did not distinguish microphone/camera. A previous
          // grant cannot authorize either automatically. Preserve an explicit denial.
          const legacy = (rr as Record<string, unknown>).media
          if (legacy === 'deny') (kk[o] ??= Object.create(null)).camera = (kk[o] ??= Object.create(null)).microphone = 'deny'
          for (const [pp, decision] of Object.entries(rr)) {
            if (ASK.has(pp) && (decision === 'allow' || decision === 'deny'))
              (kk[o] ??= Object.create(null))[pp] = decision
          }
        }
      }
    } catch { /* unreadable file: no implicit grants */ }
    this.cards.set(id, kk); return kk
  }
  private write(id: number): void {
    let tmp: string | undefined
    try {
      const file = this.file(id, true)
      if (!file) throw new Error('Permission data folder unavailable')
      const candidate = file + '.' + randomUUID() + '.tmp'
      const fd = openSync(candidate, 'wx', 0o600)
      tmp = candidate
      try { writeFileSync(fd, JSON.stringify(this.card(id))) } finally { closeSync(fd) }
      // Reject a replacement link or changed directory before publication.
      if (this.file(id) !== file) throw new Error('Permission data directory changed')
      renameSync(tmp, file); tmp = undefined
    } catch { console.error('[permissions] were not written') }
    finally { if (tmp) { try {
      const folder = checkedProfileDataFolder(id)
      if (folder && relative(folder, tmp).startsWith('permissions.json.') && !lstatSync(tmp).isSymbolicLink()) unlinkSync(tmp)
    } catch { /* leave unrecognized temporary file */ } } }
  }
  list(id: number): Array<{ origin: string; permission: string; decision: Decision }> {
    if (!this.profiles.find(id)) return []
    return Object.entries(this.card(id)).flatMap(([origin, rr]) => Object.entries(rr).map(([permission, decision]) => ({ origin, permission, decision })))
  }
  states(id: number, origin: string, wc?: WebContents): Record<string, string> {
    const o = originName(origin)
    if (!this.profiles.find(id) || !o) return {}
    if (wc && originName(wc.getURL()) !== o) return { notifications:'denied', camera:'denied', microphone:'denied', 'clipboard-read':'denied', geolocation:'denied' }
    const kk = this.card(id)[o] ?? {}
    const rr = (pp: string) => kk[pp] === 'allow' ? 'granted' : kk[pp] === 'deny' ? 'denied' : 'prompt'
    return { notifications: rr('notifications'), camera: rr('camera'), microphone: rr('microphone'), 'clipboard-read': rr('clipboard-read'), geolocation: this.geoAllowed(id, wc) ? rr('geolocation') : 'denied' }
  }
  revoke(id: number, origin: string, permission: string): void {
    if (!this.profiles.find(id) || originName(origin) !== origin) return
    const keys = permission === 'media' ? ['camera', 'microphone'] : [permission]
    if (!keys.every(key => ASK.has(key))) return
    // Cancel a request even when its visible prompt is only for the other
    // member of a bundled grant. A stale Yes must not revive revoked access.
    for (const [requestId, pending] of this.waitingList) {
      if (pending.profile === id && pending.origin === origin && pending.requested.some(key => keys.includes(key))) this.reply2(requestId, false, false)
    }
    const kk = this.card(id); if (!kk[origin]) return
    for (const key of keys) delete kk[origin][key]
    if (!Object.keys(kk[origin]).length) delete kk[origin]
    this.write(id)
  }
  forgetProfile(id: number): void {
    for (const [requestId, pending] of this.waitingList) if (pending.profile === id) this.reply2(requestId, false, false)
    this.cards.delete(id)
  }

  /** Only record an existing override after the trusted main process received success from Chromium. */
  markGeoVerified(wc: WebContents, profile: number, point: GeoPoint): void {
    try {
      if (wc.isDestroyed() || !wc.debugger.isAttached()) return
      this.verifiedGeo.set(wc, { profile, point: JSON.stringify(point) })
      wc.debugger.once('detach', () => this.verifiedGeo.delete(wc))
    } catch { this.verifiedGeo.delete(wc) }
  }
  private geoAllowed(id: number, wc?: WebContents | null): boolean {
    const p = this.profiles.find(id)
    if (!p || p.geoByCountry === false || !wc) return false
    const current = geoPoint(p), applied = this.verifiedGeo.get(wc)
    try { return !!current && !!applied && applied.profile === id && applied.point === JSON.stringify(current) && !wc.isDestroyed() && wc.debugger.isAttached() }
    catch { return false }
  }
  private decided(id: number, origin: string, permission: string): Decision | undefined { return this.card(id)[origin]?.[permission] }

  connect(ses: Session, profileId: number): void {
    if (this.attached.has(profileId)) return
    this.attached.add(profileId)
    ses.setDevicePermissionHandler(() => false)
    ses.setPermissionCheckHandler((wc, permission, origin, details) => {
      if (!this.profiles.find(profileId)) return false
      const d = details as OriginDetails & { mediaType?: string }
      const o = requestingSite(wc, origin, d)
      if (!o) return false
      // Manifest permissions do not authorize silent access to hardware, location or private clipboard data.
      if (extensionOrigin(o)) return ALLOW_EXTENSION.has(permission)
      if (ALLOW.has(permission)) return true
      if (permission === 'geolocation' && !this.geoAllowed(profileId, wc)) return false
      const keys = checkKeys(permission, d?.mediaType)
      return keys.every(k => ASK.has(k) && this.decided(profileId, o, k) === 'allow')
    })
    ses.setPermissionRequestHandler((wc, permission, reply, details) => {
      if (!this.profiles.find(profileId)) return reply(false)
      const d = details as OriginDetails & { mediaTypes?: string[] }
      const o = requestingSite(wc, undefined, d)
      if (!o) return reply(false)
      if (extensionOrigin(o)) return reply(ALLOW_EXTENSION.has(permission))
      if (ALLOW.has(permission)) return reply(true)
      if (permission === 'geolocation' && !this.geoAllowed(profileId, wc)) return reply(false)
      const keys = permission === 'media' ? keysForMedia(d?.mediaTypes) : [permission]
      if (!keys.length || keys.some(k => !ASK.has(k))) return reply(false)
      if (keys.some(k => this.decided(profileId, o, k) === 'deny')) return reply(false)
      const remaining = keys.filter(k => this.decided(profileId, o, k) !== 'allow')
      if (!remaining.length) return reply(true)
      if (!wc) return reply(false)
      const id = ++this.bill
      const media = permission === 'media' ? remaining.map(k => k === 'camera' ? 'video' : 'audio') : undefined
      const owner = this.ask?.(wc, id, { origin: o, permission, media })
      if (!owner) return reply(false)
      this.waitingList.set(id, { profile: profileId, origin: o, permissions: remaining, requested: keys, requester: wc, owner, reply, timer: setTimeout(() => this.reply2(id, false, false), 60_000) })
    })
  }
  /** Wallet account/address access needs a separate, session-only decision per origin. */
  requestWalletConsent(profile: number, origin: string, requester: WebContents): Promise<boolean> {
    if (!this.profiles.find(profile) || !originName(origin) || originName(requester.getURL()) !== origin || requester.isDestroyed()) return Promise.resolve(false)
    return new Promise(resolve => {
      const id = ++this.bill
      const owner = this.ask?.(requester, id, { origin, permission: 'wallet' })
      if (!owner) return resolve(false)
      this.waitingList.set(id, { profile, origin, permissions: [], requested: ['wallet'], requester, owner, reply: resolve, timer: setTimeout(() => this.reply2(id, false, false), 60_000) })
    })
  }
  reply2(id: number, ok: boolean, remember = true, sender?: WebContents): void {
    const zz = this.waitingList.get(id); if (!zz || (sender !== undefined && sender !== zz.owner)) return
    clearTimeout(zz.timer); this.waitingList.delete(id)
    try {
      if (!this.profiles.find(zz.profile) || (typeof zz.requester.isDestroyed === 'function' && zz.requester.isDestroyed()) || originName(zz.requester.getURL()) !== zz.origin || (zz.requested.includes('geolocation') && !this.geoAllowed(zz.profile, zz.requester))) { ok = false; remember = false }
    } catch { ok = false; remember = false }
    if (remember && zz.permissions.length) {
      for (const key of zz.permissions) (this.card(zz.profile)[zz.origin] ??= Object.create(null))[key] = ok ? 'allow' : 'deny'
      this.write(zz.profile)
    }
    try { zz.reply(ok) } catch { /* the tab is already closed */ }
  }
}
