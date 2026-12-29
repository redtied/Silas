// Profile storage: one JSON in userData. Electron keeps the cookies/cache themselves in the partition
// `persist:profile-N` on disk, here only the list (name, mode, mark, proxy without password, account without passwords),
// so any number of profiles can be kept, and RAM is eaten only by what is actually open.
// PASSWORDS, 2FA and proxy passwords are NEVER stored here: they are in secrets.bin via safeStorage (see secrets.ts).
import { app } from 'electron'
import { join, isAbsolute } from 'node:path'
import { randomInt } from 'node:crypto'
import { fromDbBySeed } from '../fingerprint/device-db'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync, renameSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { labelBy, cleanLabel } from '../shared/color'
import type { Profile, ProfileInput, Geo, Proxy, NewProfileDefaults } from '../shared/ipc'
import { proxySecretBinding, type Secrets } from './secrets'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { ProfileIds, validProfileId } from './profile-ids'
import { markForDeletion, pendingDeletionIds, pendingExplicitDeletions, markExplicitDeletion } from './one-time'
import { sanitizeProfileSettings, validTimezone } from './profile-settings'
import { defaultDownloadFolder, downloadsConflict, usesAnotherDefaultFolder } from './download-paths'

const newSeed = () => randomInt(1, 2 ** 31)
const short = (ss: unknown, n: number) => String(ss ?? '').slice(0, n)


function cleanGeo(gg: unknown): Geo | undefined {
  const x = gg as Partial<Geo> | undefined
  if (!x || typeof x.ip !== 'string' || typeof x.tz !== 'string' || !validTimezone(x.tz)) return undefined
  return { ip: short(x.ip, 64), country: short(x.country, 80), countryCode: short(x.countryCode, 4), city: short(x.city, 80), tz: x.tz, ...(Number.isFinite(x.lat) && Math.abs(x.lat!) <= 90 && Number.isFinite(x.lon) && Math.abs(x.lon!) <= 180 ? { lat: x.lat, lon: x.lon } : {}), ms: Math.max(0, Math.round(Number(x.ms) || 0)), at: Number(x.at) || Date.now() }
}

// Shared values a profile can "touch by itself": by them the panel labels a field "own" or "from Silas settings"
const SHARED_KEYS = ['mode', 'syncZone', 'syncLanguage', 'geoByCountry', 'hideWebrtc', 'clientHints']

/**
 * A new "Anti-detect" profile on Windows gets a device database row (fingerprint/device-db.ts) ONCE and keeps it. Profiles created earlier have
 * no row, and they stay on the old seed scheme: otherwise sites that already saw them would notice a change of computer.
 */
function assignDb(p: Profile): void {
  if (p.mode !== 'profiles') return
  const ff = p.fp ?? {}
  if (ff.baza !== undefined || (ff.device && ff.device !== 'win')) return
  p.fp = { ...ff, baza: fromDbBySeed(p.seed).id }
}

export interface PreparedProfile { draft:Profile; previous?:Profile; image?:{name:string;data:Buffer} }
export class Profiles {
  private editingIds=new Set<number>()
  beginEdit(id:number):boolean {if(this.editingIds.has(id))return false;this.editingIds.add(id);return true}
  endEdit(id:number):void {this.editingIds.delete(id)}
  editing(id:number):boolean {return this.editingIds.has(id)}
  private file = join(app.getPath('userData'), 'profiles.json')
  private list: Profile[] = []
  private picturesCatalog = join(app.getPath('userData'), 'avatars')
  private ids: ProfileIds
  private oldPasswords = new Map<number, string>() // proxy passwords from the plain JSON of the previous version will go to secrets.bin

  constructor() {
    // A BROKEN FILE HAS NO RIGHT TO CRASH THE BROWSER. We must check not only "did the JSON parse": a check on
    // 2026-11-20 found that valid JSON killed startup in two forms: an object instead of a list (`for...of` over it throws,
    // and the window does not come up at all) and a list with null inside (field access on null in the migrations below). Behind the number lie
    // profiles with other people's accounts, and "reinstall" is no answer here, so we take only what looks like a profile
    // and silently discard the rest.
    let wasInFile = -1 // -1 means there was no file at all (first launch): that is not "records were dropped", nothing to say about it
    try {
      if (existsSync(this.file)) {
        const j: unknown = renameLegacyKeys(JSON.parse(readFileSync(this.file, 'utf8')))
        const rawOnes = Array.isArray(j) ? j : []
        wasInFile = rawOnes.length
        const seen = new Set<number>()
        this.list = rawOnes.filter((p): p is Profile => {
          if (!p || typeof p !== 'object' || !validProfileId((p as Profile).id) || seen.has((p as Profile).id)) return false
          seen.add((p as Profile).id); return true
        })
        // We bring the name and mode to a valid form right here: below they go to the UI and the layout, not to checks
        for (const p of this.list) {
          if (typeof p.name !== 'string' || !p.name.trim()) p.name = tr('m.profiles.profile', { id: String(p.id) })
          if (p.mode !== 'privacy' && p.mode !== 'profiles') p.mode = 'privacy'
        }
      }
    } catch {
      // The file did not parse at all: we start clean, the partitions on disk are intact.
      this.list = []
    }
    this.ids = new ProfileIds(app.getPath('userData'), [...this.list.map(p => p.id), ...pendingDeletionIds(), ...pendingExplicitDeletions().map(p=>p.id)])
    if (this.list.length === 0) {
      const id = this.ids.allocate()
      this.list.push({ id, name: tr('sapp.obrazetsProfil'), mode: 'privacy', seed: newSeed(), mark: labelBy(0), syncZone: true, hideWebrtc: true, geoByCountry: true, clientHints: true, own: [] })
    }
    // Something was discarded: we honestly say so in the log: the user must have a chance to understand why there are fewer profiles.
    // Only when the file EXISTED and had more records than survived: on first launch and with an empty file there is nothing to say.
    if (wasInFile > 0 && wasInFile !== this.list.length) console.error(`[profiles] profiles.json had entries ${wasInFile}, valid ${this.list.length} - the invalid ones were discarded`)
    // Migrations of previous versions' files, once and for all:
    for (const p of this.list as Array<Profile & { color?: string; proxy?: Proxy & { type?: string; user?: string; pass?: string } }>) {
      if (!Number.isSafeInteger(p.seed) || p.seed <= 0) p.seed = newSeed()
      // the color was a flat field color -> mark (solid); profiles without a color go round the presets
      p.mark = cleanLabel(p.mark ?? { color: p.color, type: 'solid' }, labelBy(p.id - 1))
      delete p.color
      if (typeof p.syncZone !== 'boolean') p.syncZone = true
      if (typeof p.hideWebrtc !== 'boolean') p.hideWebrtc = true
      if (typeof p.geoByCountry !== 'boolean') p.geoByCountry = true
      if (typeof p.clientHints !== 'boolean') p.clientHints = true
      if(p.mode!=='privacy'||p.strictIsolation!==true)delete p.strictIsolation
      if(p.mode!=='privacy'||p.blockSharedWorker!==true)delete p.blockSharedWorker
      // proxy: {type,user,pass} -> {type,login}; the password is taken from the plain JSON, from then on it lives in secrets.bin
      const px = p.proxy
      const oldPx = px as unknown as { type?: string; user?: string; pass?: string } | undefined
      if (px && (oldPx?.user !== undefined || oldPx?.pass !== undefined || oldPx?.type === 'socks4')) {
        if (oldPx?.pass) this.oldPasswords.set(p.id, oldPx.pass)
        p.proxy = { type: oldPx?.type === 'socks5' || oldPx?.type === 'socks4' ? 'socks5' : (px.type === 'vpn' ? 'vpn' : 'http'), host: px.host, port: px.port, ...(oldPx?.user ? { login: oldPx.user } : {}) }
      }
    }
    mkdirSync(this.picturesCatalog, { recursive: true })
    // Until old passwords are carried over, we do not rewrite the file, otherwise they would vanish before reaching secrets.bin
    if (!this.oldPasswords.size) this.save()
  }

  // Called after start, when safeStorage is already available. The password goes to secrets.bin and disappears from profiles.json.
  async migratePasswords(secrets: Secrets,deleted: readonly number[]=[]): Promise<void> {
    for(const [id,password] of this.oldPasswords){
      const p=this.find(id)
      if(!p||deleted.includes(id))continue
      const binding=proxySecretBinding(p.proxy),prior=secrets.captureProxyCredential(id)
      // A retry after a crash can see both the unchanged legacy source and the
      // protected copy. Never overwrite an unrelated newer credential.
      if(!binding||(prior.password!==null&&(prior.password!==password||(prior.binding!==null&&prior.binding!==binding))))throw new Error(tr('m.profiles.legacyCredentialRecovery'))
      if(prior.password!==password||prior.binding!==binding)await secrets.commitChanges(id,{proxyPassword:password},p.proxy)
    }
    // Only after every retained credential is verified do we replace the
    // legacy file with the sanitized profile list. Failure leaves it untouched.
    this.oldPasswords.clear()
    this.save()
  }

  all(): Profile[] { return this.list }
  find(id: number): Profile | undefined { return this.list.find((p) => p.id === id) }
  proxyUsers(libraryId: number): Profile[] { return this.list.filter((p) => p.proxy?.libraryId === libraryId) }
  // The library entry is deleted while profiles copy it (host/port/login stayed in the profile): we remove only the link
  detachProxy(libraryId:number,lockedIds?:readonly number[]):boolean {
    const users=this.proxyUsers(libraryId)
    if(lockedIds){
      const ids=new Set(lockedIds)
      if(ids.size!==users.length||users.some(p=>!ids.has(p.id)||!this.editing(p.id)))return false
    }else if(users.some(p=>this.editing(p.id)))return false
    for(const p of users)if(p.proxy)delete p.proxy.libraryId
    try{this.save();return true}catch{
      for(const p of users)if(p.proxy)p.proxy.libraryId=libraryId
      return false
    }
  }

  // A new profile takes the shared values for ITSELF entirely and from then on does not depend on them; own is empty: "touched nothing"
  create(name:string,dd:NewProfileDefaults,proxyCfg?:{proxy:Proxy;proxyGeo?:Geo},oneTime=false):Profile {
    return this.commitForm(this.prepareCreate(name,dd,proxyCfg,oneTime))
  }
  prepareCreate(name: string, dd: NewProfileDefaults, proxyCfg?: { proxy: Proxy; proxyGeo?: Geo }, oneTime = false): PreparedProfile {
    const id = this.ids.allocate()
    if (oneTime && !markForDeletion([id])) throw new Error('Temporary profile cleanup could not be reserved')
    const p: Profile = {
      id, name: name.trim() || tr('m.profiles.profile', { id: String(id) }), mode: dd.mode, seed: newSeed(), mark: labelBy(id - 1),
      syncZone: dd.syncZone, syncLanguage: dd.syncLanguage !== false, hideWebrtc: dd.hideWebrtc, geoByCountry: dd.geoByCountry, clientHints: dd.clientHints, own: [],
      ...(dd.mode === 'profiles' && dd.fp ? { fp: structuredClone(dd.fp) } : {}), // shared fingerprint values: a copy, the profile keeps its own from then on
      ...(proxyCfg ? { proxy: proxyCfg.proxy, proxyGeo: proxyCfg.proxyGeo } : {}),
      ...(oneTime ? { oneTime: true } : {}),
    }
    assignDb(p)
    return {draft:p}
  }

  // Clone: we copy SETTINGS, not data (no cookies, storage, history or downloads: the clone's partition is new and empty). Two rules without which a clone is harmful:
  //  - a NEW fingerprint seed: an identical seed would link the profiles: a clone would do exactly what we protect against;
  //  - the proxy is NOT inherited (nor its geo): one proxy for two profiles links them by IP. The field is empty, and the interface says so.
  // The downloads folder is not inherited either (each profile has its own), the mark is new round-robin, not the same: profiles must differ at a glance.
  clone(id: number): Profile | null {
    const ss = this.find(id); if (!ss) return null
    const fresh = this.ids.allocate()
    const kk: Profile = structuredClone(ss)
    Object.assign(kk, { id: fresh, name: tr('m.profiles.copy', { name: ss.name.slice(0, 32) }).slice(0, 40), seed: newSeed(), mark: labelBy(fresh - 1) })
    for (const pp of ['proxy', 'proxyGeo', 'avatar', 'downloadFolder', 'lastSignIn', 'accId', 'account', 'zoom', 'notes'] as const) delete (kk as unknown as Record<string, unknown>)[pp]
    this.list.push(kk); this.save()
    return kk
  }

  // We do not delete the last profile: otherwise the browser has nowhere to open tabs.
  /**
   * Deletion ON EXIT (a one-time profile). The ban "do not delete the last profile" does not apply here: it exists so that
   * a running browser always has somewhere to open a tab, and on exit there is nothing left to open. An empty list is also
   * a legitimate state: on the next launch the window comes up "without a profile", and the user chooses or creates one.
   */
  deleteOnExit(id: number): void {
    this.removeFile(this.find(id)?.avatar)
    this.list = this.list.filter((p) => p.id !== id)
    this.save()
  }

  deleteIt(id: number): boolean {
    const profile=this.find(id)
    if(this.list.length<=1||!profile||this.editing(id))return false
    if(!markExplicitDeletion(id,profile.seed))throw new Error('Profile deletion cleanup could not be reserved')
    const previous=this.list
    this.list=this.list.filter(p=>p.id!==id)
    try{this.save()}catch(e){this.list=previous;throw e}
    this.removeFile(profile.avatar)
    return true
  }

  // Saving from the form. We check everything here and do not trust the page: the form is HTML in someone else's process.
  // Secrets (password/totp/proxyPassword) do not get here: the bridge handles them via Secrets. Returns an error as text, or the profile.
  fromForm(vv:ProfileInput):Profile|string {
    const prepared=this.prepareForm(vv)
    return typeof prepared==='string'?prepared:this.commitForm(prepared)
  }
  prepareForm(vv: ProfileInput): PreparedProfile | string {
    const nameText = short(vv.name, 40).trim()
    if (!nameText) return tr('m.profiles.profileNameRequired')
    if (vv.mode !== 'privacy' && vv.mode !== 'profiles') return tr('m.profiles.invalidMode')
    let proxy: Profile['proxy']
    const px = vv.proxy
    // Profile VPN: host and port are service ones: the real port appears when the tunnel comes up (main/vpn.ts).
    // We check only the config name, the rest is not from the page.
    if (px && px.type === 'vpn') {
      const vpnName = short(px.vpn ?? '', 32).trim()
      if (!/^[A-Za-zА-Яа-я0-9 _-]{1,32}$/.test(vpnName)) return tr('m.profiles.invalidVpnConfigName')
      proxy = { type: 'vpn', host: '127.0.0.1', port: 0, vpn: vpnName }
    } else if (px && px.type !== 'net') {
      if (px.type !== 'http' && px.type !== 'socks5') return tr('m.profiles.invalidProxyType')
      const host = String(px.host ?? '').trim()
      if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) return tr('m.profiles.invalidProxyHost')
      if (!Number.isInteger(px.port) || px.port < 1 || px.port > 65535) return tr('m.profiles.proxyPort165535')
      proxy = { type: px.type, host, port: px.port, ...(px.login ? { login: short(px.login, 200) } : {}), ...(Number.isInteger(px.libraryId) ? { libraryId: px.libraryId } : {}) }
    }
    const fp = sanitizeProfileSettings(vv.fp)
    const has = vv.id !== undefined ? this.find(vv.id) : undefined
    if (vv.id !== undefined && !has) return tr('m.profiles.profileNotFound')
    if(has&&this.editing(has.id))return tr('m.profiles.saveBusy')
    // Work on a draft: validation failures (download path, image) must not change live privacy settings.
    const p = has ? structuredClone(has) : { id: this.ids.allocate(), seed: newSeed() } as Profile
    // Mark: the color goes through normalization and /^[0-9a-f]{6}$/, the type and opacity through a whitelist and bounds.
    const mark = cleanLabel(vv.mark, has?.mark ?? labelBy(p.id - 1))
    // We store the proxy geo only while a proxy exists; otherwise it would speak about someone else's IP
    const proxyGeo = proxy ? cleanGeo(vv.proxyGeo) : undefined
    Object.assign(p, { name: nameText, mode: vv.mode, proxy, proxyGeo, fp, notes: short(vv.notes, 500), group: short(vv.group, 40).trim() || undefined, mark, syncZone: vv.syncZone !== false, syncLanguage: vv.syncLanguage !== false, hideWebrtc: vv.hideWebrtc !== false, geoByCountry: vv.geoByCountry !== false, clientHints: vv.clientHints !== false })
    if (!has) assignDb(p) // the profile was created via the editor: it gets a database row too
    // Which shared values the user touched: only known keys; an old profile without own has no labels
    if (Array.isArray(vv.own)) p.own = vv.own.filter((kk) => SHARED_KEYS.includes(kk))
    // Proxy rotation and "keep no history" are simple profile flags; we store them only when on, so as not to bloat the file
    if (vv.wallet) p.wallet = true; else delete p.wallet
    if (vv.proxyRotation) p.proxyRotation = true; else delete p.proxyRotation
    if (vv.withoutHistory) p.withoutHistory = true; else delete p.withoutHistory
    if(vv.mode==='privacy'&&(vv.strictIsolation===true||(vv.strictIsolation===undefined&&has?.strictIsolation===true)))p.strictIsolation=true;else delete p.strictIsolation
    if(vv.mode==='privacy'&&(vv.blockSharedWorker===true||(vv.blockSharedWorker===undefined&&has?.blockSharedWorker===true)))p.blockSharedWorker=true;else delete p.blockSharedWorker
    // Downloads: the folder only absolute and NOT shared with another profile (a shared folder would mix what we separate); "ask" is a flag
    const folder = typeof vv.downloadFolder === 'string' ? vv.downloadFolder.trim() : ''
    if (folder) {
      if (!isAbsolute(folder) || folder.length > 260 || /[\u0000-\u001f]/.test(folder)) return tr('m.profiles.downloadsFolderFullPathRequired')
      const downloads=app.getPath('downloads')
      if (usesAnotherDefaultFolder(folder,downloads,p.id)) return tr('m.profiles.downloadsReservedFolder')
      const foreign = this.list.find(x=>x.id!==p.id && downloadsConflict(folder,x.downloadFolder||defaultDownloadFolder(downloads,x.id)))
      if (foreign) return tr('m.profiles.downloadsFolderAlreadyBelongsProfile', { name: String(foreign.name) })
      p.downloadFolder = folder
    } else delete p.downloadFolder
    if (vv.downloadAsk === true) p.downloadAsk = true; else delete p.downloadAsk
    // The seed from "Generate a new fingerprint": the fields were already shown before saving, here it is only fixed
    if (Number.isInteger(vv.seed) && (vv.seed as number) > 0 && (vv.seed as number) < 2 ** 31) p.seed = vv.seed as number
    // Picture: the page sends an already shrunk PNG (128x128, tens of KB). We check the signature and size, write it as a file:
    // we do not put base64 into profiles.json: a 6 MB phone photo would climb into memory on every read of the list.
    let image:PreparedProfile['image']
    if (vv.avatarPng) {
      const b = Buffer.from(vv.avatarPng)
      if (b.length > 512 * 1024 || b.subarray(0, 4).toString('hex') !== '89504e47') return tr('m.profiles.imageDoesnTFitPng')
      const fileName = `${p.id}-${randomInt(1, 2 ** 31)}.png` // a new name on every replacement: so the page cache does not hold the old one
      image={name:fileName,data:b}
      p.avatar=fileName
    } else if(vv.removeAvatar)delete p.avatar
    return {draft:p,previous:has?structuredClone(has):undefined,image}
  }
  commitForm(prepared:PreparedProfile):Profile {
    const p=prepared.draft,has=this.find(p.id),previous=prepared.previous
    if((!has)!==(!previous)||(has&&JSON.stringify(has)!==JSON.stringify(previous)))throw new Error('Profile changed during edit')
    if(p.downloadFolder) {
      const downloads=app.getPath('downloads')
      if(usesAnotherDefaultFolder(p.downloadFolder,downloads,p.id)||this.list.some(q=>q.id!==p.id&&downloadsConflict(p.downloadFolder!,q.downloadFolder||defaultDownloadFolder(downloads,q.id))))throw new Error('Profile download folder changed')
    }
    const assign=(target:Profile,source:Profile)=>{for(const key of Object.keys(target))if(!Object.hasOwn(source,key))delete (target as unknown as Record<string,unknown>)[key];Object.assign(target,source)}
    if(prepared.image)writeFileSync(join(this.picturesCatalog,prepared.image.name),prepared.image.data,{flag:'wx'})
    try {
      if(has)assign(has,p);else this.list.push(p)
      this.save()
    } catch(e) {
      if(has&&previous)assign(has,previous);else this.list=this.list.filter(q=>q.id!==p.id)
      if(prepared.image)this.removeFile(prepared.image.name)
      throw e
    }
    if(previous?.avatar&&previous.avatar!==p.avatar)this.removeFile(previous.avatar)
    return has??p
  }

  avatarsUrl(): string { return pathToFileURL(this.picturesCatalog).href + '/' }
  nextLabel() { return labelBy(this.ids.next - 1) }
  private removeFile(nameText?: string): void {
    // name check: a value from JSON must not lead outside the pictures directory
    if (nameText && /^[\w-]+\.png$/.test(nameText)) try { unlinkSync(join(this.picturesCatalog, nameText)) } catch { /* the file is already gone */ }
  }

  // Page zoom per domain is a profile setting (not a tab's): the same site in a new tab opens at the same zoom.
  // We do not store 100% (that is the default); the number of domains is limited so the file does not grow without bound.
  setZoom(id: number, hostName: string, percent: number): void {
    const p = this.find(id)
    if (!p || !/^[A-Za-z0-9.:\[\]-]{1,253}$/.test(hostName)) return
    const mm = { ...(p.zoom ?? {}) }
    if (percent === 100) delete mm[hostName]
    else if (Object.keys(mm).length < 1000 || hostName in mm) mm[hostName] = percent
    if (Object.keys(mm).length) p.zoom = mm; else delete p.zoom
    this.save()
  }
  // Time of the last profile sign-in (for sorting in the manager and auto-clearing the cache of sleeping ones)
  markEntry(id: number): void {
    const p = this.find(id)
    if (p) { p.lastSignIn = Date.now(); this.save() }
  }

  /**
   * The next proxy from the library (rotation). We go ROUND-ROBIN from the current one: so the profile does not return to the same
   * address until it has gone through the others. If the proxy was entered by hand (not from the library), we stand on the first in the list.
   * Returns the entry we stood on, or null (the library is empty).
   */
  nextProxy(id: number, list: Array<{ id: number; type: Proxy['type']; host: string; port: number; login?: string }>): { id: number; host: string; port: number } | null {
    const p = this.find(id)
    if (!p || this.editing(id) || !list.length) return null
    const was = p.proxy?.libraryId
    const i = was === undefined ? -1 : list.findIndex((zz) => zz.id === was)
    const zz = list[(i + 1) % list.length]
    this.setProxyFromLibrary(id, zz)
    return { id: zz.id, host: zz.host, port: zz.port }
  }

  /** VPN rotation: the profile's tunnel is dead, take the next config from the list (round-robin). Returns the new name, or null when there is nothing to switch to. */
  rotateVpn(id: number, names: string[]): string | null {
    const p = this.find(id)
    if (!p || this.editing(id) || p.proxy?.type !== 'vpn' || names.length < 2) return null
    const i = names.indexOf(p.proxy.vpn ?? '')
    const next = names[(i + 1) % names.length]
    if (next === p.proxy.vpn) return null
    p.proxy = { ...p.proxy, vpn: next }
    delete p.proxyGeo // the exit country of the old config does not apply; the chip is refreshed from the new tunnel
    this.save()
    return next
  }

  /** Profile proxy check result: time zone, language and geolocation are filled in from it. The bulk IP check writes it too. */
  writeGeo(id: number, geo: Geo): void {
    const p = this.find(id)
    if (!p || !p.proxy) return
    p.proxyGeo = geo
    this.save()
  }

  /**
   * Bulk edits from the manager: group and proxy from the library. Separate from fromForm: that one restarts the profile's tabs
   * and waits for a FULL form, while here one field changes for dozens of profiles at once.
   * We set the proxy as a reference to a library entry (libraryId): the password stays in the library, it is not copied into the profile.
   */
  /** Fingerprint and notes in one field: needed by the import (bridge-import.ts): it creates a profile and pours data into it. */
  setFingerprint(id: number, fp: Profile['fp']): void {
    const p = this.find(id)
    if (!p) return
    if (fp && Object.keys(fp).length) p.fp = fp; else delete p.fp
    this.save()
  }
  setNotes(id: number, text: string): void {
    const p = this.find(id)
    if (!p) return
    const tt = text.slice(0, 500)
    if (tt) p.notes = tt; else delete p.notes
    this.save()
  }

  /** Mark a profile one-time: on exit it is deleted entirely. Set right after creation (tabs.createOneTime). */
  markOneTime(id: number): void {
    const p = this.find(id)
    if (!p) return
    if (!markForDeletion([id])) throw new Error('Temporary profile cleanup could not be reserved')
    p.oneTime = true
    this.save()
  }
  oneTimers(): number[] { return this.list.filter((p) => p.oneTime).map((p) => p.id) }

  setGroup(id: number, group: string): void {
    const p = this.find(id)
    if (!p) return
    const gg = group.trim().slice(0, 40)
    if (gg) p.group = gg; else delete p.group
    this.save()
  }
  setProxyFromLibrary(id: number, zz: { id: number; type: Proxy['type']; host: string; port: number; login?: string } | null): void {
    const p = this.find(id)
    if (!p || this.editing(id)) return
    if (!zz) { delete p.proxy; delete p.proxyGeo }
    else {
      p.proxy = { type: zz.type, host: zz.host, port: zz.port, ...(zz.login ? { login: zz.login } : {}), libraryId: zz.id }
      delete p.proxyGeo // the geo was from the previous proxy: the new country will be found out by the very first check
    }
    this.save()
  }

  /** Which extensions are disabled in exactly this profile (paths). Stored in the profile: it is its property, not a shared setting. */
  disabledExtensions(id: number): string[] {
    const p = this.find(id)
    return Array.isArray(p?.extOff) ? p!.extOff.filter((pp) => typeof pp === 'string') : []
  }
  /** Extensions of this profile pinned in the header (extension ids). */
  pinnedExtensions(id: number): string[] {
    const p = this.find(id)
    return Array.isArray(p?.extPin) ? p!.extPin.filter((ii) => typeof ii === 'string') : []
  }
  setPinnedExtensions(id: number, ids: string[]): void {
    const p = this.find(id)
    if (!p) return
    // Header ceiling: more than eight icons simply will not fit, and silently losing a pin is not allowed: we cut explicitly.
    const clean = [...new Set(ids.filter((ii) => typeof ii === 'string' && /^[a-z]{1,64}$/.test(ii)))].slice(0, 8)
    if (clean.length) p.extPin = clean; else delete p.extPin
    this.save()
  }
  setDisabledExtensions(id: number, paths: string[]): void {
    const p = this.find(id)
    if (!p) return
    const clean = paths.filter((pp) => typeof pp === 'string' && pp).slice(0, 50)
    if (clean.length) p.extOff = clean; else delete p.extOff
    this.save()
  }

  rename(id: number, name: string): void {
    const p = this.find(id)
    if (p && name.trim()) { p.name = name.trim(); this.save() }
  }

  // The profile list changed: created, deleted, renamed, edited. Supplied by index.ts, which notifies all our
  // pages. Without the broadcast a deleted profile disappeared only on the page where it was deleted, while in another window, in the menu and in
  // the manager it hung until reload: the user saw a profile that no longer exists.
  onChange: (() => void) | null = null

  private save(): void {
    const temporary = this.file + '.tmp'
    writeFileSync(temporary, JSON.stringify(this.list, null, 2))
    renameSync(temporary, this.file)
    try{this.onChange?.()}catch{console.error('[profiles] change notification failed')}
  }
}
