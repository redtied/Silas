import { readFileSync, existsSync, lstatSync, openSync, readSync, closeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const version = pkg.version
if (lock.version !== version || lock.packages?.['']?.version !== version) throw new Error('package.json and package-lock.json versions do not match')
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + version) throw new Error('Release tag does not match package version')
const setup = JSON.parse(readFileSync('installer/package.json', 'utf8'))
const setupLock = JSON.parse(readFileSync('installer/package-lock.json', 'utf8'))
const tauri = JSON.parse(readFileSync('installer/src-tauri/tauri.conf.json', 'utf8'))
const cargo = readFileSync('installer/src-tauri/Cargo.toml', 'utf8')
const cargoLock = readFileSync('installer/src-tauri/Cargo.lock', 'utf8')
const cargoVersion = cargo.match(/^version = "([^"]+)"/m)?.[1]
const cargoLockVersion = cargoLock.match(/name = "silas-setup"\r?\nversion = "([^"]+)"/)?.[1]
if ([setup.version, setupLock.version, setupLock.packages?.['']?.version, tauri.version, cargoVersion, cargoLockVersion].some(v => v !== version)) throw new Error('Branded installer versions do not match the application')
console.log('Version: ' + version)
if (process.argv[2] === '--version-only') process.exit(0)

const platform = process.argv[2] || (process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux')
const dir = resolve(process.env.SILAS_RELEASE_DIR || 'release')
const names = {
  Windows: [`Silas-${version}-win-x64-setup.exe`, `Silas-${version}-win-x64-portable.exe`],
  macOS: [`Silas-${version}-mac-arm64.dmg`, `Silas-${version}-mac-x64.dmg`],
  Linux: [`Silas-${version}-x86_64.AppImage`, `Silas-${version}-x86_64.AppImage.zsync`, `Silas-${version}-linux-amd64.deb`],
}[platform]
if (!names) throw new Error('Unsupported platform: ' + platform)
for (const name of names) {
  const file = join(dir, name)
  if (!existsSync(file) || !lstatSync(file).isFile() || lstatSync(file).size < 64) throw new Error('Missing/empty release artifact: ' + name)
  const size = lstatSync(file).size
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(128); readSync(fd, head, 0, head.length, 0)
    if (name.endsWith('.exe') && head.subarray(0, 2).toString() !== 'MZ') throw new Error('Invalid Windows executable: ' + name)
    if (name.endsWith('.dmg')) {
      const trailer = Buffer.alloc(4); readSync(fd, trailer, 0, trailer.length, size - 512)
      if (trailer.toString() !== 'koly') throw new Error('Invalid macOS disk image: ' + name)
    }
    if (name.endsWith('.deb') && head.subarray(0, 8).toString() !== '!<arch>\n') throw new Error('Invalid Debian package: ' + name)
    if (name.endsWith('.AppImage') && (head[8] !== 0x41 || head[9] !== 0x49 || head[10] !== 2)) throw new Error('Invalid AppImage: ' + name)
    if (name.endsWith('.zsync')) {
      const z = Buffer.alloc(Math.min(size, 4096)); readSync(fd, z, 0, z.length, 0)
      const header = z.toString('utf8').split(/\r?\n\r?\n/, 1)[0]
      const app = name.slice(0, -6), length = lstatSync(join(dir, app)).size
      if (!header.startsWith('zsync:') || !header.split(/\r?\n/).includes('Length: ' + length) || !header.includes(app)) throw new Error('Invalid zsync sidecar: ' + name)
      const expected = /^SHA-1: ([0-9a-f]{40})$/im.exec(header)?.[1]?.toLowerCase()
      const hash = createHash('sha1'), imagefd = openSync(join(dir, app), 'r'), chunk = Buffer.alloc(1024 * 1024)
      try { for (;;) { const n = readSync(imagefd, chunk, 0, chunk.length, null); if (!n) break; hash.update(chunk.subarray(0, n)) } } finally { closeSync(imagefd) }
      if (!expected || hash.digest('hex') !== expected) throw new Error('zsync checksum differs from AppImage: ' + name)
    }
  } finally { closeSync(fd) }
  console.log(name + ': ' + size + ' bytes')
}
console.log('Release artifact verification passed for ' + platform)
