// Run isolated real-Electron privacy checks without opening the user's profiles.
import { build } from 'esbuild'
import { mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, isAbsolute, sep } from 'node:path'
import { spawn } from 'node:child_process'
import electron from 'electron'
const base = realpathSync(tmpdir())
const scratch = mkdtempSync(join(base, 'silas-privacy-check-'))
const rel = relative(base, realpathSync(scratch))
if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !rel.startsWith('silas-privacy-check-')) throw new Error('Invalid test directory')
try {
  await build({ entryPoints: [resolve('src/preload/service-worker.ts')], outfile: join(scratch, 'service-worker.js'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'warning' })
  await build({ stdin: { contents: "import { restrictPageUaMetadata } from './src/preload/privacy-ua'; restrictPageUaMetadata(); import { restrictDocumentReferrer } from './src/preload/privacy-referrer'; restrictDocumentReferrer()", resolveDir: resolve('.'), sourcefile: 'privacy-page-qa-preload.ts' }, outfile: join(scratch, 'privacy-page.js'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'warning' })
  for (const name of ['profile-runtime', 'profile-data-runtime', 'permission-runtime', 'site-isolation-runtime', 'privacy-policy-runtime', 'strict-isolation-runtime', 'shared-worker-native', 'wallet-store-runtime', 'network-privacy', 'socks-dns-rtc', 'backup-restore-runtime']) {
    const file = join(scratch, name + '.cjs')
    await build({ entryPoints: [resolve('scripts/check-' + name + '.ts')], outfile: file, bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'warning' })
    const code = await new Promise((ok, no) => {
      const proc = spawn(electron, [file], { stdio: 'inherit', windowsHide: true })
      const timer = setTimeout(() => { proc.kill(); no(new Error(name + ' timed out')) }, 120_000)
      proc.once('error', (err) => { clearTimeout(timer); no(err) })
      proc.once('exit', (status) => { clearTimeout(timer); ok(status ?? 1) })
    })
    if (code !== 0) throw new Error(name + ' failed, exit ' + code)
  }
  console.log('PASS isolated Electron profile, network and backup recovery checks')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
