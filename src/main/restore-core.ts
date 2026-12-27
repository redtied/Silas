// Filesystem-only restore transaction. Nothing is removed from the live profile
// tree. Old data moves intact into a distinct rollback folder before new data
// is published. An interrupted transaction rolls back before opening any sessions.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, basename, dirname, relative, isAbsolute, sep } from 'node:path'
import { BackupError, validateManifest, type BackupFile, type Manifest } from './backup-core'
import { validProfileId } from './profile-ids'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { readBoundedSync } from './read-bounded'

export const SETTINGS_ROOTS = ['profiles.json', 'settings.json', 'session.json', 'proxies.json', 'themes', 'avatars'] as const
const FULL_ROOTS = [
  ...SETTINGS_ROOTS, 'Partitions', 'profile-data', 'secrets.bin', 'passwords.bin',
  'history', 'history.bin', 'history.bin.migrated', 'site-rules.json', 'scripts.json', 'skripty.json',
  'warmup-plans.json', 'vpn.bin', 'vpn', 'walletconnect.json', 'walletconnect.bin', 'downloads-pending', 'backup-origin.key',
] as const
const LOCAL_KEY = 'backup-origin.key'
export const PROOF = '_restore-proof.json'
export const pending = (ud: string) => join(ud, 'restore-pending')
// Only remove app-owned staging copies, never the source archive or live profile.
export const STAGE_MARKER = 'stage-owner.json'
export function markStage(stage: string): void {
  writeFileSync(join(stage,STAGE_MARKER), JSON.stringify({format:'silas-restore-stage-1',directory:basename(stage)}))
}
export function removeRestoreStage(ud: string, dir: string, allowPending = false): void {
  if (!existsSync(dir)) return
  if (lstatSync(dir).isSymbolicLink()) throw restoreError('Unsafe restore staging path.')
  const root = realpathSync(ud), resolved = realpathSync(dir), name = basename(resolved)
  if (dirname(resolved) !== root) throw restoreError('Unsafe restore staging path.')
  if (!(allowPending && name === 'restore-pending')) {
    if (!/^restore-staging-[a-zA-Z0-9]{6}$/.test(name)) throw restoreError('Unsafe restore staging path.')
    const marker = JSON.parse(readFileSync(join(resolved,STAGE_MARKER),'utf8'))
    if (marker?.format !== 'silas-restore-stage-1' || marker.directory !== name) throw restoreError('Unrecognized restore staging folder.')
  }
  // An archive cannot create links, but don't recurse into a directory someone
  // replaced between processes. Verify all real paths stay below the owned root.
  const stack = [resolved]
  while (stack.length) {
    const current = stack.pop()!
    for (const entry of readdirSync(current)) {
      const file = join(current,entry), st = lstatSync(file)
      if (st.isSymbolicLink()) throw restoreError('Unsafe link in restore staging; manual cleanup is required.')
      const path = realpathSync(file), rel = relative(resolved,path)
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('..'+sep)) throw restoreError('Unsafe link in restore staging; manual cleanup is required.')
      if (st.isDirectory()) stack.push(file)
    }
  }
  rmSync(resolved,{recursive:true,force:true})
}
export function discardStaleStages(ud: string): void {
  if (!existsSync(ud)) return
  for (const name of readdirSync(ud)) {
    if (!/^restore-staging-[a-zA-Z0-9]{6}$/.test(name)) continue
    const stage = join(ud,name)
    // A crash between mkdir and marker creation may leave an empty directory.
    // No extraction begins until a marker has been written.
    if (!existsSync(join(stage,STAGE_MARKER))) continue
    removeRestoreStage(ud,stage)
  }
}
export const restoreError = (reason: string): BackupError => new BackupError('put', reason)
type Obj = Record<string, unknown>
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
export const readJson = (file: string): unknown => renameLegacyKeys(JSON.parse(readFileSync(file, 'utf8')))
const optionalRead = (file: string): unknown => existsSync(file) ? readJson(file) : []
const readRows = (file: string, optional = false): Obj[] => {
  const value = optional ? optionalRead(file) : readJson(file)
  if (!Array.isArray(value)) throw restoreError('Invalid backup metadata.')
  const seen = new Set<number>()
  for (const p of value) {
    if (!object(p) || !validProfileId(p.id) || seen.has(p.id)) throw restoreError('Invalid or duplicate profile/proxy identifiers.')
    seen.add(p.id)
  }
  return value
}
export function localKey(ud: string, create = true): Buffer {
  const file = join(ud, LOCAL_KEY)
  const readKey = () => {
    const key = readBoundedSync(file, 32, true)
    if (key.length !== 32) throw restoreError('Backup identity is invalid; settings recovery refused.')
    return key
  }
  try { return readKey() } catch (e) {
    if (!create || (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  const key = randomBytes(32)
  try { writeFileSync(file, key, { flag: 'wx', mode: 0o600 }) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    return readKey()
  }
  return key
}
export function proof(key: Buffer, files: readonly BackupFile[]): string {
  const h = createHmac('sha256', key)
  // Authenticate every path and byte, not just profile IDs. The key never
  // leaves this installation. Sorting means archive order is not significant.
  h.update('silas-settings-proof-v2\0')
  for (const f of [...files].filter(f=>f.pathName!==PROOF).sort((a,b)=>a.pathName<b.pathName?-1:a.pathName>b.pathName?1:0)) {
    const name=Buffer.from(f.pathName,'utf8'), bytes=f.data ?? readFileSync(f.abs!)
    if (bytes.length!==f.size) throw restoreError('Settings archive file length changed.')
    h.update(String(name.length)).update('\0').update(name).update(String(bytes.length)).update('\0').update(bytes)
  }
  return h.digest('hex')
}
const fileInputs = (root: string, m: Manifest): BackupFile[] => m.files.filter(f=>f.pathName!==PROOF).map(f=>({ ...f,abs:join(root,f.pathName) }))
const sameServer = (a: unknown,b: unknown) => typeof a==='string' && typeof b==='string' && a===b
export function settingsForArchive(raw: unknown): Obj {
  if (!object(raw)) throw restoreError('Invalid settings metadata.')
  const out: Obj = Object.create(null)
  const safe = ['features','slowDownBackground','pageTheme','searchEngine','newProfile','sleep','theme','aiPanel','extensionsPanel','language','updates','history','agentScreenshot','agentModel','searchTips','passwords','themeEdits']
  for (const name of safe) if (Object.hasOwn(raw,name)) out[name]=raw[name]
  if (object(raw.translation)) {
    const t=raw.translation, translation: Obj = { language:t.language }
    // A URL containing credentials or a query can itself carry a service secret.
    try {
      if (typeof t.server==='string') {
        if (!t.server) translation.server=''
        else { const u=new URL(t.server); if (['http:','https:'].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash) translation.server=t.server }
      }
    } catch { /* malformed endpoint is omitted */ }
    if (!Object.hasOwn(translation,'server')) translation.server=''
    out.translation=translation
  }
  // api token, pin verifier, translation key, executable extension paths and the
  // local backup destination are installation-specific, not backup settings.
  return out
}
export function localizeRestoredSettings(ud: string, files: string, mode: Manifest['type']): void {
  const incoming=join(files,'settings.json'), active=join(ud,'settings.json')
  if (mode==='settings' && !existsSync(incoming)) return
  const raw=existsSync(incoming)?readJson(incoming):{}
  const saved=settingsForArchive(raw)
  const current=existsSync(active)?readJson(active):{}
  if (!object(current)) throw restoreError('Current security settings cannot be read safely.')
  if (Object.hasOwn(current,'pin')) saved.pin=current.pin // keep the existing lock, never import another verifier
  if (mode==='settings') {
    for (const key of ['api','extensions','backups']) if (Object.hasOwn(current,key)) saved[key]=current[key]
    if (object(saved.translation) && object(current.translation) && sameServer(saved.translation.server,current.translation.server) && typeof current.translation.key==='string')
      saved.translation.key=current.translation.key
  } else {
    // A foreign full archive cannot enable the local automation API, execute an
    // unpacked extension path, send a service key or schedule an external backup.
    saved.backups={auto:false,keep:7}
  }
  // Publish a freshly-created sibling instead of following an unexpected leaf link.
  const temp=join(files, '.settings-' + randomUUID() + '.tmp')
  try {
    writeFileSync(temp, JSON.stringify(saved), { flag:'wx', mode:0o600 })
    renameSync(temp,incoming)
  } finally { rmSync(temp,{force:true}) }
}
const profileIdSet = (rows: Obj[]) => new Set(rows.filter(r => r.oneTime !== true).map(r => r.id as number))
export function validateRestoreManifest(m: Manifest): void {
  validateManifest(m)
  const full = m.type === 'full'
  if (full !== m.withData || full !== m.withSecrets || (full && !m.cipher)) throw restoreError('Invalid backup type or encryption.')
  if (full && (m.cipher as {aad?:number})?.aad !== 1) throw restoreError('Legacy full archive lacks authenticated metadata. Create a new verified full backup before restoring.')
  const files = new Set(m.files.map(f => f.pathName))
  if (!files.has('profiles.json') || (full && !files.has('_secrets.json'))) throw restoreError('Incomplete backup: required metadata is missing.')
  for (const f of files) {
    if (['profiles.json','settings.json','proxies.json', PROOF].includes(f) || f.startsWith('themes/') || f.startsWith('avatars/')) continue
    if (full && (f === 'session.json' || f === '_secrets.json' || /^_cookies\/[1-9]\d*\.json$/.test(f) || /^Partitions\/profile-[1-9]\d*\/.+/.test(f))) continue
    throw restoreError('Backup contains unsupported data.')
  }
}
function blockedIds(ud: string): Set<number> {
  const result = new Set<number>()
  for (const name of ['one-time-deletions.json', 'razovye-k-deletion.json']) {
    const file = join(ud, name)
    if (!existsSync(file)) continue
    const ids = readJson(file)
    if (!Array.isArray(ids) || !ids.every(validProfileId)) throw restoreError('Temporary profile cleanup must complete before restoring.')
    for (const id of ids) result.add(id)
  }
  const explicitFile=join(ud,'profile-deletions.json')
  if(existsSync(explicitFile)){
    const tickets:unknown=JSON.parse(readFileSync(explicitFile,'utf8'))
    if(!Array.isArray(tickets)||tickets.some(t=>!object(t)||!validProfileId(t.id)||!validProfileId(t.seed)))throw restoreError('Profile cleanup must complete before restoring.')
    for(const ticket of tickets)result.add(ticket.id as number)
  }
  const profileFile = join(ud, 'profiles.json')
  if (existsSync(profileFile)) {
    // A corrupted current list is recoverable with a full archive, but known
    // pending temporary IDs from the marker above are always blocked.
    try { for (const p of readRows(profileFile)) if (p.oneTime === true) result.add(p.id as number) } catch { /* full recovery may be correcting this file */ }
  }
  return result
}
export function profileForArchive(raw: unknown, full: boolean): Obj {
  if (!object(raw)) throw restoreError('Invalid profile metadata.')
  const out: Obj=Object.create(null)
  const fields=['id','name','mode','seed','syncZone','syncLanguage','hideWebrtc','geoByCountry','clientHints','wallet','own','downloadAsk','proxyRotation','withoutHistory','group','fp','mark','avatar']
  for(const name of fields) if (Object.hasOwn(raw,name)) out[name]=raw[name]
  if(raw.mode==='privacy'&&raw.strictIsolation===true)out.strictIsolation=true
  if(raw.mode==='privacy'&&raw.blockSharedWorker===true)out.blockSharedWorker=true
  if (object(raw.proxy)) {
    const p: Obj=Object.create(null)
    for(const name of ['type','host','port','login','libraryId','vpn']) if (Object.hasOwn(raw.proxy,name)) p[name]=raw.proxy[name]
    out.proxy=p
  }
  // Notes and domain-specific zoom can expose sites and passwords typed as text.
  // Local filesystem paths, legacy account objects and live IP metadata never travel.
  if (full) for(const name of ['notes','zoom']) if(Object.hasOwn(raw,name)) out[name]=raw[name]
  return out
}
export function localizeRestoredProfiles(ud: string, files: string, mode: Manifest['type']): void {
  const put=join(files,'profiles.json'), rows=readRows(put)
  const current=mode==='settings'?readRows(join(ud,'profiles.json')):[]
  const sanitized=rows.map(p=>{
    const row=profileForArchive(p,mode==='full')
    if(mode==='settings') {
      const old=current.find(q=>q.id===p.id)
      if(!old) throw restoreError('Settings profile binding changed.')
      for(const field of ['notes','zoom','proxyGeo','lastSignIn','downloadFolder','extOff','extPin','accId','account']) if(Object.hasOwn(old,field)) row[field]=old[field]
    }
    return row
  })
  writeFileSync(put,JSON.stringify(sanitized))
}
export function sessionForArchive(raw:unknown, ids:Set<number>): Obj {
  if(!object(raw)) throw restoreError('Invalid backed-up session.')
  const result: Obj = Object.create(null)
  const safeWindow = (v:unknown): Obj | null => {
    if(!object(v) || !['x','y','width','height'].every(k=>typeof v[k]==='number'&&Number.isFinite(v[k])) || Number(v.width)<300 || Number(v.height)<300 || Number(v.width)>20000 || Number(v.height)>20000) return null
    return {x:v.x,y:v.y,width:v.width,height:v.height,maximized:v.maximized===true}
  }
  const win=safeWindow(raw.win); if(win) result.win=win
  if(Array.isArray(raw.windows)) {
    result.windows=raw.windows.flatMap(w=>{
      const record=safeWindow(w)
      return record && object(w) && typeof w.profileNumber==='number' && ids.has(w.profileNumber) ? [{...record,profileNumber:w.profileNumber}] : []
    })
  }
  if(raw.profiles!==undefined) {
    if(!object(raw.profiles)) throw restoreError('Invalid backed-up profile sessions.')
    const profiles: Obj=Object.create(null)
    for(const [id,p] of Object.entries(raw.profiles)) {
      if(!ids.has(Number(id)) || !object(p) || !Array.isArray(p.urls)) continue
      // Do not open a foreign installation's local file paths or custom schemes.
      const urls=p.urls.map(u=>typeof u==='string' && u.length<=8192 && (u==='start' || /^https?:\/\//i.test(u)) ? u : 'start')
      const active=Number.isInteger(p.active) ? Math.min(Math.max(0,Number(p.active)),Math.max(0,urls.length-1)) : 0
      profiles[id]={urls,active}
    }
    result.profiles=profiles
  }
  return result
}
function proxyBinding(p: unknown): string {
  if (!object(p)) return ''
  return JSON.stringify([p.type, p.host, p.port, p.login ?? '', p.libraryId ?? null, p.vpn ?? ''])
}
function profileBindings(rows: Obj[]): Map<number, string> {
  return new Map(rows.filter(r => r.oneTime !== true).map(r => [r.id as number, proxyBinding(r.proxy)]))
}
function proxyBindings(rows: Obj[]): Map<number, string> { return new Map(rows.map(r => [r.id as number, proxyBinding(r)])) }
const equalMaps = (a: Map<number,string>, b: Map<number,string>) => a.size === b.size && [...a].every(([id,val]) => b.get(id) === val)
export function validateRestoreFiles(ud: string, files: string, m: Manifest): Obj[] {
  const profilesFile = join(files,'profiles.json'), rows = readRows(profilesFile)
  if (rows.length === 0 || rows.length !== m.profilesCount || rows.some(r => r.oneTime === true)) throw restoreError('Backup has missing or temporary profile records.')
  const ids = profileIdSet(rows)
  if (m.type==='full' && existsSync(join(files,'session.json'))) writeFileSync(join(files,'session.json'),JSON.stringify(sessionForArchive(readJson(join(files,'session.json')),ids)))
  const blocked = blockedIds(ud)
  if (blocked.size) throw restoreError('Profile deletion must finish cleanup before restoring. Restart Silas and try again.')
  for (const f of m.files) {
    const match = /^(?:Partitions\/profile-|_cookies\/)([1-9]\d*)(?:\/|\.json$)/.exec(f.pathName)
    if (match && !ids.has(Number(match[1]))) throw restoreError('Backup data references an unknown profile.')
  }
  // Old archives must never import plaintext credentials from metadata.
  for (const p of rows) if (object(p.proxy) && ('pass' in p.proxy || 'password' in p.proxy || 'passwordEnc' in p.proxy)) throw restoreError('Legacy plaintext proxy credentials are not supported in restores.')
  const proxiesFile = join(files,'proxies.json')
  const proxies = readRows(proxiesFile, true)
  if (proxies.some(p => 'passwordEnc' in p || 'password' in p || 'pass' in p)) throw restoreError('Backup contains unsupported proxy credentials.')
  if (m.type === 'settings') return recheckSettingsBindings(ud,files,m)
  return proxies
}

export function recheckSettingsBindings(ud: string, files: string, m: Manifest): Obj[] {
    if (m.type !== 'settings') throw restoreError('Invalid settings restore.')
    const profilesFile = join(files,'profiles.json'), rows = readRows(profilesFile), proxiesFile = join(files,'proxies.json'), proxies = readRows(proxiesFile,true)
    // Authenticate the archive's bindings to the local key; old and foreign settings
    // copies cannot safely attach metadata to existing sessions or saved credentials.
    const rejected = () => restoreError('Settings restore refused: backup is not verified for these profiles and proxy bindings. Use a full backup instead.')
    try {
      const expected = proof(localKey(ud,false), fileInputs(files,m))
      const supplied = readJson(join(files,PROOF))
      if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(supplied,'hex'))) throw rejected()
      const current = readRows(join(ud,'profiles.json'))
      const currentProxies = readRows(join(ud,'proxies.json'), true)
      if (!equalMaps(profileBindings(current), profileBindings(rows)) || !equalMaps(proxyBindings(currentProxies),proxyBindings(proxies))) throw rejected()
      // Same exact proxy binding: keep the current local encrypted password.
      // The settings archive never holds those secrets.
      for (const p of proxies) {
        const old = currentProxies.find(x => x.id === p.id)
        if (typeof old?.passwordEnc === 'string') p.passwordEnc = old.passwordEnc
      }
    } catch { throw rejected() }
    return proxies
}

type Entry = { root: string; hadOld: boolean; hasNew: boolean }
type Journal = { reserve: string; type: Manifest['type']; entries: Entry[]; phase: 'applying' | 'committed' }
const journalFile = (ud: string) => join(pending(ud),'journal.json')
const staged = (ud: string) => join(pending(ud),'files')
const publish = (file: string, value: unknown) => { const temp = file + '.tmp'; writeFileSync(temp, JSON.stringify(value)); renameSync(temp,file) }
function journal(ud: string): Journal | null {
  if (!existsSync(journalFile(ud))) return null
  const j = JSON.parse(readFileSync(journalFile(ud),'utf8')) as Journal
  if (!j || !/^before-restore-[a-f0-9-]{36}$/.test(j.reserve) || !['settings','full'].includes(j.type) || !['applying','committed'].includes(j.phase) || !Array.isArray(j.entries)) throw restoreError('Restore journal is invalid. No profile data opened.')
  const roots: readonly string[] = j.type === 'full' ? FULL_ROOTS : SETTINGS_ROOTS
  const seen = new Set<string>()
  for (const e of j.entries) {
    if (!e || !roots.includes(e.root) || seen.has(e.root) || typeof e.hasNew !== 'boolean' || typeof e.hadOld !== 'boolean') throw restoreError('Restore journal is invalid. No profile data opened.')
    seen.add(e.root)
  }
  return j
}
function requirePlainPath(path: string): void {
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw restoreError('Restore cannot use a symbolic link or junction.')
}
export function startRestore(ud: string, type: Manifest['type'], move = renameSync): string {
  const dir = pending(ud), files = staged(ud)
  requirePlainPath(dir); requirePlainPath(files)
  if (journal(ud)) throw restoreError('A previous restore has not finished.')
  const roots = type === 'full' ? FULL_ROOTS : SETTINGS_ROOTS
  const entries = roots.filter(root => type === 'full' || existsSync(join(files,root))).map(root => {
    requirePlainPath(join(ud,root)); requirePlainPath(join(files,root))
    return { root, hadOld: existsSync(join(ud,root)), hasNew: existsSync(join(files,root)) }
  })
  const reserve = 'before-restore-' + randomUUID()
  mkdirSync(join(ud,reserve))
  const j: Journal = { reserve, type, entries, phase:'applying' }
  publish(journalFile(ud), j)
  try {
    for (const e of entries) {
      const active = join(ud,e.root), old = join(ud,reserve,e.root), incoming = join(files,e.root)
      if (e.hadOld) move(active,old)
      if (e.hasNew) move(incoming,active)
    }
    return reserve
  } catch (err) {
    // Before any sessions open a failure can roll back immediately. If a rollback
    // itself fails, leave the journal and refuse to open mixed state.
    rollbackRestore(ud)
    throw err
  }
}
export function rollbackRestore(ud: string): boolean {
  const j = journal(ud)
  if (!j || j.phase === 'committed') return false
  const reserve = join(ud,j.reserve), files = staged(ud)
  requirePlainPath(reserve); requirePlainPath(files)
  for (const e of [...j.entries].reverse()) {
    const active = join(ud,e.root), old = join(reserve,e.root), incoming = join(files,e.root)
    for (const p of [active,old,incoming]) requirePlainPath(p)
    // If old is in reserve, the old root was moved. Any active root now belongs
    // to the attempted restore, including files generated while restoring cookies.
    const oldMoved = e.hadOld && existsSync(old)
    if (existsSync(active) && (oldMoved || !e.hadOld)) {
      if (existsSync(incoming)) throw restoreError('Cannot safely roll back: restore paths conflict.')
      renameSync(active,incoming)
    }
    if (oldMoved) renameSync(old,active)
    if (e.hadOld && !existsSync(active)) throw restoreError('Cannot safely roll back: previous data missing.')
  }
  // Incoming copies came from the user's archive and may contain private site data.
  // Once old roots are restored, erase only the generated staging copy.
  removeRestoreStage(ud,pending(ud),true)
  writeFileSync(join(reserve,'rollback-complete.json'),JSON.stringify({completed:Date.now()}))
  return true
}
export function finishRestore(ud: string): string {
  const j = journal(ud)
  if (!j) throw restoreError('Restore journal missing.')
  j.phase = 'committed'; publish(journalFile(ud), j)
  return j.reserve
}
export function recoverRestore(ud: string): 'none' | 'rolled-back' | 'committed' {
  const j = journal(ud)
  if (!j) return 'none'
  if (j.phase === 'committed') return 'committed'
  rollbackRestore(ud); return 'rolled-back'
}
// Validate only the marker and roots the transaction owns. Reject old staged
// state from versions that did not have a transaction/proof.
export function readReady(ud: string): { type: Manifest['type']; manifest: Manifest } | null {
  const file = join(pending(ud),'ready.json')
  if (!existsSync(file)) return null
  const m = JSON.parse(readFileSync(file,'utf8')) as { type: Manifest['type']; manifest: Manifest }
  if (!m?.manifest || m.type !== m.manifest.type) throw restoreError('Unverified pending backup. Restore refused.')
  validateRestoreManifest(m.manifest)
  return m
}
export function recheckTemporaryIds(ud: string, files: string): void {
  const blocked = blockedIds(ud)
  if (blocked.size || readRows(join(files,'profiles.json')).some(p => p.oneTime)) throw restoreError('Profile deletion must finish cleanup before restoring. Restart Silas and try again.')
}
