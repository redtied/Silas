// Put into vendor/ the VPN helper: wireproxy (the windtf/wireproxy project, Go, MIT).
//
// WHY A SCRIPT AND NOT A FILE IN THE REPOSITORY. Ten megabytes of someone else's executable lying in the repository
// of a privacy browser is exactly what a user must not take on trust. So the repository holds
// only the address and a checksum: the file is downloaded from the official release and VERIFIED by sha256 before it
// gets into the build. If it does not match, we unpack nothing and honestly say so.
//
// Which binaries: the ones for the system this runs on (a macOS machine fetches both Intel and Apple Silicon, because one dmg per architecture is built there).
// `--all` fetches every platform (useful for a manual check). Names in vendor/ match what src/main/vpn.ts looks for.
//
// Run: npm run vendor   (once after cloning; in a built app the helper is already inside)
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, existsSync, rmSync, readFileSync, copyFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// The version and sums are fixed on purpose: "the latest release" would mean something different goes into the build every time.
const VERSION_UPPER = 'v1.1.3'
const BUILDS = [
  { platform: 'win32', file: 'wireproxy_windows_amd64.tar.gz', inside: 'wireproxy.exe', out: 'wireproxy.exe', sha256: 'bce041ea9fe0f8a3351301dcbe29cdf6a523bb25cf9c62f17ebb5699a8051d0f' },
  { platform: 'linux', file: 'wireproxy_linux_amd64.tar.gz', inside: 'wireproxy', out: 'wireproxy', sha256: 'e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c' },
  { platform: 'darwin', file: 'wireproxy_darwin_amd64.tar.gz', inside: 'wireproxy', out: 'wireproxy-x64', sha256: '5d89742a0f381d9508d3ad828a0d300dceee24fa49015427eaff42a23f7a50bd' },
  { platform: 'darwin', file: 'wireproxy_darwin_arm64.tar.gz', inside: 'wireproxy', out: 'wireproxy-arm64', sha256: '28d34342c48c309b628d9c06ab4efc05b82fba49821f360605c02139c02547a5' },
]

const root = join(import.meta.dirname, '..')
const wanted = process.argv.includes('--all') ? BUILDS : BUILDS.filter((b) => b.platform === process.platform)
if (!wanted.length) { console.log('no helper build for this platform:', process.platform); process.exit(0) }
mkdirSync(join(root, 'vendor'), { recursive: true })

let failed = false
for (const b of wanted) {
  const target = join(root, 'vendor', b.out)
  if (existsSync(target) && !process.argv.includes('--force')) { console.log('the helper is already in place:', target, '(re-download: npm run vendor -- --force)'); continue }
  const temp = join(tmpdir(), 'silas-wireproxy-' + Date.now() + '-' + b.out)
  mkdirSync(temp, { recursive: true })
  try {
    const address = `https://github.com/windtf/wireproxy/releases/download/${VERSION_UPPER}/${b.file}`
    console.log('downloading', address)
    const reply = await fetch(address, { redirect: 'follow' })
    if (!reply.ok) throw new Error(`the server answered ${reply.status}`)
    const bytes = Buffer.from(await reply.arrayBuffer())
    const sum = createHash('sha256').update(bytes).digest('hex')
    if (sum !== b.sha256) throw new Error(`the checksum did not match:\n  expected ${b.sha256}\n  got ${sum}`)
    console.log(`downloaded ${bytes.length} bytes, sha256 matches`)
    const archive = join(temp, b.file)
    writeFileSync(archive, bytes)
    // tar is in Windows 10/11, macOS and Linux out of the box: we do not pull in a package for one unpacking
    execFileSync('tar', ['-xzf', archive, '-C', temp], { stdio: 'ignore' })
    const unpacked = join(temp, b.inside)
    if (!existsSync(unpacked)) throw new Error(`there is no ${b.inside} in the archive`)
    copyFileSync(unpacked, target)
    if (process.platform !== 'win32') chmodSync(target, 0o755)
    console.log('done:', target, `(${readFileSync(target).length} bytes)`)
  } catch (e) {
    console.error('\nfailed:', e instanceof Error ? e.message : e)
    console.error('Without the helper the VPN inside a profile will not work: everything else will.')
    failed = true
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
if (failed) process.exitCode = 1
