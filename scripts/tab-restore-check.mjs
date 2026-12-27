import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'

const scratch = mkdtempSync(join(tmpdir(), 'silas-tab-restore-'))
const require = createRequire(import.meta.url)
await build({
  entryPoints: ['src/main/tabs.ts'], outfile: join(scratch, 'tabs.cjs'),
  bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
  plugins: [{
    name: 'runtime-dependencies',
    setup(builder) {
      builder.onResolve({ filter: /^(@ghostery\/|tldts-experimental)/ }, (args) => ({ path: require.resolve(args.path), external: true }))
    },
  }],
})
writeFileSync(join(scratch, 'main.cjs'), `
const { app } = require('electron')
const { Tabs } = require('./tabs.cjs')
const assert = require('node:assert/strict')
app.setPath('userData', __dirname)
app.whenReady().then(() => {
  const entries = []
  let selected = 0
  const tabs = {
    list: entries,
    sess: { profileTabsList: () => ({ urls: ['https://example.test/a', 'https://example.test/b'], active: 1 }) },
    create: (_url, profileId) => { const id = entries.length + 1; entries.push({ id, profileId }); return id },
    select: id => { selected = id },
    notify: () => {},
  }
  Tabs.prototype.restoreProfile.call(tabs, 12)
  assert.equal(entries.length, 2)
  assert.equal(selected, 2)
  Tabs.prototype.restoreProfile.call(tabs, 12)
  assert.equal(entries.length, 2)
  assert.equal(selected, 2)
  console.log('PASS: repeated restore keeps two tabs and the selected tab')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
`)
const app = spawn(resolve('node_modules/electron/dist/electron.exe'), [join(scratch, 'main.cjs')], { stdio: 'inherit' })
app.on('exit', code => { process.exitCode = code ?? 1 })
