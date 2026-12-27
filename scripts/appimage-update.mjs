import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, writeSync, fsyncSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const dir = resolve(process.env.SILAS_RELEASE_DIR || 'release')
const name = `Silas-${version}-x86_64.AppImage`
const file = join(dir, name)
const update = 'gh-releases-zsync|redtied|Silas|latest|Silas-*-x86_64.AppImage.zsync'
if (process.platform !== 'linux') throw new Error('AppImage update metadata must be generated on Linux')
if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error('Missing AppImage: ' + name)

// Write only to the existing reserved ELF section; never resize the executable or move its squashfs.
const table = execFileSync('readelf', ['-W', '-S', file], { encoding: 'utf8' })
const match = /^\s*\[\s*\d+\]\s+\.upd_info\s+PROGBITS\s+[0-9a-f]+\s+([0-9a-f]+)\s+([0-9a-f]+)\s+/im.exec(table)
if (!match) throw new Error('The AppImage runtime has no reserved .upd_info section')
const offset = Number.parseInt(match[1], 16), size = Number.parseInt(match[2], 16)
const bytes = Buffer.from(update, 'utf8')
if (!Number.isSafeInteger(offset) || offset < 64 || size <= bytes.length || size > 4096 || offset + size > 32 * 1024 * 1024) throw new Error('Unexpected .upd_info bounds')
const fd = openSync(file, 'r+')
try {
  const magic = Buffer.alloc(16)
  if (readSync(fd, magic, 0, magic.length, 0) !== magic.length || magic.subarray(0, 4).compare(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) !== 0 || magic[8] !== 0x41 || magic[9] !== 0x49 || magic[10] !== 2) throw new Error('Not a type 2 AppImage')
  if (offset + size > fstatSync(fd).size) throw new Error('Update section lies outside the file')
  const original = Buffer.alloc(size)
  if (readSync(fd, original, 0, size, offset) !== size) throw new Error('Unable to read update section')
  const desired = Buffer.alloc(size)
  bytes.copy(desired)
  if (!original.every(b => b === 0) && !original.equals(desired)) throw new Error('Refusing to overwrite an existing different update source')
  if (!original.equals(desired)) {
    if (writeSync(fd, desired, 0, size, offset) !== size) throw new Error('Short update section write')
    fsyncSync(fd)
  }
  const check = Buffer.alloc(size)
  readSync(fd, check, 0, size, offset)
  if (!check.equals(desired)) throw new Error('Update metadata did not verify')
} finally { closeSync(fd) }

// The sidecar must describe the final bytes, after metadata is embedded.
const url = `https://github.com/redtied/Silas/releases/download/v${version}/${name}`
execFileSync('zsyncmake', ['-u', url, '-o', file + '.zsync', file], { stdio: 'inherit' })
console.log('AppImage update metadata and sidecar generated: ' + basename(file + '.zsync'))
