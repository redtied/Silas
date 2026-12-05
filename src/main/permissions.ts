// Site permissions PER PROFILE. While there were none, Chromium decided itself, and the granted permission set is a sign by which profiles get linked.
// Both handlers are set on EVERY profile's partition: the request (setPermissionRequestHandler) and the check (setPermissionCheckHandler).
// Without the second, a site would see "granted" through permissions.query where we gave nothing, a contradiction in the fingerprint.
//  - We ask (a plate in the header "Allow / Deny", the decision is remembered per site and profile): camera and microphone (media), notifications, clipboard read.
//  - We silently allow what normal sites break without and what no browser asks: clipboard write on a gesture, fullscreen, pointer lock.
//  - We silently deny everything else, and MIDI, USB, HID, serial and Bluetooth all the more: normal sites do not ask for them.
//  - Geolocation is special: even when allowed it gives SPOOFED coordinates from the proxy country (the spoof is CDP in tabs.ts). No spoof means a refusal,
//    the real coordinates are never given, even with permission.
// THE HONEST LIMIT: in Electron the check is boolean, so for a not-yet-decided request permissions.query reports "denied", not "prompt".
// The list of grants is in the profile settings, with "Revoke".
import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Session, WebContents } from 'electron'
import { profileDataFolder } from './profile-data'
import type { Profiles } from './profiles'
import { geoPoint } from '../fingerprint/geo'
import { renameLegacyKeys } from '../shared/legacy-keys'

export type Decision = 'allow' | 'deny'
type Map2 = Record<string, Record<string, Decision>> // origin -> permission -> decision
const ASK = new Set(['media', 'notifications', 'clipboard-read'])
const ALLOW = new Set(['clipboard-sanitized-write', 'fullscreen', 'pointerLock'])
export const LABELS: Record<string, string> = { media: 'camera/microphone', notifications: 'notifications', 'clipboard-read': 'clipboard', geolocation: 'geolocation' }

const originName = (u: string): string => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : '' } catch { return '' } }
/**
 * An extension is not a site. Its rights the user granted once when they added the folder to the browser, and we have no way to
 * ask again: a "allow camera" plate from chrome-extension://bfnael... tells the user nothing.
 *
 * A silent refusal of everything proved costly: the check returned false for any address that is not http(s),
 * and the registration of an MV3 service worker goes exactly through it: Chromium answered "Service worker registration
 * failed. Status code: 15" (kErrorDisallowed). For a wallet that is death: all of its brains live in the worker, and the popup without
 * it shows an empty rectangle. Exactly this is what the owner saw with Phantom.
 */
const isExtension = (u: string): boolean => u.startsWith('chrome-extension://')

export class Permissions {
  private cards = new Map<number, Map2>()
  private waitingList = new Map<number, { profile: number; origin: string; permission: string; reply: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>()
  private bill = 0
  private attached = new Set<number>()
  // Show the question to the user in the window where the tab lives; false means nowhere to ask (the request is rejected)
  ask: ((wc: WebContents, id: number, text: { origin: string; permission: string; media?: string[] }) => boolean) | null = null

  constructor(private profiles: Profiles) {}

  private file = (id: number) => join(profileDataFolder(id), 'permissions.json')
  private card(id: number): Map2 {
    let kk = this.cards.get(id)
    if (kk) return kk
    kk = {}
    try { if (existsSync(this.file(id))) { const j = renameLegacyKeys(JSON.parse(readFileSync(this.file(id), 'utf8'))); for (const [o, rr] of Object.entries(j ?? {})) for (const [pp, rr2] of Object.entries(rr as Record<string, unknown>)) if (rr2 === 'allow' || rr2 === 'deny') (kk[o] ??= {})[pp] = rr2 } } catch { /* a broken file: as if nothing was granted */ }
    this.cards.set(id, kk); return kk
  }
  private write(id: number): void { try { mkdirSync(profileDataFolder(id), { recursive: true }); writeFileSync(this.file(id), JSON.stringify(this.card(id))) } catch { console.error('[permissions] were not written') } }

  list(id: number): Array<{ origin: string; permission: string; decision: Decision }> {
    return Object.entries(this.card(id)).flatMap(([origin, rr]) => Object.entries(rr).map(([permission, decision]) => ({ origin, permission, decision })))
  }
  // For the permissions.query spoof in the page (fingerprint/inject.ts): undecided is prompt, as in Chrome; decided is as it really is
  states(id: number, origin: string): Record<string, string> {
    const o = originName(origin); if (!o) return {}
    const kk = this.card(id)[o] ?? {}
    const rr = (pp: string) => (kk[pp] === 'allow' ? 'granted' : kk[pp] === 'deny' ? 'denied' : 'prompt')
    return { notifications: rr('notifications'), media: rr('media'), 'clipboard-read': rr('clipboard-read'), geolocation: kk.geolocation === 'allow' && !this.geoAllowed(id) ? 'prompt' : rr('geolocation') }
  }
  revoke(id: number, origin: string, permission: string): void {
    const kk = this.card(id); if (!kk[origin]) return
    delete kk[origin][permission]; if (!Object.keys(kk[origin]).length) delete kk[origin]
    this.write(id)
  }
  forgetProfile(id: number): void { this.cards.delete(id) }

  // Geolocation can be granted only when there is something to spoof it with (otherwise the real coordinates would go out)
  private geoAllowed(id: number): boolean { const p = this.profiles.find(id); return !!p && p.geoByCountry !== false && !!geoPoint(p) }

  private decided(id: number, origin: string, permission: string): Decision | undefined { return this.card(id)[origin]?.[permission] }

  connect(ses: Session, profileId: number): void {
    if (this.attached.has(profileId)) return
    this.attached.add(profileId)
    // Devices (USB/HID/serial/Bluetooth): silently "no", the device picker is not shown at all
    ses.setDevicePermissionHandler(() => false)
    ses.setPermissionCheckHandler((_wc, permission, origin, d) => {
      const address = (d as { requestingUrl?: string })?.requestingUrl || origin
      // Extension pages and workers are judged by their manifest, not by our rules for sites. Camera and microphone
      // we still do not give silently: that is the only thing through which an extension can spy on the room.
      if (isExtension(address)) return permission !== 'media'
      const o = originName(address)
      if (!o) return false
      if (ALLOW.has(permission)) return true
      if (permission === 'geolocation') return this.decided(profileId, o, 'geolocation') === 'allow' && this.geoAllowed(profileId)
      return ASK.has(permission) && this.decided(profileId, o, permission) === 'allow'
    })
    ses.setPermissionRequestHandler((wc, permission, reply, d) => {
      const address = (d as { requestingUrl?: string })?.requestingUrl || wc.getURL()
      // An extension asks for what the user already allowed it by installing it. Except camera and microphone: we do not give those
      // without a question, and asking on behalf of chrome-extension:// cannot be made clear, so a refusal.
      if (isExtension(address)) return reply(permission !== 'media')
      const o = originName(address)
      if (!o) return reply(false)
      if (ALLOW.has(permission)) return reply(true)
      const asking = ASK.has(permission) || permission === 'geolocation'
      if (!asking) return reply(false)
      if (permission === 'geolocation' && !this.geoAllowed(profileId)) return reply(false) // nothing to spoof with: we do not give the real ones
      const was = this.decided(profileId, o, permission)
      if (was) return reply(was === 'allow')
      const id = ++this.bill
      const media = (d as { mediaTypes?: string[] })?.mediaTypes
      if (!this.ask || !this.ask(wc, id, { origin: o, permission, media: media })) return reply(false)
      this.waitingList.set(id, { profile: profileId, origin: o, permission, reply, timer: setTimeout(() => this.reply2(id, false, false), 60_000) })
    })
  }

  // The user's answer (remember = save the decision per site); a timeout and closing the question mean a refusal without remembering
  reply2(id: number, ok: boolean, remember = true): void {
    const zz = this.waitingList.get(id); if (!zz) return
    clearTimeout(zz.timer); this.waitingList.delete(id)
    if (remember) { (this.card(zz.profile)[zz.origin] ??= {})[zz.permission] = ok ? 'allow' : 'deny'; this.write(zz.profile) }
    try { zz.reply(ok) } catch { /* the tab is already closed */ }
  }
}
