// Build the upstream Wireproxy tag with a reviewed dependency-only security patch.
// A release must never silently use the older official prebuilt executable.
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, lstatSync, realpathSync, rmSync, readFileSync, copyFileSync, chmodSync, renameSync, constants, openSync, fstatSync, readSync, closeSync } from 'node:fs'
import { join, relative, isAbsolute, sep } from 'node:path'
import { tmpdir } from 'node:os'
import vendorLayout from './vendor-layout.cjs'
const { assertVendorLayout } = vendorLayout

const VERSION = '1.1.3'
const REVISION = '31a9a34498267d7fb8aeff05aba79d929b15eb39'
const GO_VERSION = 'go1.27.5'
const PATCH_SHA = 'e24f6c1dca0865a6314cd11d54858a5476741d12128f7ad96e55325ead8fd7f7'
const MOD_SHA = '5ba108e190ea3a04fc4961b2f90b2f4045fa001eaceb2ec66a3ba59831e9cf07'
const SUM_SHA = '629aa69a0f9c8c2eeb6cbe079420f6919d23b234a9047f08051ef5c578d07b96'
const LICENSE_SHA = '12e05cf70e2876d0cfd1c649e1c0032f82a370b365dcccd7d5a03feee17f2625'
const BUILDS = [
  { platform: 'win32', goos: 'windows', arch: 'amd64', out: 'wireproxy.exe', sha: 'e961836c47b1b1dd06cb9b027c570103bb838226c3d742274668c2951bb300c6' },
  { platform: 'linux', goos: 'linux', arch: 'amd64', out: 'wireproxy', sha: '7187ef17917b2a1bdd96bf3f4eca952f000dd0ca2c78c6c39dc8abbf5392d3ea' },
  { platform: 'darwin', goos: 'darwin', arch: 'amd64', out: 'wireproxy-x64', sha: '88fbd2c651a9b7c49c1db31c3e6da869771ad2c5afcd229ef3c458f318efc8f8' },
  { platform: 'darwin', goos: 'darwin', arch: 'arm64', out: 'wireproxy-arm64', sha: 'ece1c7525ba9cf803dd09111a3792be14fc96c77b888c05afe9fa9daa1690b7d' },
]
const args = new Set(process.argv.slice(2))
for (const a of args) if (!['--all', '--force', '--verify-only'].includes(a)) throw new Error('Unknown vendor option: ' + a)
if (args.has('--force') && args.has('--verify-only')) throw new Error('Conflicting vendor options')
const wanted = args.has('--all') ? BUILDS : BUILDS.filter(b => b.platform === process.platform)
if (!wanted.length) throw new Error('No supported Wireproxy target for this platform')
const root = realpathSync(join(import.meta.dirname, '..'))
const vendor = join(root, 'vendor')
mkdirSync(vendor, { recursive: true })
if (lstatSync(vendor).isSymbolicLink() || realpathSync(vendor) !== vendor) throw new Error('Unexpected vendor directory')
const wantedNames = wanted.map(b => b.out)
assertVendorLayout(vendor, wantedNames, { allowMissing: !args.has('--verify-only') })
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const valid = (file, expected) => {
  let fd
  try {
    const before = lstatSync(file)
    if (!before.isFile() || before.isSymbolicLink()) return false
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    const opened = fstatSync(fd)
    if (!opened.isFile() || before.ino !== opened.ino || before.dev !== opened.dev || opened.size > 32 * 1024 * 1024) return false
    const hash = createHash('sha256'), chunk = Buffer.allocUnsafe(64 * 1024)
    let total = 0
    while (total <= opened.size) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, opened.size + 1 - total), total)
      if (!n) break
      hash.update(chunk.subarray(0, n)); total += n
    }
    return total === opened.size && hash.digest('hex') === expected
  } catch { return false } finally { if (fd !== undefined) closeSync(fd) }
}
const licenseFile = join(vendor, 'wireproxy-LICENSE.txt')
const verified = () => valid(licenseFile, LICENSE_SHA) && wanted.every(b => valid(join(vendor, b.out), b.sha))
if (verified() && !args.has('--force')) { console.log('Verified Wireproxy security build and upstream license for:', wanted.map(b => b.platform + '/' + b.arch).join(', ')); process.exit(0) }
if (args.has('--verify-only')) throw new Error('Missing or unverified Wireproxy security build. Run npm run vendor with Go 1.27.5, or use verified Linux CI build artifacts.')
const patch = Buffer.from(readFileSync(join(import.meta.dirname, 'wireproxy-deps.patch'), 'utf8').replace(/\r\n/g, '\n'), 'utf8')
if (sha(patch) !== PATCH_SHA) throw new Error('Wireproxy dependency patch checksum mismatch')
const base = realpathSync(tmpdir())
const scratch = mkdtempSync(join(base, 'silas-wireproxy-build-'))
const rel = relative(base, realpathSync(scratch))
if (isAbsolute(rel) || rel.includes(sep) || !rel.startsWith('silas-wireproxy-build-')) throw new Error('Unsafe helper build path')
const src = join(scratch, 'source')
const env = { ...process.env, GOTOOLCHAIN: 'local', GOENV: 'off', GOWORK: 'off', GOFLAGS: '-modcacherw', CGO_ENABLED: '0', GOAMD64: 'v1', GOARM64: 'v8.0', GOPROXY: 'https://proxy.golang.org', GOSUMDB: 'sum.golang.org', GOPRIVATE: '', GONOPROXY: '', GONOSUMDB: '', GOPATH: join(scratch, 'gopath'), GOMODCACHE: join(scratch, 'modcache'), GOCACHE: join(scratch, 'cache') }
delete env.GOOS; delete env.GOARCH
const run = (exe, argv, cwd = scratch, extra = {}) => execFileSync(exe, argv, { cwd, env: { ...env, ...extra }, stdio: 'inherit' })
const out = (exe, argv, cwd = scratch) => execFileSync(exe, argv, { cwd, env, encoding: 'utf8' }).trim()
const checkSource = () => {
  if (!valid(join(src, 'go.mod'), MOD_SHA) || !valid(join(src, 'go.sum'), SUM_SHA) || !valid(join(src, 'LICENSE'), LICENSE_SHA)) throw new Error('Wireproxy source or dependency lock checksum mismatch')
  const changed = out('git', ['status', '--porcelain', '--untracked-files=all'], src).split(/\r?\n/).map(x => x.trim())
  if (changed.length !== 2 || !changed.includes('M go.mod') || !changed.includes('M go.sum')) throw new Error('Unexpected Wireproxy source changes')
}
const publish = (source, target, expected, executable = false) => {
  if (!valid(source, expected)) throw new Error('Unverified Wireproxy output')
  const temp = join(vendor, '.wireproxy-' + randomUUID() + '.tmp')
  try {
    copyFileSync(source, temp)
    if (!valid(temp, expected)) throw new Error('Copied Wireproxy checksum mismatch')
    if (executable && process.platform !== 'win32') chmodSync(temp, 0o755)
    renameSync(temp, target)
  } finally { rmSync(temp, { force: true }) }
}
try {
  if (out('go', ['env', 'GOVERSION']) !== GO_VERSION) throw new Error('Go 1.27.5 is required. Use the official verified toolchain; Linux CI is the reference builder.')
  run('git', ['-c', 'core.autocrlf=false', 'clone', '--depth', '1', '--branch', 'v' + VERSION, 'https://github.com/windtf/wireproxy.git', src])
  if (out('git', ['rev-parse', 'HEAD'], src) !== REVISION) throw new Error('Wireproxy upstream revision mismatch')
  const patchPath = join(scratch, 'deps.patch'); writeFileSync(patchPath, patch, { flag: 'wx' })
  run('git', ['apply', '--check', patchPath], src); run('git', ['apply', patchPath], src); checkSource()
  run('go', ['mod', 'download'], src); run('go', ['mod', 'verify'], src); checkSource()
  run('go', ['test', './...'], src); checkSource()
  const built = []
  for (const b of wanted) {
    const output = join(scratch, b.out)
    run('go', ['build', '-trimpath', '-ldflags=-s -w -X main.version=' + VERSION + ' -X main.arch=' + b.arch, '-o', output, './cmd/wireproxy'], src, { GOOS: b.goos, GOARCH: b.arch })
    checkSource()
    if (!valid(output, b.sha)) throw new Error('Wireproxy build checksum mismatch for ' + b.platform + '/' + b.arch + '; use the verified Linux CI artifact rather than publishing an unreviewed binary.')
    built.push({ b, output })
  }
  // Validate ALL requested outputs before replacing any installed helper.
  for (const { b, output } of built) publish(output, join(vendor, b.out), b.sha, true)
  publish(join(src, 'LICENSE'), licenseFile, LICENSE_SHA)
  assertVendorLayout(vendor, wantedNames)
  if (!verified()) throw new Error('Final Wireproxy verification failed')
  console.log('Wireproxy security build verified:', wanted.map(b=>b.out).join(', '))
} finally {
  const r = relative(base, realpathSync(scratch))
  if (r !== rel || isAbsolute(r) || r.includes(sep) || !r.startsWith('silas-wireproxy-build-')) throw new Error('Unsafe helper cleanup path')
  rmSync(scratch, { recursive: true, force: true })
}
