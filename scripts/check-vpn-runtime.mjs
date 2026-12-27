import { build } from 'esbuild'
import { mkdtempSync, rmSync, realpathSync, copyFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, isAbsolute, sep } from 'node:path'
import { spawn } from 'node:child_process'
import electron from 'electron'

const base = realpathSync(tmpdir())
const scratch = mkdtempSync(join(base, 'silas-vpn-check-'))
const rel = relative(base, realpathSync(scratch))
if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !rel.startsWith('silas-vpn-check-')) throw new Error('Invalid test directory')
try {
  const helper = process.platform === 'win32' ? 'wireproxy.exe' : process.platform === 'darwin' ? 'wireproxy-' + process.arch : 'wireproxy'
  const source = resolve('vendor', helper)
  if (!existsSync(source)) throw new Error('Bundled Wireproxy missing: run npm run vendor')
  mkdirSync(join(scratch, 'vendor'))
  copyFileSync(source, join(scratch, 'vendor', helper))
  const file = join(scratch, 'vpn-runtime.cjs')
  await build({ entryPoints: [resolve('scripts/check-vpn-runtime.ts')], outfile: file, bundle: true, platform: 'node', format: 'cjs', external: ['electron'] })
  const code = await new Promise((ok, no) => {
    const proc = spawn(electron, [file, join(scratch, 'data')], { stdio: 'inherit', windowsHide: true })
    const timer = setTimeout(() => { proc.kill(); no(new Error('VPN runtime timed out')) }, 100000)
    proc.once('error', (err) => { clearTimeout(timer); no(err) })
    proc.once('exit', (status) => { clearTimeout(timer); ok(status ?? 1) })
  })
  if (code !== 0) throw new Error('VPN runtime failed, exit ' + code)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
