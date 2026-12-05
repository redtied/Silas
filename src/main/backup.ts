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
import { join } from 'node:path'
import { existsSync, readFileSync, readdirSync, mkdirSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { write, extract, readHeader, walk, skipPartition, BACKUP_EXTENSION, type BackupFile, type Manifest, BackupError } from './backup-core'
import type { Profiles } from './profiles'
import type { Settings } from './settings'
import type { Secrets } from './secrets'
import type { Library } from './proxies'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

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
  private async settingsFiles(): Promise<{ files: BackupFile[]; skipped: string[] }> {
    const files: BackupFile[] = [], skipped: string[] = []
    for (const nameText of ['profiles.json', 'settings.json', 'session.json']) {
      const abs = join(this.ud, nameText)
      if (existsSync(abs)) files.push({ pathName: nameText, size: statSync(abs).size, abs })
    }
    // proxies.json WITHOUT passwords: safeStorage-encrypted passwords will not open on another machine, and in plain text they have no place in a small copy
    const proxyCfg = join(this.ud, 'proxies.json')
    if (existsSync(proxyCfg)) {
      try { const j = renameLegacyKeys(JSON.parse(readFileSync(proxyCfg, 'utf8'))) as Array<Record<string, unknown>>; for (const zz of j) delete zz.passwordEnc; const data = Buffer.from(JSON.stringify(j)); files.push({ pathName: 'proxies.json', size: data.length, data }) } catch { /* a broken file: without it */ }
    }
    const here: BackupFile[] = []
    await walk(join(this.ud, 'themes'), 'themes', () => false, here)
    await walk(join(this.ud, 'avatars'), 'avatars', () => false, here)
    for (const ff of here) { if (ff.pathName.startsWith('themes/media/') && ff.size > MEDIA_MAX) skipped.push(ff.pathName); else files.push(ff) }
    return { files, skipped }
  }
  private async partitionFiles(): Promise<{ files: BackupFile[]; ids: number[] }> {
    const files: BackupFile[] = [], ids: number[] = []
    for (const pp of this.profiles.all()) {
      const root = join(this.ud, 'Partitions', `profile-${pp.id}`)
      if (!existsSync(root)) continue
      ids.push(pp.id)
      await walk(root, `Partitions/profile-${pp.id}`, skipPartition, files)
    }
    return { files, ids }
  }

  async estimate(): Promise<BackupsEstimate> {
    const nn = await this.settingsFiles(), pp = await this.partitionFiles()
    const total2 = (aa: BackupFile[]) => aa.reduce((s, ff) => s + ff.size, 0)
    return { settings: { byte: total2(nn.files) }, full: { byte: total2(nn.files) + total2(pp.files), profilesCount: this.profiles.all().length } }
  }

  // ---- creation
  async light(auto: boolean): Promise<BackupOutcome> {
    if (this.busy) throw new Error('busy')
    this.busy = true
    try {
      const { files, skipped } = await this.settingsFiles()
      const pathName = join(this.folder(), `silas-${auto ? 'auto' : 'settings'}-${label()}${BACKUP_EXTENSION}`)
      await write(pathName, { type: 'settings', created: Date.now(), profilesCount: this.profiles.all().length, withData: false, withSecrets: false }, files)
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
      const nn = await this.settingsFiles(), pp = await this.partitionFiles()
      const extra: BackupFile[] = []
      // Cookies via the session API: the Chromium file is busy. Each entry as is, to put back via cookies.set
      for (const id of pp.ids) {
        try {
          const cookies = await session.fromPartition(`persist:profile-${id}`).cookies.get({})
          const dd = Buffer.from(JSON.stringify(cookies)); extra.push({ pathName: `_cookies/${id}.json`, size: dd.length, data: dd })
        } catch { /* no access to the session: the profile without cookies, but with the rest of its data */ }
      }
      // Secrets: only here and only into a file that is entirely encrypted with the user's password
      const ss = Buffer.from(JSON.stringify({ secrets: this.secrets.available() ? this.secrets.exportData() : '{}', proxyCfg: this.library.passwords() })); extra.push({ pathName: '_secrets.json', size: ss.length, data: ss })
      const files = [...nn.files, ...pp.files, ...extra]
      const pathName = join(this.folder(), `silas-full-${label()}${BACKUP_EXTENSION}`)
      await write(pathName, { type: 'full', created: Date.now(), profilesCount: this.profiles.all().length, withData: true, withSecrets: true }, files, password, progress)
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
    return { type: mm.type, created: mm.created, profilesCount: mm.profilesCount, withData: m_data(mm), encrypted: !!mm.cipher, filesCount: mm.files.length, byte: fileSize }
  }
  // Check and unpack into quarantine. Current data is not touched yet; applied at the next start
  async prepareRestore(pathName: string, password?: string): Promise<BackupSummary> {
    const where = join(this.ud, 'restore-pending')
    rmSync(where, { recursive: true, force: true })
    mkdirSync(join(where, 'files'), { recursive: true })
    try {
      const mm = await extract(pathName, join(where, 'files'), password)
      writeFileSync(join(where, 'ready.json'), JSON.stringify({ type: mm.type, created: mm.created }))
      return await this.digest(pathName)
    } catch (e) { rmSync(where, { recursive: true, force: true }); throw e }
  }
}
const m_data = (mm: Manifest) => !!mm.withData

// ---- applying at START (before the classes read profiles.json and open partitions)
export function applyDeferredRestore(): void {
  const ud = app.getPath('userData'), where = join(ud, 'restore-pending'), files = join(where, 'files')
  if (!existsSync(join(where, 'ready.json'))) { if (existsSync(where)) rmSync(where, { recursive: true, force: true }); return }
  const reserve = join(ud, `before-restore-${label()}`)
  const carryOff = (rel: string) => { const cur = join(ud, rel); if (!existsSync(cur)) return; const vv = join(reserve, rel); mkdirSync(join(vv, '..'), { recursive: true }); renameSync(cur, vv) }
  try {
    for (const nameText of ['profiles.json', 'settings.json', 'session.json', 'proxies.json', 'themes', 'avatars']) {
      if (!existsSync(join(files, nameText))) continue
      carryOff(nameText); renameSync(join(files, nameText), join(ud, nameText))
    }
    const pp = join(files, 'Partitions')
    if (existsSync(pp)) for (const nameText of readdirSync(pp)) { carryOff(`Partitions/${nameText}`); mkdirSync(join(ud, 'Partitions'), { recursive: true }); renameSync(join(pp, nameText), join(ud, 'Partitions', nameText)) }
    // secrets and cookies are applied after safeStorage/sessions are ready (below)
    for (const nameText of ['_secrets.json', '_cookies']) if (existsSync(join(files, nameText))) renameSync(join(files, nameText), join(where, nameText))
    rmSync(join(where, 'ready.json'), { force: true }); rmSync(files, { recursive: true, force: true })
  } catch (e) { console.error('[backups] restore not completed, the previous data are in', reserve); rmSync(join(where, 'ready.json'), { force: true }) }
}
export async function applySecretsAndCookies(secrets: Secrets, library: Library): Promise<void> {
  const ud = app.getPath('userData'), where = join(ud, 'restore-pending')
  if (!existsSync(where)) return
  try {
    const ss = join(where, '_secrets.json')
    if (existsSync(ss)) { const j = renameLegacyKeys(JSON.parse(await readFile(ss, 'utf8'))) as { secrets: string; proxyCfg: Record<string, string> }; if (secrets.available()) secrets.restore(j.secrets); library.restorePasswords(j.proxyCfg ?? {}) }
    const kk = join(where, '_cookies')
    if (existsSync(kk)) for (const nameText of readdirSync(kk)) {
      const id = Number(nameText.replace(/\.json$/, '')); if (!Number.isInteger(id)) continue
      const ses = session.fromPartition(`persist:profile-${id}`)
      for (const c of JSON.parse(await readFile(join(kk, nameText), 'utf8')) as Electron.Cookie[]) {
        try { await ses.cookies.set({ url: `${c.secure ? 'https' : 'http'}://${(c.domain ?? '').replace(/^\./, '')}${c.path ?? '/'}`, name: c.name, value: c.value, ...(c.hostOnly ? {} : { domain: c.domain }), path: c.path, secure: c.secure, httpOnly: c.httpOnly, expirationDate: c.expirationDate, sameSite: c.sameSite }) } catch { /* a broken cookie entry: we skip it */ }
      }
    }
  } catch { console.error('[backups] secrets/cookies restored incompletely') }
  rmSync(where, { recursive: true, force: true })
}
export { BackupError }
