// Runs the unit tests in tests/*.test.ts without extra dependencies: each test file is bundled by esbuild
// (the same bundler the app build uses) and then executed by Node's built-in test runner.
// Why bundle: the sources use extension-less imports and TypeScript, which plain `node --test` can't load.
import { build } from 'esbuild'
import { readdirSync, mkdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const out = join(root, '.test-build')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const files = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.ts'))
if (!files.length) { console.error('no tests found'); process.exit(1) }
await Promise.all(files.map((f) => build({
  entryPoints: [join(root, 'tests', f)], outfile: join(out, f.replace(/\.ts$/, '.cjs')),
  bundle: true, platform: 'node', format: 'cjs', logLevel: 'error',
  // Main-process modules import 'electron'; under plain Node they get a tiny stand-in (tests/stubs/electron.ts)
  alias: { electron: join(root, 'tests', 'stubs', 'electron.ts'), '@walletconnect/sign-client': join(root, 'tests', 'stubs', 'walletconnect.ts') },
  // Sources contain a few `declare const` build-time constants; tests don't need them
  define: { __SILAS_WC_PROJECT__: '""' },
})))
// Newer Node treats a directory argument as a module path, so the built files are listed explicitly
const built = files.map((f) => join(out, f.replace(/.ts$/, '.cjs')))
const r = spawnSync(process.execPath, ['--test', ...built], { stdio: 'inherit' })
rmSync(out, { recursive: true, force: true })
process.exit(r.status ?? 1)
