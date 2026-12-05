// The .silastheme format: an ordinary zip with theme.json and a media/ folder. A module without Electron: pure packing/unpacking and content checking.
// WHY the check on IMPORT is strict: the archive came from anyone, and a theme must not be able to do anything but change the look. So inside
// exactly theme.json and media/<name by pattern> are allowed; any other file (js, css, html, svg, exe, nested folders) means a refusal of the whole thing,
// not "we'll skip the extra". Media get a signature check (a png that is really html will not pass). Sizes are counted by the actual unpacking,
// not by the one declared in the header (zip bomb). There are deliberately no fonts in the format: an external font is one more road to foreign code and network.
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { tr } from '../shared/i18n'

export const EXTENSION = '.silastheme'
export const MEDIA_NAME = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif|mp4|webm)$/i
const MAX_FILES = 64, MAX_THEME = 200 * 1024, MAX_VIDEO = 300 * 1048576, MAX_PICTURE = 40 * 1048576, MAX_TOTAL = 450 * 1048576

export interface ArchiveFile { nameText: string; data: Buffer }
export class FormatError extends Error { constructor(public reasons: string[]) { super(reasons.join('; ')) } }

// ---- crc32 (our own: we do not pull in a dependency, a 256-word table) ----
const TABLE = (() => { const tt = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tt[n] = c >>> 0 } return tt })()
export function crc32(bb: Buffer): number { let c = 0xffffffff; for (let i = 0; i < bb.length; i++) c = TABLE[(c ^ bb[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

// ---- packing: we compress JSON, media (already compressed) go as is ----
export function pack(files: ArchiveFile[]): Buffer {
  const parts: Buffer[] = [], catalog: Buffer[] = []
  let offset = 0
  for (const ff of files) {
    const nameText = Buffer.from(ff.nameText, 'utf8'), compressed = /\.json$/i.test(ff.nameText), data = compressed ? deflateRawSync(ff.data) : ff.data, method = compressed ? 8 : 0, crc = crc32(ff.data)
    const ll = Buffer.alloc(30); ll.writeUInt32LE(0x04034b50, 0); ll.writeUInt16LE(20, 4); ll.writeUInt16LE(0x0800, 6); ll.writeUInt16LE(method, 8)
    ll.writeUInt16LE(0, 10); ll.writeUInt16LE(0x21, 12) /* 1980-01-01 */; ll.writeUInt32LE(crc, 14); ll.writeUInt32LE(data.length, 18); ll.writeUInt32LE(ff.data.length, 22); ll.writeUInt16LE(nameText.length, 26); ll.writeUInt16LE(0, 28)
    const cc = Buffer.alloc(46); cc.writeUInt32LE(0x02014b50, 0); cc.writeUInt16LE(20, 4); cc.writeUInt16LE(20, 6); cc.writeUInt16LE(0x0800, 8); cc.writeUInt16LE(method, 10)
    cc.writeUInt16LE(0, 12); cc.writeUInt16LE(0x21, 14); cc.writeUInt32LE(crc, 16); cc.writeUInt32LE(data.length, 20); cc.writeUInt32LE(ff.data.length, 24); cc.writeUInt16LE(nameText.length, 28); cc.writeUInt32LE(offset, 42)
    parts.push(ll, nameText, data); catalog.push(cc, nameText)
    offset += 30 + nameText.length + data.length
  }
  const cat = Buffer.concat(catalog), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cat.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, cat, end])
}

// ---- unpacking with limits ----
export function unpack(buf: Buffer): ArchiveFile[] {
  const trouble = (ss: string) => { throw new FormatError([ss]) }
  let e = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break }
  if (e < 0) trouble(tr('m.silastheme.notZipArchiveNoEnd'))
  const num = buf.readUInt16LE(e + 10), catalogSize = buf.readUInt32LE(e + 12), catalogStart = buf.readUInt32LE(e + 16)
  if (num > MAX_FILES) trouble(tr('m.silastheme.archiveHasMoreThanFiles', { MAX_FILES: String(MAX_FILES) }))
  if (catalogStart + catalogSize > buf.length) trouble(tr('m.silastheme.archiveDirectoryDamaged'))
  const files: ArchiveFile[] = []
  let pp = catalogStart, total = 0
  for (let i = 0; i < num; i++) {
    if (pp + 46 > buf.length || buf.readUInt32LE(pp) !== 0x02014b50) trouble(tr('m.silastheme.archiveDirectoryDamaged'))
    const flags = buf.readUInt16LE(pp + 8), method = buf.readUInt16LE(pp + 10), crc = buf.readUInt32LE(pp + 16), sz = buf.readUInt32LE(pp + 20), once = buf.readUInt32LE(pp + 24)
    const len = buf.readUInt16LE(pp + 28), extra = buf.readUInt16LE(pp + 30), com = buf.readUInt16LE(pp + 32), loc = buf.readUInt32LE(pp + 42)
    const nameText = buf.subarray(pp + 46, pp + 46 + len).toString('utf8')
    pp += 46 + len + extra + com
    if (flags & 1) trouble(tr('m.silastheme.encryptedArchivesNotSupported', { nameText: String(nameText) }))
    if (nameText.endsWith('/')) { if (once !== 0) trouble(tr('m.silastheme.folderContents', { nameText: String(nameText) })); files.push({ nameText, data: Buffer.alloc(0) }); continue }
    if (sz === 0xffffffff || once === 0xffffffff) trouble(tr('m.silastheme.zip64NotSupportedFilesTheme'))
    if (method !== 0 && method !== 8) trouble(tr('m.silastheme.unknownCompressionMethod', { nameText: String(nameText) }))
    const maxVal = nameText === 'theme.json' ? MAX_THEME : /\.(mp4|webm)$/i.test(nameText) ? MAX_VIDEO : MAX_PICTURE
    if (once > maxVal) trouble(tr('m.silastheme.fileTooLargeMb', { nameText: String(nameText), p1: String(Math.round(once / 1048576)) }))
    total += once
    if (total > MAX_TOTAL) trouble(tr('m.silastheme.archiveTooLargeOnceUnpacked'))
    if (loc + 30 > buf.length || buf.readUInt32LE(loc) !== 0x04034b50) trouble(tr('m.silastheme.damagedFileHeader', { nameText: String(nameText) }))
    const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28)
    if (start + sz > buf.length) trouble(tr('m.silastheme.fileTruncated', { nameText: String(nameText) }))
    const raw = buf.subarray(start, start + sz)
    // maxOutputLength is the bomb protection: the size declared in the header could lie, we count by the actual
    let data: Buffer
    try { data = method === 8 ? inflateRawSync(raw, { maxOutputLength: once + 1 }) : Buffer.from(raw) } catch { return trouble(tr('m.silastheme.couldNotUnpack', { nameText: String(nameText) })) }
    if (data.length !== once) trouble(tr('m.silastheme.sizeDoesNotMatchDeclared', { nameText: String(nameText) }))
    if (crc32(data) !== crc) trouble(tr('m.silastheme.checksumMismatch', { nameText: String(nameText) }))
    files.push({ nameText, data })
  }
  return files
}

// ---- media signatures: the extension is a claim, the signature is a fact ----
const startsWith = (bb: Buffer, sig: number[], shift2 = 0) => sig.every((x, i) => bb[shift2 + i] === x)
export function signatureFits(nameText: string, bb: Buffer): boolean {
  const rr = nameText.split('.').pop()!.toLowerCase()
  if (rr === 'jpg' || rr === 'jpeg') return startsWith(bb, [0xff, 0xd8, 0xff])
  if (rr === 'png') return startsWith(bb, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (rr === 'gif') return startsWith(bb, [0x47, 0x49, 0x46, 0x38])
  if (rr === 'webp') return startsWith(bb, [0x52, 0x49, 0x46, 0x46]) && startsWith(bb, [0x57, 0x45, 0x42, 0x50], 8)
  if (rr === 'mp4') return startsWith(bb, [0x66, 0x74, 0x79, 0x70], 4)
  if (rr === 'webm') return startsWith(bb, [0x1a, 0x45, 0xdf, 0xa3])
  return false
}

// What is inside the archive: exactly theme.json and media/<name>. Everything else is a refusal with the list of reasons (all at once, not one by one).
export function checkContent(files: ArchiveFile[]): { theme: unknown; media: Map<string, Buffer> } {
  const reasons: string[] = [], media = new Map<string, Buffer>()
  let themeBuf: Buffer | null = null
  for (const ff of files) {
    if (ff.nameText === 'media/') continue
    if (ff.nameText === 'theme.json') { themeBuf = ff.data; continue }
    const mm = /^media\/([^/\\]+)$/.exec(ff.nameText)
    if (!mm || !MEDIA_NAME.test(mm[1])) { reasons.push(tr('m.silastheme.unexpectedFileOnlyThemeJson', { nameText: String(ff.nameText) })); continue }
    if (!signatureFits(mm[1], ff.data)) { reasons.push(tr('m.silastheme.notWhatClaimsContentsDon', { nameText: String(ff.nameText), p1: String(mm[1].split('.').pop()) })); continue }
    media.set(mm[1], ff.data)
  }
  if (!themeBuf) reasons.push(tr('m.silastheme.thereNoThemeJsonArchive'))
  let theme: unknown = null
  if (themeBuf) { try { theme = renameLegacyKeys(JSON.parse(themeBuf.toString('utf8'))) } catch { reasons.push(tr('m.silastheme.themeJsonNotJson')) } }
  if (reasons.length) throw new FormatError(reasons)
  return { theme, media }
}
