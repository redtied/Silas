// Backups (plan.md, "Profiles"). Two DIFFERENT copies, because profile partitions are gigabytes:
//  - "Settings": profiles.json, settings.json, session.json, themes with layouts, avatars, proxy library WITHOUT passwords. Small, scheduled
//    (once a day by default, the last 7 kept). It contains no secrets at all.
//  - "Full": the same plus the profiles' site data (cookies, localStorage, IndexedDB...) WITHOUT cache. Only on a button, with the size shown BEFORE starting and only
//    with a password: a file with cookies is a sign-in to all accounts, and it will go to disk, a flash drive or the cloud. The user's password encrypts the whole file (backup-core.ts),
//    secrets (safeStorage is tied to this user's Windows and will not open on another machine) go into it decrypted.
// Cookies are taken via the session API (Chromium holds the Network/Cookies file exclusively and won't give it), the rest as file copies; what is busy and not
// readable is skipped and honestly counted in the result.
// Restore NEVER overwrites silently: the file is checked and shown (how many profiles, date, whether site data is there), after "yes" it is
// unpacked into the restore-pending quarantine, Silas restarts and BEFORE opening any data moves the current ones to before-restore-<time>
// (nothing is deleted), and puts the copy in place.
import { app, session } from 'electron'
import { join, basename } from 'node:path'
import { existsSync, readFileSync, readdirSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { write, extractWithMetadata, readHeader, walk, skipPartition, BACKUP_EXTENSION, type BackupFile, type Manifest, BackupError } from './backup-core'
import type { Profiles } from './profiles'
import type { Settings } from './settings'
import { isProxySecretBinding, type Secrets } from './secrets'
import type { Library } from './proxies'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { encrypt, decrypt, vaultAvailable } from './vault'
import { PROOF, localKey, proof, pending, restoreError, validateRestoreManifest, validateRestoreFiles, startRestore, recoverRestore, finishRestore, readReady, recheckTemporaryIds, recheckSettingsBindings, markStage, removeRestoreStage, discardStaleStages, settingsForArchive, localizeRestoredSettings, profileForArchive, localizeRestoredProfiles, sessionForArchive } from './restore-core'

const SETTINGS_MAX = 64 * 1024 * 1024
const MEDIA_MAX = 8 * 1024 * 1024 // a large video background is not taken into the small copy (the skipped list is in the result)
const two = (n: number) => String(n).padStart(2, '0')
const label = (dd = new Date()) => `${dd.getFullYear()}${two(dd.getMonth() + 1)}${two(dd.getDate())}-${two(dd.getHours())}${two(dd.getMinutes())}${two(dd.getSeconds())}`

export interface BackupsEstimate { settings: { byte: number }; full: { byte: number; profilesCount: number } }
export interface BackupOutcome { pathName: string; byte: number; skipped: number }
export interface BackupSummary { type: Manifest['type']; created: number; profilesCount: number; withData: boolean; encrypted: boolean; filesCount: number; byte: number }

export class Backups {
  private ud = app.getPath('userData')
  busy = false
  constructor(private profiles: Profiles, private settings: Settings, private secrets: Secrets, private library: Library) {}

  folder(): string { return this.settings.get().backups?.folder || join(app.getPath('documents'), 'Silas', 'Backups') }

  // ---- what goes in
  private async settingsFiles(full = false): Promise<{ files: BackupFile[]; skipped: string[]; profileIds: number[] }> {
    const files: BackupFile[] = [], skipped: string[] = []
    const profiles = this.profiles.all().filter(p => !p.oneTime)
    const ids = new Set(profiles.map(p => p.id))
    const profileBytes = Buffer.from(JSON.stringify(profiles.map(p=>profileForArchive(p,full))))
    files.push({ pathName: 'profiles.json', size: profileBytes.length, data: profileBytes })
    const settings = join(this.ud, 'settings.json')
    if (existsSync(settings)) {
      const data = Buffer.from(JSON.stringify(settingsForArchive(renameLegacyKeys(JSON.parse(readFileSync(settings,'utf8'))))))
      files.push({pathName:'settings.json',size:data.length,data})
    }
    const sess = join(this.ud, 'session.json')
    if (full && existsSync(sess)) {
      const ss = sessionForArchive(renameLegacyKeys(JSON.parse(readFileSync(sess,'utf8'))),ids)
      const data=Buffer.from(JSON.stringify(ss)); files.push({pathName:'session.json',size:data.length,data})
    }
    // proxies.json WITHOUT passwords: safeStorage-encrypted passwords will not open on another machine, and in plain text they have no place in a small copy
    const proxyCfg = join(this.ud, 'proxies.json')
    let proxies: Buffer | undefined
    if (existsSync(proxyCfg)) {
      const j = renameLegacyKeys(JSON.parse(readFileSync(proxyCfg,'utf8'))) as Array<Record<string,unknown>>
      for (const zz of j) { delete zz.passwordEnc; delete zz.pass; delete zz.password; delete zz.geo; delete zz.ok }
      proxies = Buffer.from(JSON.stringify(j)); files.push({ pathName:'proxies.json',size:proxies.length,data:proxies })
    }
    const here: BackupFile[] = []
    await walk(join(this.ud, 'themes'), 'themes', () => false, here)
    const avatars = new Set(profiles.map(p => p.avatar).filter(Boolean))
    await walk(join(this.ud, 'avatars'), 'avatars', (_rel,name) => !avatars.has(name), here)
    let total = files.reduce((n,f)=>n+f.size,0)
    for (const ff of here) {
      // Snapshot small assets once so the HMAC and written archive use identical bytes.
      if ((ff.pathName.startsWith('themes/media/') && ff.size > MEDIA_MAX) || total+ff.size>SETTINGS_MAX) { skipped.push(ff.pathName); continue }
      const data=readFileSync(ff.abs!)
      if (data.length!==ff.size) throw restoreError('A settings asset changed during backup; retry the backup.')
      total+=data.length; files.push({pathName:ff.pathName,size:data.length,data})
    }
    const identity=Buffer.from(JSON.stringify(proof(localKey(this.ud),files)))
    files.push({pathName:PROOF,size:identity.length,data:identity})
    return { files, skipped, profileIds: [...ids] }
  }
  private async partitionFiles(profileIds: readonly number[]): Promise<{ files: BackupFile[]; ids: number[] }> {
    const files: BackupFile[] = [], ids: number[] = []
    for (const id of profileIds) {
      const root = join(this.ud, 'Partitions', `profile-${id}`)
      if (!existsSync(root)) continue
      ids.push(id)
      await walk(root, `Partitions/profile-${id}`, skipPartition, files)
    }
    return { files, ids }
  }

  async estimate(): Promise<BackupsEstimate> {
    const nn = await this.settingsFiles(), pp = await this.partitionFiles(nn.profileIds)
    const total2 = (aa: BackupFile[]) => aa.reduce((s, ff) => s + ff.size, 0)
    return { settings: { byte: total2(nn.files) }, full: { byte: total2(nn.files) + total2(pp.files), profilesCount: nn.profileIds.length } }
  }

  // ---- creation
  async light(auto: boolean): Promise<BackupOutcome> {
    if (this.busy) throw new Error('busy')
    this.busy = true
    try {
      const { files, skipped, profileIds } = await this.settingsFiles()
      if (!profileIds.length) throw restoreError('No persistent profiles to back up.')
      const pathName = join(this.folder(), `silas-${auto ? 'auto' : 'settings'}-${label()}${BACKUP_EXTENSION}`)
      await write(pathName, { type: 'settings', created: Date.now(), profilesCount: profileIds.length, withData: false, withSecrets: false }, files)
      if (auto) this.rotation()
      const nn = this.settings.get(); this.settings.set({ backups: { ...(nn.backups ?? { auto: true, keep: 7 }), lastOne: Date.now() } })
      return { pathName, byte: statSync(pathName).size, skipped: skipped.length }
    } finally { this.busy = false }
  }

  async full(password: string, progress?: (byte: number) => void): Promise<BackupOutcome> {
    if (typeof password !== 'string' || password.length < 8) throw new Error(tr('m.backup.backupPasswordMustLeast8'))
    if (this.busy) throw new Error('busy')
    this.busy = true
    try {
      if (!this.profiles.all().some(p => !p.oneTime)) throw restoreError('No persistent profiles to back up.')
      const nn = await this.settingsFiles(true), pp = await this.partitionFiles(nn.profileIds)
      const extra: BackupFile[] = []
      // Cookies via the session API: the Chromium file is busy. Each entry as is, to put back via cookies.set
      for (const id of pp.ids) {
        const cookies = await session.fromPartition(`persist:profile-${id}`).cookies.get({})
        const dd = Buffer.from(JSON.stringify(cookies)); extra.push({ pathName: `_cookies/${id}.json`, size: dd.length, data: dd })
      }
      // Secrets: only here and only into a file that is entirely encrypted with the user's password
      const keys = new Set(nn.profileIds.map(String))
      const data = this.secrets.available() ? JSON.parse(this.secrets.exportData()) : {}
      const persistent = Object.fromEntries(Object.entries(data).filter(([id]) => keys.has(id)))
      const ss = Buffer.from(JSON.stringify({ secrets: JSON.stringify(persistent), proxyCfg: this.library.passwords() })); extra.push({ pathName: '_secrets.json', size: ss.length, data: ss })
      const files = [...nn.files, ...pp.files, ...extra]
      // Do not publish a snapshot if profiles were added, removed or made temporary while copying.
      const current = this.profiles.all().filter(p=>!p.oneTime).map(p=>p.id)
      if (current.length !== nn.profileIds.length || current.some(id=>!keys.has(String(id)))) throw restoreError('Profiles changed during backup; retry the backup.')
      const pathName = join(this.folder(), `silas-full-${label()}${BACKUP_EXTENSION}`)
      await write(pathName, { type: 'full', created: Date.now(), profilesCount: nn.profileIds.length, withData: true, withSecrets: true }, files, password, progress)
      return { pathName, byte: statSync(pathName).size, skipped: nn.skipped.length }
    } finally { this.busy = false }
  }

  private rotation(): void {
    const keep = Math.max(1, this.settings.get().backups?.keep ?? 7)
    try {
      const names = readdirSync(this.folder()).filter((ii) => /^silas-auto-\d{8}-\d{6}\.silasbackup$/.test(ii)).sort() // by name = by time
      for (const ii of names.slice(0, Math.max(0, names.length - keep))) rmSync(join(this.folder(), ii), { force: true })
    } catch { /* the folder does not exist yet */ }
  }

  // Once a day while Silas is open, and once right after start if the time has passed
  scheduledRun(): void {
    const check = () => {
      const kk = this.settings.get().backups
      if (!kk?.auto || this.busy) return
      if (Date.now() - (kk.lastOne ?? 0) > 24 * 3600_000) void this.light(true).catch(() => console.error('[backups] the auto backup was not made'))
    }
    setTimeout(check, 30_000).unref?.()
    setInterval(check, 3600_000).unref?.()
  }

  // ---- restore
  async digest(pathName: string): Promise<BackupSummary> {
    const { manifest: mm, fileSize } = await readHeader(pathName)
    validateRestoreManifest(mm)
    return { type: mm.type, created: mm.created, profilesCount: mm.profilesCount, withData: m_data(mm), encrypted: !!mm.cipher, filesCount: mm.files.length, byte: fileSize }
  }
  // Check and unpack into quarantine. Current data is not touched yet; applied at the next start
  async prepareRestore(pathName: string, password?: string): Promise<BackupSummary> {
    if (this.busy || existsSync(pending(this.ud))) throw restoreError('Another backup or restore is pending.')
    this.busy = true
    let stage: string | null = null
    try {
      stage = mkdtempSync(join(this.ud,'restore-staging-'))
      markStage(stage)
      const files = join(stage,'files'); mkdirSync(files)
      const { manifest: mm, fileSize } = await extractWithMetadata(pathName,files,password,undefined,validateRestoreManifest)
      const proxies = validateRestoreFiles(this.ud,files,mm)
      if (mm.type === 'full') await prepareFull(files,mm,proxies)
      // Proxy passwords are merged only at startup after rechecking current bindings.
      // Build the result before publishing: the source path can disappear
      // after extraction, and no metadata I/O should fail after commit.
      const summary: BackupSummary = { type:mm.type, created:mm.created, profilesCount:mm.profilesCount, withData:mm.withData, encrypted:!!mm.cipher, filesCount:mm.files.length, byte:fileSize }
      writeFileSync(join(stage,'ready.json'),JSON.stringify({ type:mm.type,manifest:mm }))
      renameSync(stage,pending(this.ud)); stage = null
      return summary
    } finally { this.busy = false; if (stage) removeRestoreStage(this.ud,stage) }
  }
}
const m_data = (mm: Manifest) => !!mm.withData

// Prepared full archives are converted to locally encrypted vault data before
// publication. Never open incoming partition data alongside the previous vault.
type RecordValue = Record<string, unknown>
const object = (v: unknown): v is RecordValue => !!v && typeof v === 'object' && !Array.isArray(v)
function cookieDetails(raw: unknown): Electron.CookiesSetDetails {
  if (!object(raw) || typeof raw.domain !== 'string' || typeof raw.name !== 'string' || typeof raw.value !== 'string' || typeof raw.path !== 'string' || !raw.path.startsWith('/') || typeof raw.secure !== 'boolean') throw restoreError('Invalid cookie in backup.')
  let host = raw.domain.replace(/^\./,'')
  if (host.includes(':') && !host.startsWith('[')) host = '[' + host + ']'
  const url = new URL((raw.secure ? 'https://' : 'http://') + host + '/')
  if (url.username || url.password || url.port || url.search || url.hash || url.pathname !== '/' || url.hostname.toLowerCase() !== host.toLowerCase()) throw restoreError('Invalid cookie origin in backup.')
  if (raw.expirationDate !== undefined && (typeof raw.expirationDate !== 'number' || !Number.isFinite(raw.expirationDate))) throw restoreError('Invalid cookie expiration in backup.')
  if (raw.sameSite !== undefined && !['unspecified','no_restriction','lax','strict'].includes(String(raw.sameSite))) throw restoreError('Invalid cookie SameSite in backup.')
  return { url:url.href, name:raw.name, value:raw.value, ...(raw.hostOnly ? {} : {domain:raw.domain}), path:raw.path, secure:raw.secure, httpOnly:raw.httpOnly === true, expirationDate:raw.expirationDate as number|undefined, sameSite:raw.sameSite as Electron.CookiesSetDetails['sameSite'] }
}
async function prepareFull(files: string, m: Manifest, proxies: RecordValue[]): Promise<void> {
  if (!vaultAvailable()) throw restoreError('System encryption must be available to restore a full backup.')
  const profiles: Array<{id:number}> = renameLegacyKeys(JSON.parse(readFileSync(join(files,'profiles.json'),'utf8')))
  writeFileSync(join(files,'profiles.json'), JSON.stringify(profiles))
  const ids = new Set(profiles.map(p => String(p.id)))
  const raw: unknown = renameLegacyKeys(JSON.parse(readFileSync(join(files,'_secrets.json'),'utf8')))
  if (!object(raw) || typeof raw.secrets !== 'string' || !object(raw.proxyCfg)) throw restoreError('Invalid credentials in backup.')
  const decoded: unknown = renameLegacyKeys(JSON.parse(raw.secrets))
  if (!object(decoded)) throw restoreError('Invalid credentials in backup.')
  const clean: Record<string,Record<string,string>> = Object.create(null)
  for (const [id,rec] of Object.entries(decoded)) {
    if (!ids.has(id)) continue // legacy backups could include orphaned deleted-profile secrets
    if (!object(rec)) throw restoreError('Invalid profile credentials.')
    for (const name of ['password','totp','proxyPassword']) {
      if (rec[name] !== undefined && typeof rec[name] !== 'string') throw restoreError('Invalid profile credentials.')
      if (typeof rec[name] === 'string') (clean[id] ??= Object.create(null))[name] = rec[name] as string
    }
    if(clean[id]?.proxyPassword&&isProxySecretBinding(rec.proxyPasswordBinding))clean[id].proxyPasswordBinding=rec.proxyPasswordBinding
  }
  writeFileSync(join(files,'secrets.bin'),await encrypt(JSON.stringify(clean)))
  for (const p of proxies) {
    const password = Object.hasOwn(raw.proxyCfg,String(p.id)) ? raw.proxyCfg[String(p.id)] : undefined
    if (password !== undefined && typeof password !== 'string') throw restoreError('Invalid proxy credentials.')
    if (typeof password === 'string' && password) p.passwordEnc = (await encrypt(password)).toString('base64')
  }
  if (existsSync(join(files,'proxies.json'))) writeFileSync(join(files,'proxies.json'),JSON.stringify(proxies))
  rmSync(join(files,'_secrets.json'),{force:true})
  const cookies = join(files,'_cookies'), encrypted = join(files,'_cookie-encrypted')
  if (existsSync(cookies)) {
    mkdirSync(encrypted)
    for (const name of readdirSync(cookies)) {
      if (!/^[1-9]\d*\.json$/.test(name) || !ids.has(name.slice(0,-5))) throw restoreError('Invalid cookie profile in backup.')
      const values: unknown = JSON.parse(readFileSync(join(cookies,name),'utf8'))
      if (!Array.isArray(values)) throw restoreError('Invalid cookie list in backup.')
      const clean = values.map(cookieDetails)
      writeFileSync(join(encrypted,name + '.bin'),await encrypt(JSON.stringify(clean)))
      rmSync(join(cookies,name),{force:true})
    }
    rmSync(cookies,{recursive:true,force:true})
  }
  // Even an archive containing only cookies gets a brand-new partition root.
  mkdirSync(join(files,'Partitions'),{recursive:true})
  localKey(files)
}

export function applyDeferredRestore(): void {
  const ud = app.getPath('userData'), where = pending(ud), files = join(where,'files')
  discardStaleStages(ud)
  if (!existsSync(where)) return
  const recovery = recoverRestore(ud)
  if (recovery === 'committed') { removeRestoreStage(ud,where,true); return }
  if (recovery === 'rolled-back') {
    console.error('[backups] interrupted restore rolled back; previous data retained')
    return
  }
  try {
    const ready = readReady(ud)
    if (!ready) { removeRestoreStage(ud,where,true); return }
    recheckTemporaryIds(ud,files)
    if (ready.type === 'full') {
      // An interrupted/incomplete prepared vault is not a valid replacement.
      for (const name of ['profiles.json','secrets.bin','backup-origin.key','Partitions']) if (!existsSync(join(files,name))) throw restoreError('Prepared full backup is incomplete.')
      for (const f of ready.manifest.files) if (f.pathName.startsWith('_cookies/') && !existsSync(join(files,'_cookie-encrypted',basename(f.pathName)+'.bin'))) throw restoreError('Prepared cookie backup is incomplete.')
    }
    if (ready.type === 'settings') {
      const proxies = recheckSettingsBindings(ud,files,ready.manifest)
      // Read the latest matching proxy credentials immediately before switching.
      if (existsSync(join(files,'proxies.json'))) writeFileSync(join(files,'proxies.json'),JSON.stringify(proxies))
    }
    // Never import a PIN verifier, local automation token, extension path or service credential.
    // Same-install settings recovery retains current security settings and same-server key.
    localizeRestoredSettings(ud,files,ready.type)
    localizeRestoredProfiles(ud,files,ready.type)
    startRestore(ud,ready.type)
  } catch (e) {
    // A failed move rolls back itself. If journal still remains the rollback
    // failed, refuse startup rather than expose mismatched profile state.
    if (existsSync(join(where,'journal.json'))) throw e
    if (existsSync(where)) removeRestoreStage(ud,where,true)
    console.error('[backups] restore rejected; previous data retained')
    throw e
  }
}

export async function applySecretsAndCookies(_secrets: Secrets, _library: Library): Promise<void> {
  const ud = app.getPath('userData'), where = pending(ud)
  if (!existsSync(join(where,'journal.json'))) return
  const ready = readReady(ud)
  if (!ready) throw restoreError('Restore transaction metadata missing.')
  // Vault files were already encrypted and switched before any class loaded them.
  // Import cookies into only those new partitions, then flush before committing.
  const cookies = join(where,'files','_cookie-encrypted')
  if (existsSync(cookies)) {
    if (!vaultAvailable()) throw restoreError('System encryption unavailable. Restart to roll back the restore.')
    const profiles = JSON.parse(readFileSync(join(ud,'profiles.json'),'utf8')) as Array<{id:number}>
    const ids = new Set(profiles.map(p=>String(p.id)))
    for (const name of readdirSync(cookies)) {
      if (!/^[1-9]\d*\.json\.bin$/.test(name) || !ids.has(name.slice(0,-9))) throw restoreError('Invalid staged cookie profile.')
      const id = name.slice(0,-9), ses = session.fromPartition('persist:profile-' + id)
      const rr = await decrypt(await readFile(join(cookies,name)))
      const list = JSON.parse(rr.text) as Electron.CookiesSetDetails[]
      for (const c of list) {
        if (typeof c.expirationDate === 'number' && c.expirationDate <= Date.now()/1000) continue
        await ses.cookies.set(c)
      }
      await ses.cookies.flushStore()
    }
  }
  const reserve = finishRestore(ud)
  removeRestoreStage(ud,where,true)
  console.log('[backups] restore committed; previous data in',reserve)
}
export { BackupError }
