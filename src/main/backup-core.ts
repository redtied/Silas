// Backup: a single .silasbackup file, no Electron (pure node, tested separately). Format:
//   'SILASBK1' | header length u32 | JSON header (manifest, always open) | body | sha256 of everything before it (32 bytes)
// The body is the file bytes in manifest order. Without a password the body is as is; with a password it is cut into 1 MB chunks, each
// encrypted with AES-256-GCM (key from the password via scrypt, salt in the header; nonce is the chunk number, the AAD has a "last chunk" flag, so
// GCM will not accept a truncated or reordered copy). We do our own encryption here only because partitions are gigabytes: there is no ready
// "password zip" in the project, and reading everything into memory is not possible (an 8 GB machine).
// FORBIDDEN in a backup: the cache (half the size and junk), secrets.bin and account.* (encrypted with this machine's Windows key and will not
// open on another; the Silas number must not lie in a file that goes to the cloud at all). Secrets are put in ONLY by backup.ts, and only into an
// encrypted copy, already decrypted by safeStorage and encrypted with the user's password.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { open, mkdir, readdir, stat, rename, rm } from 'node:fs/promises'
import { join, dirname, resolve, sep, relative } from 'node:path'
import { tr } from '../shared/i18n'

export const MAGIC = Buffer.from('SILASBK1')
export const BACKUP_EXTENSION = '.silasbackup'
const CHUNK = 1024 * 1024
export interface BackupFile { pathName: string; size: number; abs?: string; data?: Buffer }
export interface Manifest {
  format: 'silas-backup'; version: 1
  type: 'settings' | 'full'
  created: number
  profilesCount: number
  withData: boolean // cookies and site storage inside
  withSecrets: boolean
  cipher?: { salt: string; N: number; r: number; p: number }
  files: Array<{ pathName: string; size: number }>
}
export class BackupError extends Error { constructor(public code: 'format' | 'password' | 'damaged' | 'put', text: string) { super(text) } }

// Chromium caches in the profile partition: never taken into a backup
const CACHE = /^(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|GrShaderCache|ShaderCache|Shared Dictionary|component_crx_cache)$/i
const CACHE_INSIDE = [/^Service Worker[\\/](CacheStorage|ScriptCache)/i]
const LOCK = /^(LOCK|lockfile|SingletonLock|SingletonCookie|SingletonSocket)$/i
const COOKIE_FILES = /^Network[\\/]Cookies(-journal|-wal|-shm)?$/i // cookies go out via the session API (Chromium keeps its file open and won't give it)

export async function walk(root: string, prefix: string, skip: (rel: string, nameText: string) => boolean, here2: BackupFile[]): Promise<void> {
  let records
  try { records = await readdir(root, { withFileTypes: true }) } catch { return }
  for (const zz of records) {
    const rel = prefix ? `${prefix}/${zz.name}` : zz.name
    if (skip(rel, zz.name)) continue
    const abs = join(root, zz.name)
    if (zz.isDirectory()) await walk(abs, rel, skip, here2)
    else if (zz.isFile()) { try { here2.push({ pathName: rel, size: (await stat(abs)).size, abs }) } catch { /* vanished during the walk */ } }
  }
}
// Profile partition files without cache, locks and the cookie file
export function skipPartition(rel: string, nameText: string): boolean {
  if (LOCK.test(nameText)) return true
  const inside = rel.split('/').slice(2).join('/') // stripped "Partitions/profile-N"
  return (!inside.includes('/') && CACHE.test(nameText)) || CACHE_INSIDE.some((rr) => rr.test(inside)) || COOKIE_FILES.test(inside)
}

// Async scrypt: the synchronous one froze the main thread during key derivation (the window stopped responding)
const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>
function key(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> { return scryptAsync(password, salt, 32, { N, r, p, maxmem: 128 * N * r * 2 }) }
const nonce = (n: number) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 4); return b }

export async function write(outPath: string, mm: Omit<Manifest, 'files' | 'format' | 'version'>, files: BackupFile[], password?: string, progress?: (byte: number) => void): Promise<void> {
  const manifest: Manifest = { format: 'silas-backup', version: 1, ...mm, files: files.map((ff) => ({ pathName: ff.pathName, size: ff.size })) }
  let k: Buffer | null = null
  if (password) { const salt = randomBytes(16); manifest.cipher = { salt: salt.toString('base64'), N: 1 << 15, r: 8, p: 1 }; k = await key(password, salt, 1 << 15, 8, 1) }
  const header2 = Buffer.from(JSON.stringify(manifest), 'utf8'), length = Buffer.alloc(4); length.writeUInt32LE(header2.length)
  const temp = outPath + '.part'
  await mkdir(dirname(outPath), { recursive: true })
  const out = await open(temp, 'w')
  const hash = createHash('sha256'); let position = 0
  const writeOut = async (bb: Buffer) => { hash.update(bb); await out.write(bb, 0, bb.length, position); position += bb.length }
  try {
    await writeOut(MAGIC); await writeOut(length); await writeOut(header2)
    const total = files.reduce((aa, ff) => aa + ff.size, 0)
    let done2 = 0, chunkNumber = 0, buffer = Buffer.alloc(0)
    const reset = async (last: boolean) => {
      while (buffer.length >= CHUNK || (last && buffer.length > 0)) {
        const part = buffer.subarray(0, CHUNK); buffer = buffer.subarray(part.length)
        if (!k) { await writeOut(part); continue }
        const lastItem = last && buffer.length === 0
        const c = createCipheriv('aes-256-gcm', k, nonce(chunkNumber++)); c.setAAD(Buffer.from([lastItem ? 1 : 0]))
        const cipher = Buffer.concat([c.update(part), c.final()]), tag = c.getAuthTag(), ll = Buffer.alloc(5); ll.writeUInt32LE(cipher.length); ll[4] = lastItem ? 1 : 0
        await writeOut(Buffer.concat([ll, cipher, tag]))
      }
    }
    for (const ff of files) {
      let remaining = ff.size
      if (ff.data) { buffer = Buffer.concat([buffer, ff.data]); remaining = 0; done2 += ff.size; await reset(done2 >= total) }
      else {
        const h = await open(ff.abs!, 'r')
        try {
          while (remaining > 0) {
            const bb = Buffer.alloc(Math.min(CHUNK, remaining)); const { bytesRead } = await h.read(bb, 0, bb.length, ff.size - remaining)
            const ch = bytesRead === bb.length ? bb : Buffer.concat([bb.subarray(0, bytesRead), Buffer.alloc(bb.length - bytesRead)]) // the file shrank during copying: pad with zeros, the manifest does not lie
            remaining -= ch.length; done2 += ch.length; buffer = Buffer.concat([buffer, ch]); progress?.(done2)
            await reset(done2 >= total && remaining === 0)
          }
        } finally { await h.close() }
      }
    }
    if (k && total === 0) { /* an empty body: no chunks */ }
    await reset(true)
    const result = hash.digest(); await out.write(result, 0, 32, position)
  } finally { await out.close() }
  await rename(temp, outPath)
}

export async function readHeader(pathName: string): Promise<{ manifest: Manifest; bodyOffset: number; fileSize: number }> {
  const h = await open(pathName, 'r')
  try {
    const { size } = await h.stat()
    const begin = Buffer.alloc(12); await h.read(begin, 0, 12, 0)
    if (!begin.subarray(0, 8).equals(MAGIC)) throw new BackupError('format', tr('m.backup-core.notSilasBackupFile'))
    const ll = begin.readUInt32LE(8)
    if (ll > 8 * 1024 * 1024 || 12 + ll + 32 > size) throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
    const header2 = Buffer.alloc(ll); await h.read(header2, 0, ll, 12)
    let mm: Manifest
    try { mm = JSON.parse(header2.toString('utf8')) } catch { throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged')) }
    if (mm.format !== 'silas-backup' || mm.version !== 1 || !Array.isArray(mm.files)) throw new BackupError('format', tr('m.backup-core.backupMadeIncompatibleVersionSilas'))
    return { manifest: mm, bodyOffset: 12 + ll, fileSize: size }
  } finally { await h.close() }
}

// A safe path inside the destination folder: no "..", no absolute paths, no drive letters
function purpose(where: string, pathName: string): string {
  if (!pathName || pathName.startsWith('/') || pathName.includes('\\') || /(^|\/)\.\.(\/|$)/.test(pathName) || /^[A-Za-z]:/.test(pathName)) throw new BackupError('put', tr('m.backup-core.backupContainsInvalidFilePath'))
  const pp = resolve(where, pathName), to2 = resolve(where)
  if (pp !== to2 && !pp.startsWith(to2 + sep)) throw new BackupError('put', tr('m.backup-core.backupContainsInvalidFilePath'))
  return pp
}

export async function extract(pathName: string, where: string, password?: string, progress?: (byte: number) => void): Promise<Manifest> {
  const { manifest: mm, bodyOffset, fileSize } = await readHeader(pathName)
  let k: Buffer | null = null
  if (mm.cipher) { if (!password) throw new BackupError('password', tr('m.backup-core.backupEncryptedPasswordRequired')); k = await key(password, Buffer.from(mm.cipher.salt, 'base64'), mm.cipher.N, mm.cipher.r, mm.cipher.p) }
  const h = await open(pathName, 'r')
  try {
    // integrity of the whole file (for an encrypted one GCM additionally checks chunk by chunk)
    const hash = createHash('sha256'); { const bb = Buffer.alloc(CHUNK); let pp = 0; const end = fileSize - 32; while (pp < end) { const { bytesRead } = await h.read(bb, 0, Math.min(CHUNK, end - pp), pp); if (!bytesRead) break; hash.update(bb.subarray(0, bytesRead)); pp += bytesRead } }
    const expected = Buffer.alloc(32); await h.read(expected, 0, 32, fileSize - 32)
    if (!hash.digest().equals(expected)) throw new BackupError('damaged', tr('m.backup-core.backupFileDamagedHasBeen'))
    let pos = bodyOffset, number = 0, buffer = Buffer.alloc(0), done = 0
    const bodyEnd = fileSize - 32
    const take = async (n: number): Promise<Buffer | null> => {
      while (buffer.length < n) {
        if (!k) { if (pos >= bodyEnd) break; const bb = Buffer.alloc(Math.min(CHUNK, bodyEnd - pos)); await h.read(bb, 0, bb.length, pos); pos += bb.length; buffer = Buffer.concat([buffer, bb]) }
        else {
          if (pos >= bodyEnd) break
          const ll = Buffer.alloc(5); await h.read(ll, 0, 5, pos); const length = ll.readUInt32LE(0), lastItem = ll[4]; pos += 5
          const cipher = Buffer.alloc(length), tag = Buffer.alloc(16); await h.read(cipher, 0, length, pos); await h.read(tag, 0, 16, pos + length); pos += length + 16
          const d = createDecipheriv('aes-256-gcm', k, nonce(number++)); d.setAAD(Buffer.from([lastItem])); d.setAuthTag(tag)
          try { buffer = Buffer.concat([buffer, d.update(cipher), d.final()]) } catch { throw new BackupError(number === 1 ? 'password' : 'damaged', number === 1 ? tr('m.backup-core.wrongPassword') : tr('m.backup-core.backupDamaged')) }
        }
      }
      if (buffer.length < n) return null
      const rr = buffer.subarray(0, n); buffer = buffer.subarray(n); return rr
    }
    for (const ff of mm.files) {
      const target = purpose(where, ff.pathName); await mkdir(dirname(target), { recursive: true })
      const o = await open(target, 'w')
      try { let rest = ff.size, pp = 0; while (rest > 0) { const ch = await take(Math.min(CHUNK, rest)); if (!ch) throw new BackupError('damaged', tr('m.backup-core.backupTruncated')); await o.write(ch, 0, ch.length, pp); pp += ch.length; rest -= ch.length; done += ch.length; progress?.(done) } } finally { await o.close() }
    }
  } finally { await h.close() }
  return mm
}

export async function folderSize(pathName: string): Promise<number> { const ss: BackupFile[] = []; await walk(pathName, '', () => false, ss); return ss.reduce((aa, ff) => aa + ff.size, 0) }
export { relative, rm }
