// Password manager: PER PROFILE, with consent for every save. Encryption is only Electron safeStorage (on Windows
// DPAPI, the key is tied to the system account), like profile secrets (secrets.ts). We write no cryptography of our own.
//
// WHY THIS DOES NOT CONTRADICT the cancelled "login and password entry in a profile" (plan.md, item 2). There the browser would store
// other people's account data ITSELF, as part of profile setup: the user created a profile and gave us passwords. Here it is the opposite:
// a password enters storage only after the user answered "save" to a direct question, and exactly the one that
// they already typed on the site by hand. This is an ordinary browser password manager, not an account warehouse.
//
// THE HONEST LIMIT, which must be said out loud: this protects against "the file was stolen", not against whoever sits at this machine under
// your Windows account. There is no master password (they get forgotten and there is nothing to recover with), and the 16-digit Silas number is no lock here:
// it binds the subscription, it does not encrypt the disk.
//
// Passwords do NOT get into logs, error texts, UI state or profile exports. A password goes out (to a page)
// in exactly one way: autofilling a field on the exact web origin it was saved for.
import { app, type WebContents, type WebFrameMain } from 'electron'
import { randomInt } from 'node:crypto'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

export interface PasswordRecord { host: string; login: string; updated: number; originBound: boolean }
interface Full extends Omit<PasswordRecord, 'originBound'> { password: string }

const MAX_PER_PROFILE = 500 // more than that is no longer a password manager but someone's database; a ceiling just in case
const LOGIN_LENGTH = 200
const PASSWORD_LENGTH = 400

/** The existing field name is kept on disk, but new records bind to a full
 * canonical HTTP(S) origin: scheme, host and (non-default) port. Old records
 * contain just a hostname and cannot safely be promoted to an origin. */
const MAX_ORIGIN_LENGTH = 512
export function passwordHost(url: string): string {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return ''
    return u.origin.length <= MAX_ORIGIN_LENGTH ? u.origin : ''
  } catch { return '' }
}
export function isPasswordOriginKey(key: string): boolean { return !!key && passwordHost(key) === key }
/** Require a current, top-level, non-opaque web frame. Never trust a page's
 * supplied origin or a stale frame from an earlier navigation. */
export function passwordFrameOrigin(wc: WebContents, frame: WebFrameMain | null | undefined): string {
  try {
    if (!frame || frame.detached !== false || frame.parent !== null || wc.isDestroyed()) return ''
    const origin = passwordHost(frame.url)
    return origin && frame.origin === origin && passwordHost(wc.getURL()) === origin ? origin : ''
  } catch { return '' }
}

// The file inside: passwords and separately the "never ask on this site" list (per profile).
// The OLD format, just Record<profile, Full[]>, is read as is: it already lies on people's disks.
// Personal data for autofill (email, nickname, phone). Stored in the same encrypted file as the passwords.
// profile: empty means a shared entry, a number means only this profile. THIS IS A PRIVACY QUESTION, not convenience: the same email in two
// profiles links accounts more precisely than any fingerprint, so a shared entry is only OFFERED (the user presses it themselves),
// and an entry bound to another profile is not shown at all.
export type PersonalLook = 'email' | 'tel' | 'nick' | 'name'
export interface Personal { id: string; kind: PersonalLook; value: string; label: string; profile?: number }
const PERSONAL_KINDS: PersonalLook[] = ['email', 'tel', 'nick', 'name']
const MAX_PERSONAL = 60
interface Inside { pp: Record<string, Full[]>; never: Record<string, string[]>; ll: Personal[] }

export class Passwords {
  private file = join(app.getPath('userData'), 'passwords.bin')
  private data: Inside | null = null
  private unreadable = false
  private enqueue = writeQueue('passwords.bin')
  /** Disk write failure: in memory the password is already new, the user left satisfied, and after a restart it is gone. Silence is not allowed. */
  onWriteFailure: ((text: string) => void) | null = null

  available(): boolean { return vaultAvailable() }

  async load(): Promise<void> {
    this.data = empty()
    try {
      if (!existsSync(this.file) || !this.available()) return
      const rr = await decrypt(await readFile(this.file))
      this.data = parse(renameLegacyKeys(JSON.parse(rr.text)))
      if (rr.reEncrypt) this.writeOut()
    } catch {
      this.data = empty()
      this.unreadable = true // we do not touch an existing file: writing an empty one would erase other people's passwords
      console.error('[passwords] passwords.bin was not read')
    }
  }

  private everything(): Inside { return (this.data ??= empty()) }
  private read(): Record<string, Full[]> { return this.everything().pp }

  private writeOut(): void {
    if (this.unreadable) throw new Error(tr('m.passwords.passwordsBinCouldNotDecrypted'))
    if (!this.available()) throw new Error(tr('m.passwords.systemEncryptionUnavailablePasswordNot'))
    const snapshot = JSON.stringify(this.data ?? {})
    // .catch HERE NEVER FIRED: writeQueue does not throw but returns false (see vault.ts). So a password write failure
    // passed silently: the user saw "saved", and after a restart the password was gone. We look at the result.
    void this.enqueue(async () => { await writeFile(this.file, await encrypt(snapshot)) }).then((okFlag) => {
      if (okFlag) return
      this.onWriteFailure?.(tr('m.passwords.passwordNotWrittenDiskNo'))
    })
  }

  /** List for the screen: WITHOUT passwords. A password goes out only on a separate "copy" request. */
  list(profileNumber: number): PasswordRecord[] {
    return (this.read()[String(profileNumber)] ?? []).map((zz) => ({ host: zz.host, login: zz.login, updated: zz.updated, originBound: isPasswordOriginKey(zz.host) }))
  }

  /**
   * What to fill in on this host. One login: fill silently. Several: we do NOT guess: we cannot fill in someone else's
   * account ourselves (one site may have a work and a personal one), so we give the list of logins and ask the user.
   */
  forHost(profileNumber: number, host: string): { login: string; password: string } | null {
    if (!isPasswordOriginKey(host)) return null
    const own = (this.read()[String(profileNumber)] ?? []).filter((zz) => zz.host === host)
    if (own.length !== 1) return null
    return { login: own[0].login, password: own[0].password }
  }

  /** All logins for a host, newest first: the user picks from them in the plate when there are several. */
  hostLogins(profileNumber: number, host: string): string[] {
    if (!isPasswordOriginKey(host)) return []
    return (this.read()[String(profileNumber)] ?? []).filter((zz) => zz.host === host)
      .sort((a, b) => b.updated - a.updated).map((zz) => zz.login)
  }

  // --- "never for this site" ---
  // Stored per profile and ONLY by host: this is not a password but the user's decision "do not ask me here".
  // A separate list is needed rather than an absent entry: otherwise the question would pop up again at every sign-in.
  isNever(profileNumber: number, host: string): boolean {
    const list = this.everything().never[String(profileNumber)] ?? []
    // Legacy hostname-wide refusals remain refusals, never inferred grants.
    return list.includes(host) || (isPasswordOriginKey(host) && list.includes(new URL(host).hostname))
  }
  neverList(profileNumber: number): string[] { return [...(this.everything().never[String(profileNumber)] ?? [])] }
  never(profileNumber: number, host: string, enable: boolean): void {
    if (!host || (enable && !isPasswordOriginKey(host))) return
    const nn = this.everything().never
    const kk = String(profileNumber)
    const was = nn[kk] ?? []
    if (was.includes(host) === enable) return // already so: do not touch the file
    const became = enable ? [...was, host].slice(0, MAX_PER_PROFILE) : was.filter((hh) => hh !== host)
    if (became.length) nn[kk] = became; else delete nn[kk]
    this.writeOut()
  }

  /** Whether such a pair already exists (for the "save" or "update" question) and whether the password matches. */
  state(profileNumber: number, host: string, login: string, password: string): 'net' | 'est' | 'other' {
    const zz = (this.read()[String(profileNumber)] ?? []).find((x) => x.host === host && x.login === login)
    if (!zz) return 'net'
    return zz.password === password ? 'est' : 'other'
  }

  /** Save or update. Called ONLY after the user's consent. */
  save(profileNumber: number, host: string, login: string, password: string): void {
    if (!isPasswordOriginKey(host) || !password) return
    const ll = login.slice(0, LOGIN_LENGTH), pp = password.slice(0, PASSWORD_LENGTH)
    const dd = this.read()
    const kk = String(profileNumber)
    const list = (dd[kk] ??= [])
    const previous = list.find((x) => x.host === host && x.login === ll)
    if (previous) { previous.password = pp; previous.updated = Date.now() }
    else {
      if (list.length >= MAX_PER_PROFILE) return
      list.push({ host, login: ll, password: pp, updated: Date.now() })
    }
    this.writeOut()
  }

  remove(profileNumber: number, host: string, login: string): void {
    const dd = this.read()
    const kk = String(profileNumber)
    const was = dd[kk]?.length ?? 0
    if (!was) return
    dd[kk] = d_filter(dd[kk], host, login)
    if (!dd[kk].length) delete dd[kk]
    if ((dd[kk]?.length ?? 0) !== was) this.writeOut()
  }

  /** The password to copy to the clipboard. Given only to main (the bridge), does not go to the settings page. */
  password(profileNumber: number, host: string, login: string): string | null {
    return (this.read()[String(profileNumber)] ?? []).find((x) => x.host === host && x.login === login)?.password ?? null
  }


  /** Startup recovery, including per-profile autofill and never-save records. */
  async purgeProfiles(ids: number[]): Promise<boolean> {
    if (!ids.length) return true
    if (this.unreadable || (!this.available() && existsSync(this.file))) return false
    const vv = this.everything()
    for (const id of ids) { delete vv.pp[String(id)]; delete vv.never[String(id)] }
    vv.ll = vv.ll.filter(item => item.profile === undefined || !ids.includes(item.profile))
    if (!existsSync(this.file) && !this.available()) return true
    if (!this.available()) return false
    const snapshot = JSON.stringify(vv)
    return this.enqueue(async () => {
      const temporary = this.file + '.purge.tmp'
      await writeFile(temporary, await encrypt(snapshot))
      await rename(temporary, this.file)
    })
  }

  removeProfile(profileNumber: number): void {
    const vv = this.everything()
    const kk = String(profileNumber)
    const personalWas = vv.ll.length
    vv.ll = vv.ll.filter((zz) => zz.profile !== profileNumber) // personal data bound to a deleted profile goes away with it
    const was = kk in vv.pp || kk in vv.never || vv.ll.length !== personalWas
    delete vv.pp[kk]; delete vv.never[kk]
    if (was) this.writeOut()
  }

  // --- SHARED VAULT ---
  /** All passwords of all profiles for the "Passwords" screen in settings. WITHOUT the passwords themselves. */
  allRecords(): Array<PasswordRecord & { profile: number }> {
    const output: Array<PasswordRecord & { profile: number }> = []
    for (const [kk, list] of Object.entries(this.read())) {
      const profile = Number(kk)
      for (const zz of list) output.push({ profile, host: zz.host, login: zz.login, updated: zz.updated, originBound: isPasswordOriginKey(zz.host) })
    }
    return output.sort((a, b) => b.updated - a.updated)
  }

  /** Logins for this host from OTHER profiles. Shown only as a list and filled in only by the user's choice. */
  foreignLogins(profileNumber: number, host: string): Array<{ profile: number; login: string }> {
    if (!isPasswordOriginKey(host)) return []
    const output: Array<{ profile: number; login: string }> = []
    for (const [kk, list] of Object.entries(this.read())) {
      if (Number(kk) === profileNumber) continue
      for (const zz of list) if (zz.host === host) output.push({ profile: Number(kk), login: zz.login })
    }
    return output.slice(0, 6)
  }

  // --- personal data for autofill ---
  personalOnes(): Personal[] { return this.everything().ll.map((zz) => ({ ...zz })) }
  /** What to offer in a field of this kind in this profile: first those bound to it, then shared ones. Other profiles' never. */
  personalFor(kind: PersonalLook, profileNumber: number): Personal[] {
    const own = this.everything().ll.filter((zz) => zz.kind === kind && zz.profile === profileNumber)
    const shared2 = this.everything().ll.filter((zz) => zz.kind === kind && zz.profile === undefined)
    return [...own, ...shared2]
  }
  addPersonal(kind: unknown, value: unknown, label: unknown, profile: unknown): { ok: true } | { error: string } {
    if (!PERSONAL_KINDS.includes(kind as PersonalLook)) return { error: 'kind' }
    const zz = String(value ?? '').trim().slice(0, 200)
    if (!zz) return { error: 'empty' }
    if (this.everything().ll.length >= MAX_PERSONAL) return { error: 'many' }
    if (this.everything().ll.some((x) => x.kind === kind && x.value === zz && x.profile === (Number.isInteger(profile) ? (profile as number) : undefined))) return { error: 'present' }
    this.everything().ll.push({ id: Math.random().toString(36).slice(2) + Date.now().toString(36), kind: kind as PersonalLook, value: zz, label: String(label ?? '').trim().slice(0, 60), ...(Number.isInteger(profile) && (profile as number) > 0 ? { profile: profile as number } : {}) })
    this.writeOut()
    return { ok: true }
  }
  removePersonal(id: unknown): void {
    const was = this.everything().ll.length
    this.everything().ll = this.everything().ll.filter((zz) => zz.id !== id)
    if (this.everything().ll.length !== was) this.writeOut()
  }

  // A generated password lives in memory (NOT on disk) until the user submits the form: wc.id + host -> password.
  // When the page sends a pair with exactly this password, it is saved by itself: the user did not see it and could not retype it.
  private generated = new Map<string, string>()
  rememberGeneration(wcId: number, host: string, password: string): void { if (isPasswordOriginKey(host)) this.generated.set(wcId + '|' + host, password) }
  /** Whether this password was generated by us for this tab and site (and we forget it at once). */
  fromGeneration(wcId: number, host: string, password: string): boolean {
    if (!isPasswordOriginKey(host)) return false
    const kk = wcId + '|' + host
    if (this.generated.get(kk) !== password) return false
    this.generated.delete(kk); return true
  }

  /**
   * A strong password. Only crypto.randomInt (not Math.random): a password is a secret, and a predictable generator makes
   * it no secret. 20 characters from four classes; look-alike characters (O/0, l/1/I) are excluded because a password sometimes
   * has to be read by eye and typed on a phone. Special characters are only those that almost all forms accept.
   */
  generate(length = 20): string {
    const classes = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_+=?']
    const everything = classes.join('')
    const signs: string[] = classes_blank(classes)
    while (signs.length < length) signs.push(everything[randomInt(everything.length)])
    for (let i = signs.length - 1; i > 0; i--) { const j = randomInt(i + 1); [signs[i], signs[j]] = [signs[j], signs[i]] } // we shuffle so the mandatory characters are not at the start
    return signs.join('')
  }

  /** For the ENCRYPTED backup (backup.ts): as with secrets: out only into a copy with the user's password. */
  exportData(): string { return JSON.stringify(this.everything()) }
  restore(json: string): void {
    const parsed = parse(renameLegacyKeys(JSON.parse(json)))
    const clean: Record<string, Full[]> = {}
    for (const [kk, list] of Object.entries(parsed.pp)) {
      if (!Array.isArray(list)) continue
      const own = list.filter((zz) => zz && typeof zz.host === 'string' && zz.host.length <= MAX_ORIGIN_LENGTH && typeof zz.login === 'string' && typeof zz.password === 'string')
        .slice(0, MAX_PER_PROFILE)
        .map((zz) => ({ host: zz.host, login: zz.login.slice(0, LOGIN_LENGTH), password: zz.password.slice(0, PASSWORD_LENGTH), updated: Number(zz.updated) || Date.now() }))
      if (own.length) clean[kk] = own
    }
    this.data = { pp: clean, never: parsed.never, ll: parsed.ll }; this.unreadable = false; this.writeOut()
  }
}

/** One character from each class so that the password surely passes the "uppercase, lowercase, digit, symbol" requirements. */
const classes_blank = (classes: string[]): string[] => classes.map((kk) => kk[randomInt(kk.length)])
const d_filter = (list: Full[], host: string, login: string) => list.filter((x) => !(x.host === host && x.login === login))
const empty = (): Inside => ({ pp: {}, never: {}, ll: [] })

/**
 * Parse the file contents (or backup). The old format is Record<profile, passwords[]> without the "never" list:
 * such files already lie on people's disks, and we must not break them over a new field.
 */
function parse(j: unknown): Inside {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return empty()
  const oo = j as Record<string, unknown>
  const old = !('pp' in oo)
  const pp = (old ? oo : oo.pp) as Record<string, Full[]>
  const rawValue = (old ? {} : (oo.never ?? {})) as Record<string, unknown>
  const never: Record<string, string[]> = {}
  for (const [kk, list] of Object.entries(rawValue)) {
    if (!Array.isArray(list)) continue
    const hosts = list.filter((hh): hh is string => typeof hh === 'string' && !!hh && hh.length <= MAX_ORIGIN_LENGTH).slice(0, MAX_PER_PROFILE)
    if (hosts.length) never[kk] = hosts
  }
  const passwords: Record<string, Full[]> = {}
  for (const [kk, list] of Object.entries(pp ?? {})) if (Array.isArray(list)) passwords[kk] = list
  // Personal data: we check EVERY field: the file may have been created by a version without them, or corrupted by hand
  const ll: Personal[] = (Array.isArray(oo.ll) ? oo.ll : []).filter((zz): zz is Personal => !!zz && typeof zz === 'object'
    && PERSONAL_KINDS.includes((zz as Personal).kind) && typeof (zz as Personal).value === 'string' && !!(zz as Personal).value)
    .map((zz) => ({ id: String(zz.id || '').slice(0, 40) || Math.random().toString(36).slice(2), kind: zz.kind, value: zz.value.slice(0, 200), label: String(zz.label ?? '').slice(0, 60), ...(Number.isInteger(zz.profile) ? { profile: zz.profile } : {}) }))
    .slice(0, MAX_PERSONAL)
  return { pp: passwords, never, ll }
}
