// The build is light on purpose: esbuild for main/preload (instant, almost no RAM),
// vite only for the UI. If the build starts eating memory: simplify, do not buy more hardware.
import { cpSync, existsSync, readFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { build as esbuild } from 'esbuild'
import { build as vite } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// A fresh QA output can be built without overwriting the owner's working dist.
// The only allowed alternate target is a new, dedicated release-qa directory.
const qaOutput = process.env.SILAS_QA_BUILD_DIR
if (qaOutput && (!/^release-qa[\\/]build-[a-f0-9-]+$/.test(qaOutput) || existsSync(qaOutput))) throw new Error('Invalid or occupied QA build directory')
const out = resolve(qaOutput || 'dist')
const file = (name) => resolve(out, name)

// @ghostery is not bundled: esbuild pulls its ESM build with import.meta.url, which falls in a CJS bundle
// (createRequire(undefined)). Through require() Node takes their commonjs build: it works.
// @walletconnect is exactly the same story, only worse: in the bundle first their storage broke
// ("...keyvaluestorage.default is not a constructor"), and then the network layer silently hung: connect() never returned
// at all. These packages are isomorphic, and they must not be folded into one file. They lie in dependencies, so they
// go into the installer together with the app.
const shared = { bundle: true, platform: 'node', format: 'cjs', external: ['electron', '@ghostery/*', '@walletconnect/*'], logLevel: 'info' }

// Factory Pro values (src/main/pay-config.ts): public signing keys and Worker addresses. Taken from .env at build time:
// they are not in the code. An environment variable beats the file: so a verification build does not require touching the owner's .env.
// There is no private key here and there cannot be: ONLY these two variables go into the build, the rest of the .env content is not read.
const fromEnv = (nameText) => {
  if (process.env[nameText] !== undefined) return process.env[nameText]
  if (!existsSync('.env')) return ''
  const mm = readFileSync('.env', 'utf8').match(new RegExp(`^\\s*${nameText}\\s*=\\s*(.*)$`, 'm'))
  return mm ? mm[1].trim().replace(/^["']|["']$/g, '') : ''
}
// SILAS_WC_PROJECT is the WalletConnect project key. It is PUBLIC by nature (it lies in the code of any wallet and
// any site), there is no secret in it; we take it from the same place as the other factory values, so as not to keep it in code.
const factoryFlag = {
  __SILAS_PRO_PUBKEYS__: JSON.stringify(fromEnv('SILAS_PRO_PUBKEYS')),
  __SILAS_PAY_URLS__: JSON.stringify(fromEnv('SILAS_PAY_URLS')),
  __SILAS_UPDATE_URL__: JSON.stringify(fromEnv('SILAS_UPDATE_URL')),
  __SILAS_WC_PROJECT__: JSON.stringify(fromEnv('SILAS_WC_PROJECT')),
}
console.log(`[pro] public keys: ${fromEnv('SILAS_PRO_PUBKEYS').split(',').filter((ss) => ss.trim()).length}, Worker addresses: ${fromEnv('SILAS_PAY_URLS').split(',').filter((ss) => ss.trim()).length}, WalletConnect key: ${fromEnv('SILAS_WC_PROJECT') ? 'present' : 'MISSING'}`)
// The VPN helper does not lie in the repository (downloaded by `npm run vendor` with a sha256 check). Without it the browser works,
// but there is nothing to bring up a VPN inside a profile: silently releasing such a build is not allowed, especially before publication.
const helpers = process.platform === 'win32' ? ['wireproxy.exe'] : process.platform === 'darwin' ? ['wireproxy-arm64', 'wireproxy-x64'] : ['wireproxy']
if (!helpers.some((nameText) => existsSync('vendor/' + nameText))) console.log('[vpn] WARNING: no VPN helper in vendor/ (' + helpers.join(', ') + '): the VPN inside a profile will not work. Fix: npm run vendor')

await esbuild({ ...shared, define: factoryFlag, entryPoints: ['src/main/index.ts'], outfile: file('main/index.js') })
// Optional public DB-IP data is only included at explicitly requested build time.
// A missing database leaves IP reflection functional. Do not fetch it automatically.
const countryFile = process.env.SILAS_DBIP_COUNTRY_FILE
const geoDir = file('main/geo-data')
const geoName = 'dbip-country-lite-2026-12.mmdb'
// Remove only owned data files from reused build output; no stale optional asset.
for (const name of [geoName,'DB-IP-LICENSE.txt']) rmSync(resolve(geoDir,name),{force:true})
if (countryFile) {
  const data = statSync(countryFile)
  if (!data.isFile() || data.size !== 8412283) throw new Error('Invalid DB-IP Country Lite file size')
  const body = readFileSync(countryFile)
  if (body.length !== 8412283 || createHash('sha256').update(body).digest('hex') !== '83d74f5ddede7aa8a842e4025318f5428e06db969593a9210b92c80b17c09c1d') throw new Error('Invalid DB-IP Country Lite checksum')
  mkdirSync(geoDir,{recursive:true})
  // Copy verified bytes, not a path that could have changed since validation.
  writeFileSync(resolve(geoDir,geoName),body)
  cpSync('docs/DB-IP-LICENSE.txt',resolve(geoDir,'DB-IP-LICENSE.txt'))
}

// preload in sandbox mode must be one file without require of other modules: hence the bundle.
await esbuild({ ...shared, entryPoints: ['src/preload/ui.ts'], outfile: file('preload/ui.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/page.ts'], outfile: file('preload/page.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/privacy-popup.ts'], outfile: file('preload/privacy-popup.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/service-worker.ts'], outfile: file('preload/service-worker.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/menu.ts'], outfile: file('preload/menu.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/ctx.ts'], outfile: file('preload/ctx.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/find.ts'], outfile: file('preload/find.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/dl.ts'], outfile: file('preload/dl.js') })
await esbuild({ ...shared, entryPoints: ['src/preload/plate.ts'], outfile: file('preload/plate.js') })

// The start page is static, we just copy it (vite below cleans its own outDir, but that is dist/renderer, it does not touch this one).
cpSync('src/startpage', file('startpage'), { recursive: true })
// Our own scrollbar: shared code for static pages (iife) and Svelte windows (import from shared)
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/scrollbar.ts'], outfile: file('startpage/scrollbar.js') })
// The caption dictionary for static pages: the global word() (shared code with main and Svelte: shared/i18n.ts)
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/i18n-page.ts'], outfile: file('startpage/i18n.js') })
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/tooltip-page.ts'], outfile: file('startpage/tooltip.js') })
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/cookies-parse-page.ts'], outfile: file('startpage/kuki.js') })
// Fonts and the icon are needed by the start page too: it is standalone and does not use the vite bundle.
cpSync('src/renderer/fonts', file('startpage/fonts'), { recursive: true })
cpSync('src/renderer/fonts.css', file('startpage/fonts.css'))
if (existsSync('build/icon.png')) cpSync('build/icon.png', file('startpage/icon.png'))
if (existsSync('build/icon.ico')) cpSync('build/icon.ico', file('startpage/icon.ico')) // the window takes .ico: it has small frames without stripes (from a PNG the taskbar scales a striped pattern into mush)

await vite({
  root: 'src/renderer',
  base: './',
  plugins: [svelte()],
  // Two entries: index.html (the header) and menu.html (the profile menu in a separate view): a shared bundle of tokens and fonts.
  build: { outDir: file('renderer'), emptyOutDir: true, rollupOptions: { input: { index: resolve('src/renderer/index.html'), menu: resolve('src/renderer/menu.html'), ctx: resolve('src/renderer/ctx.html'), find: resolve('src/renderer/find.html'), dl: resolve('src/renderer/dl.html'), plate: resolve('src/renderer/plate.html') } } },
  logLevel: 'warn',
})
