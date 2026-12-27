
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, existsSync } from 'node:fs'
import { tmpdir, freemem } from 'node:os'
import { join, relative, isAbsolute, sep, resolve } from 'node:path'
import electron from 'electron'

const free = () => Math.round(freemem() / 1048576)
const base = realpathSync(tmpdir())
const scratch = mkdtempSync(join(base, 'silas-functional-qa-'))
const rel = relative(base, realpathSync(scratch))
if (isAbsolute(rel) || rel.includes(sep) || !rel.startsWith('silas-functional-qa-')) throw Error('Invalid QA scratch path')
const env = { ...process.env, TMP: scratch, TEMP: scratch, TMPDIR: scratch }
delete env.ELECTRON_RUN_AS_NODE
const results = []
let proc, exited = true
async function run(name, exe, args) {
  if (free() < 750) { results.push({ name, result: 'skipped: free RAM below 750 MiB' }); return }
  let stopped = false, why = ''
  proc = spawn(exe, args, { stdio: 'inherit', env, windowsHide: true, detached: process.platform !== 'win32' })
  exited = false
  const stop = reason => {
    if (exited || stopped || !proc.pid) return
    stopped = true; why = reason
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else try { process.kill(-proc.pid, 'SIGTERM') } catch {}
  }
  const guard = setInterval(() => { if (free() < 480) stop('RAM guard') }, 500)
  const timer = setTimeout(() => stop('timeout'), 95000)
  try {
    const code = await new Promise((ok, no) => {
      proc.once('error', no)
      proc.once('exit', c => { exited = true; ok(c) })
    })
    results.push({ name, result: stopped ? 'stopped: ' + why : code === 0 ? 'passed' : 'failed', code, freeMiB: free() })
  } finally { clearInterval(guard); clearTimeout(timer) }
}
try {
  // Existing component fixtures have their own synthetic data. Never copy a real profile or use a public proxy.
  if (process.platform === 'win32') {
    await run('features', process.execPath, [resolve('scripts/features-check.mjs')])
    await run('tab-restore', process.execPath, [resolve('scripts/tab-restore-check.mjs')])
  }
  for (const name of ['backup-restore-runtime']) {
    if (free() < 750) { results.push({ name, result: 'skipped: free RAM below 750 MiB' }); continue }
    const file = join(scratch, name + '.cjs')
    await build({ entryPoints: [resolve('scripts/check-' + name + '.ts')], outfile: file, bundle: true, platform: 'node', format: 'cjs', external: ['electron'] })
    await run(name, electron, [file, '--user-data-dir=' + scratch])
  }
  console.log('FUNCTIONAL_QA ' + JSON.stringify(results))
  if (results.some(x => x.result === 'failed')) process.exitCode = 1
} finally {
  if (exited && existsSync(scratch)) {
    const full = realpathSync(scratch)
    if (relative(base, full) === rel && !isAbsolute(rel) && !rel.includes(sep)) rmSync(full, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
  }
}
