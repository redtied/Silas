// The build is light on purpose: esbuild for main/preload (instant, almost no RAM),
// vite only for the UI. If the build starts eating memory: simplify, do not buy more hardware.
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build as esbuild } from 'esbuild'
import { build as vite } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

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

await esbuild({ ...shared, define: factoryFlag, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.js' })
// preload in sandbox mode must be one file without require of other modules: hence the bundle.
await esbuild({ ...shared, entryPoints: ['src/preload/ui.ts'], outfile: 'dist/preload/ui.js' })
await esbuild({ ...shared, entryPoints: ['src/preload/page.ts'], outfile: 'dist/preload/page.js' })
await esbuild({ ...shared, entryPoints: ['src/preload/menu.ts'], outfile: 'dist/preload/menu.js' })
await esbuild({ ...shared, entryPoints: ['src/preload/ctx.ts'], outfile: 'dist/preload/ctx.js' })
await esbuild({ ...shared, entryPoints: ['src/preload/find.ts'], outfile: 'dist/preload/find.js' })
await esbuild({ ...shared, entryPoints: ['src/preload/dl.ts'], outfile: 'dist/preload/dl.js' })
await esbuild({ ...shared, entryPoints: ['src/preload/plate.ts'], outfile: 'dist/preload/plate.js' })

// The start page is static, we just copy it (vite below cleans its own outDir, but that is dist/renderer, it does not touch this one).
cpSync('src/startpage', 'dist/startpage', { recursive: true })
// Our own scrollbar: shared code for static pages (iife) and Svelte windows (import from shared)
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/scrollbar.ts'], outfile: 'dist/startpage/scrollbar.js' })
// The caption dictionary for static pages: the global word() (shared code with main and Svelte: shared/i18n.ts)
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/i18n-page.ts'], outfile: 'dist/startpage/i18n.js' })
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/tooltip-page.ts'], outfile: 'dist/startpage/tooltip.js' })
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/cookies-parse-page.ts'], outfile: 'dist/startpage/kuki.js' })
// Fonts and the icon are needed by the start page too: it is standalone and does not use the vite bundle.
cpSync('src/renderer/fonts', 'dist/startpage/fonts', { recursive: true })
cpSync('src/renderer/fonts.css', 'dist/startpage/fonts.css')
if (existsSync('build/icon.png')) cpSync('build/icon.png', 'dist/startpage/icon.png')
if (existsSync('build/icon.ico')) cpSync('build/icon.ico', 'dist/startpage/icon.ico') // the window takes .ico: it has small frames without stripes (from a PNG the taskbar scales a striped pattern into mush)

await vite({
  root: 'src/renderer',
  base: './',
  plugins: [svelte()],
  // Two entries: index.html (the header) and menu.html (the profile menu in a separate view): a shared bundle of tokens and fonts.
  build: { outDir: '../../dist/renderer', emptyOutDir: true, rollupOptions: { input: { index: resolve('src/renderer/index.html'), menu: resolve('src/renderer/menu.html'), ctx: resolve('src/renderer/ctx.html'), find: resolve('src/renderer/find.html'), dl: resolve('src/renderer/dl.html'), plate: resolve('src/renderer/plate.html') } } },
  logLevel: 'warn',
})
