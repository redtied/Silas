// Backup: a single .silasbackup file, no Electron (pure node, tested separately). Format:
//   'SILASBK1' | header length u32 | JSON header (manifest, always open) | body | sha256 of everything before it (32 bytes)
// The body is the file bytes in manifest order. Without a password the body is as is; with a password it is cut into 1 MB chunks, each
// encrypted with AES-256-GCM (key from the password via scrypt, salt in the header; nonce is the chunk number, the AAD authenticates the header and a "last chunk" flag, so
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
const BACKUP_KDF = { N: 2 ** 17, r: 8, p: 1 } as const
const KDF_MAX_WORK = BACKUP_KDF.N * BACKUP_KDF.r * BACKUP_KDF.p
export interface BackupFile { pathName: string; size: number; abs?: string; data?: Buffer }
export interface Manifest {
  format: 'silas-backup'; version: 1
  type: 'settings' | 'full'
  created: number
  profilesCount: number
  withData: boolean // cookies and site storage inside
  withSecrets: boolean
  cipher?: { salt: string; N: number; r: number; p: number; aad?: 1 }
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
function key(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  // Header parameters are untrusted. Keep legacy backups readable, but reject excessive work before scrypt allocates memory.
  if (!Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p) || N < 2 || r < 1 || p < 1 || N > KDF_MAX_WORK || (N & (N - 1)) !== 0 || N * r * p > KDF_MAX_WORK || salt.length !== 16) {
    throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
  }
  return scryptAsync(password, salt, 32, { N, r, p, maxmem: 128 * N * r * 2 })
}
function decodeSalt(value: unknown): Buffer {
  if (typeof value !== 'string' || value.length !== 24) throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
  const salt = Buffer.from(value, 'base64')
  if (salt.toString('base64') !== value) throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
  return salt
}
type OpenFile = Awaited<ReturnType<typeof open>>
async function writeAll(h: OpenFile, data: Buffer, position: number): Promise<void> {
  for (let offset = 0; offset < data.length;) {
    const { bytesWritten } = await h.write(data, offset, data.length - offset, position + offset)
    if (!bytesWritten) throw new BackupError('damaged', tr('m.backup-core.backupTruncated'))
    offset += bytesWritten
  }
}
// The unkeyed SHA-256 trailer checks serialized archive bytes (ciphertext for password-protected backups), never a password hash.
// Reading the completed body also catches a short read/write and keeps the v1 file format unchanged.
async function archiveChecksum(h: OpenFile, end: number): Promise<Buffer> {
  const hash = createHash('sha256'); const chunk = Buffer.alloc(CHUNK)
  for (let pos = 0; pos < end;) {
    const { bytesRead } = await h.read(chunk, 0, Math.min(chunk.length, end - pos), pos)
    if (!bytesRead) throw new BackupError('damaged', tr('m.backup-core.backupTruncated'))
    hash.update(chunk.subarray(0, bytesRead)); pos += bytesRead
  }
  return hash.digest()
}
const nonce = (n: number) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 4); return b }
// The v1 legacy body authenticated only its final-chunk flag. New encrypted
// archives additionally bind the exact raw header bytes to every chunk.
const chunkAad = (last: number, headerHash?: Buffer): Buffer => headerHash ? Buffer.concat([headerHash, Buffer.from([last])]) : Buffer.from([last])

export async function write(outPath: string, mm: Omit<Manifest, 'files' | 'format' | 'version' | 'cipher'>, files: BackupFile[], password?: string, progress?: (byte: number) => void): Promise<void> {
  if ((mm.withSecrets || files.some((ff) => ff.pathName === '_secrets.json')) && !password) throw new BackupError('password', tr('m.backup-core.backupEncryptedPasswordRequired'))
  const manifest: Manifest = { format: 'silas-backup', version: 1, ...mm, files: files.map((ff) => ({ pathName: ff.pathName, size: ff.size })) }
  validateManifest(manifest)
  for (const ff of files) if (ff.data && ff.data.length !== ff.size) throw damaged()
  let k: Buffer | null = null
  if (password) {
    if (!files.some(f => f.size > 0)) throw damaged() // no empty authenticated body
    const salt = randomBytes(16); manifest.cipher = { salt: salt.toString('base64'), ...BACKUP_KDF, aad: 1 }; k = await key(password, salt, BACKUP_KDF.N, BACKUP_KDF.r, BACKUP_KDF.p)
  }
  const header2 = Buffer.from(JSON.stringify(manifest), 'utf8'), length = Buffer.alloc(4); length.writeUInt32LE(header2.length)
  if (header2.length > 8 * 1024 * 1024) throw damaged()
  const headerHash = createHash('sha256').update(header2).digest()
  const temp = outPath + '.part'
  await mkdir(dirname(outPath), { recursive: true })
  const out = await open(temp, 'w+')
  let position = 0
  const writeOut = async (bb: Buffer) => { await writeAll(out, bb, position); position += bb.length }
  try {
    await writeOut(MAGIC); await writeOut(length); await writeOut(header2)
    const total = files.reduce((aa, ff) => aa + ff.size, 0)
    let done2 = 0, chunkNumber = 0, buffer = Buffer.alloc(0)
    const reset = async (last: boolean) => {
      while (buffer.length >= CHUNK || (last && buffer.length > 0)) {
        const part = buffer.subarray(0, CHUNK); buffer = buffer.subarray(part.length)
        if (!k) { await writeOut(part); continue }
        const lastItem = last && buffer.length === 0
        const c = createCipheriv('aes-256-gcm', k, nonce(chunkNumber++)); c.setAAD(chunkAad(lastItem ? 1 : 0, headerHash))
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
            if (bytesRead !== bb.length) throw damaged() // never silently pad a changed/truncated data file
            const ch = bb
            remaining -= ch.length; done2 += ch.length; buffer = Buffer.concat([buffer, ch]); progress?.(done2)
            await reset(done2 >= total && remaining === 0)
          }
        } finally { await h.close() }
      }
    }
    await reset(true)
    const result = await archiveChecksum(out, position); await writeAll(out, result, position)
  } finally { await out.close() }
  await rename(temp, outPath)
}

async function readOpenedHeader(h: OpenFile): Promise<{ manifest: Manifest; bodyOffset: number; fileSize: number; headerHash: Buffer }> {
  const { size } = await h.stat()
  const begin = Buffer.alloc(12); await h.read(begin, 0, 12, 0)
  if (!begin.subarray(0, 8).equals(MAGIC)) throw new BackupError('format', tr('m.backup-core.notSilasBackupFile'))
  const ll = begin.readUInt32LE(8)
  if (ll > 8 * 1024 * 1024 || 12 + ll + 32 > size) throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
  const header2 = Buffer.alloc(ll); await h.read(header2, 0, ll, 12)
  let mm: Manifest
  try { mm = JSON.parse(header2.toString('utf8')) } catch { throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged')) }
  validateManifest(mm)
  return { manifest: mm, bodyOffset: 12 + ll, fileSize: size, headerHash: createHash('sha256').update(header2).digest() }
}

export async function readHeader(pathName: string): Promise<{ manifest: Manifest; bodyOffset: number; fileSize: number; headerHash: Buffer }> {
  const h = await open(pathName, 'r')
  try { return await readOpenedHeader(h) } finally { await h.close() }
}

// Reject ambiguous paths and sizes before creating any files, including on Windows.
const damaged = () => new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
export function validateManifest(mm: Manifest): void {
  if (!mm || mm.format !== 'silas-backup' || mm.version !== 1 || !Array.isArray(mm.files)) throw new BackupError('format', tr('m.backup-core.backupMadeIncompatibleVersionSilas'))
  if (!['settings', 'full'].includes(mm.type) || !Number.isSafeInteger(mm.profilesCount) || mm.profilesCount < 0 || !Number.isFinite(mm.created) || typeof mm.withData !== 'boolean' || typeof mm.withSecrets !== 'boolean') throw damaged()
  if (mm.cipher !== undefined && (!mm.cipher || typeof mm.cipher !== 'object' || (mm.cipher.aad !== undefined && mm.cipher.aad !== 1))) throw damaged()
  let total = 0
  const names = new Set<string>(), dirs = new Map<string, string>()
  for (const f of mm.files) {
    if (!f || typeof f.pathName !== 'string' || !Number.isSafeInteger(f.size) || f.size < 0) throw damaged()
    const parts = f.pathName.split('/')
    if (parts.some(p => !p || p === '.' || p === '..' || /[<>:"\\|?*\u0000-\u001f]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(p))) throw new BackupError('put', tr('m.backup-core.backupContainsInvalidFilePath'))
    const filename = f.pathName.toLowerCase()
    if (names.has(filename) || dirs.has(filename)) throw damaged()
    names.add(filename)
    for (let i=1;i<parts.length;i++) {
      const dir = parts.slice(0,i).join('/'), lower = dir.toLowerCase()
      if (names.has(lower) || (dirs.has(lower) && dirs.get(lower) !== dir)) throw damaged()
      dirs.set(lower, dir)
    }
    total += f.size
    if (!Number.isSafeInteger(total)) throw damaged()
  }
  if (mm.cipher?.aad === 1 && total === 0) throw damaged()
}

// A safe path inside the destination folder: no "..", no absolute paths, no drive letters
function purpose(where: string, pathName: string): string {
  if (!pathName || pathName.startsWith('/') || pathName.includes('\\') || /(^|\/)\.\.(\/|$)/.test(pathName) || /^[A-Za-z]:/.test(pathName)) throw new BackupError('put', tr('m.backup-core.backupContainsInvalidFilePath'))
  const pp = resolve(where, pathName), to2 = resolve(where)
  if (pp !== to2 && !pp.startsWith(to2 + sep)) throw new BackupError('put', tr('m.backup-core.backupContainsInvalidFilePath'))
  return pp
}

export async function extract(pathName: string, where: string, password?: string, progress?: (byte: number) => void, preflight?: (manifest: Manifest) => void): Promise<Manifest> {
  return (await extractWithMetadata(pathName, where, password, progress, preflight)).manifest
}

export async function extractWithMetadata(pathName: string, where: string, password?: string, progress?: (byte: number) => void, preflight?: (manifest: Manifest) => void): Promise<{ manifest: Manifest; fileSize: number }> {
  // Read header, size, checksum and body from the same open archive.
  const h = await open(pathName, 'r')
  try {
    const { manifest: mm, bodyOffset, fileSize, headerHash } = await readOpenedHeader(h)
    preflight?.(mm)
    let k: Buffer | null = null
    if (!mm.cipher && (mm.withSecrets || mm.files.some((ff) => ff.pathName === '_secrets.json'))) throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
    if (mm.cipher) { if (!password) throw new BackupError('password', tr('m.backup-core.backupEncryptedPasswordRequired')); k = await key(password, decodeSalt(mm.cipher.salt), mm.cipher.N, mm.cipher.r, mm.cipher.p) }
    // integrity of the whole file (for an encrypted one GCM additionally checks chunk by chunk)
    const checksum = await archiveChecksum(h, fileSize - 32)
    const expected = Buffer.alloc(32); await h.read(expected, 0, 32, fileSize - 32)
    if (!checksum.equals(expected)) throw new BackupError('damaged', tr('m.backup-core.backupFileDamagedHasBeen'))
    let pos = bodyOffset, number = 0, buffer = Buffer.alloc(0), done = 0
    let lastSeen = false
    const bodyEnd = fileSize - 32
    const take = async (n: number): Promise<Buffer | null> => {
      while (buffer.length < n) {
        if (!k) { if (pos >= bodyEnd) break; const bb = Buffer.alloc(Math.min(CHUNK, bodyEnd - pos)); await h.read(bb, 0, bb.length, pos); pos += bb.length; buffer = Buffer.concat([buffer, bb]) }
        else {
          if (pos >= bodyEnd) break
          if (lastSeen) throw damaged()
          if (bodyEnd - pos < 21) throw new BackupError('damaged', tr('m.backup-core.backupTruncated'))
          const ll = Buffer.alloc(5); await h.read(ll, 0, 5, pos); const length = ll.readUInt32LE(0), lastItem = ll[4]; pos += 5
          if (length === 0 || length > CHUNK || length + 16 > bodyEnd - pos || (lastItem !== 0 && lastItem !== 1)) throw new BackupError('damaged', tr('m.backup-core.backupHeaderDamaged'))
          const cipher = Buffer.alloc(length), tag = Buffer.alloc(16); await h.read(cipher, 0, length, pos); await h.read(tag, 0, 16, pos + length); pos += length + 16
          lastSeen = lastItem === 1
          const d = createDecipheriv('aes-256-gcm', k, nonce(number++)); d.setAAD(chunkAad(lastItem, mm.cipher?.aad === 1 ? headerHash : undefined)); d.setAuthTag(tag)
          try { buffer = Buffer.concat([buffer, d.update(cipher), d.final()]) } catch { throw new BackupError(number === 1 ? 'password' : 'damaged', number === 1 ? tr('m.backup-core.wrongPassword') : tr('m.backup-core.backupDamaged')) }
        }
      }
      if (buffer.length < n) return null
      const rr = buffer.subarray(0, n); buffer = buffer.subarray(n); return rr
    }
    for (const ff of mm.files) {
      const target = purpose(where, ff.pathName); await mkdir(dirname(target), { recursive: true })
      const o = await open(target, 'w')
      try { let rest = ff.size, pp = 0; while (rest > 0) { const ch = await take(Math.min(CHUNK, rest)); if (!ch) throw new BackupError('damaged', tr('m.backup-core.backupTruncated')); await writeAll(o, ch, pp); pp += ch.length; rest -= ch.length; done += ch.length; progress?.(done) } } finally { await o.close() }
    }
    if (buffer.length || pos !== bodyEnd || (k && done > 0 && !lastSeen)) throw damaged()
    return { manifest: mm, fileSize }
  } finally { await h.close() }
}

export async function folderSize(pathName: string): Promise<number> { const ss: BackupFile[] = []; await walk(pathName, '', () => false, ss); return ss.reduce((aa, ff) => aa + ff.size, 0) }
export { relative, rm }
