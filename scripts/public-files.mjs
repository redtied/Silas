import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { resolve, relative, isAbsolute, sep } from 'node:path'

const prefixes = ['src/', 'worker/src/', 'tests/', 'assets/', 'docs/themes/', 'themes/', '.github/workflows/', '.github/ISSUE_TEMPLATE/']
const exact = new Set([
  'README.md', 'PRIVACY.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'LICENSE',
  'package.json', 'package-lock.json', 'tsconfig.json', 'electron-builder.yml', '.gitignore', '.env.example',
  'worker/schema.sql', 'worker/wrangler.toml', 'worker/package.json', 'worker/package-lock.json', 'worker/tsconfig.json', 'worker/.dev.vars.example',
  'scripts/build.mjs', 'scripts/start-encrypted.mjs', 'scripts/icon.js', 'scripts/icon.html', 'scripts/dmg-art.js', 'scripts/after-pack.cjs',
  'scripts/vendor-wireproxy.mjs', 'scripts/wireproxy-deps.patch', 'scripts/check-languages.mjs', 'scripts/check-pages.mjs', 'scripts/test.mjs',
  'scripts/appimage-update.mjs', 'scripts/verify-release.mjs', 'scripts/check-windows-setup.ps1', 'scripts/check-windows-portable.mjs', 'scripts/check-windows-installed.mjs', 'scripts/check-linux-smoke.mjs', 'scripts/check-mac-images.sh', 'scripts/check-mac-smoke.sh', 'scripts/check-privacy-runtime.mjs', 'scripts/check-cookie-encryption.mjs', 'scripts/check-profile-runtime.ts', 'scripts/check-profile-data-runtime.ts', 'scripts/check-permission-runtime.ts', 'scripts/check-site-isolation-runtime.ts', 'scripts/check-wallet-store-runtime.ts', 'scripts/check-privacy-policy-runtime.ts', 'scripts/check-strict-isolation-runtime.ts', 'scripts/check-network-privacy.ts', 'scripts/check-socks-dns-rtc.ts', 'scripts/check-public-stun.mjs', 'scripts/check-public-stun-runtime.ts', 'scripts/check-vpn-runtime.mjs', 'scripts/check-vpn-runtime.ts', 'scripts/check-backup-restore-runtime.ts', 'scripts/pro-keygen.mjs', 'scripts/pro-sign.mjs',
  'scripts/pro-issue.mjs', 'scripts/leak-check.mjs', 'scripts/publish-branch.mjs', 'scripts/public-files.mjs',
  'scripts/check-packaged-content.mjs', 'scripts/check-source-build.mjs', 'scripts/check-renderer-navigation.mjs', 'scripts/check-renderer-navigation-preload.ts', 'scripts/check-renderer-navigation-runtime.ts', 'scripts/check-settings-ui.mjs', 'scripts/check-settings-ui-preload.ts', 'scripts/check-settings-ui-runtime.ts', 'scripts/check-functional-runtime.mjs', 'scripts/features-check.mjs', 'scripts/tab-restore-check.mjs', 'scripts/check-release-migration-runtime.mjs',
  'scripts/check-performance.mjs', 'scripts/check-window-lifetime-runtime.mjs', 'scripts/check-window-lifetime-runtime.ts', 'scripts/check-shared-worker-native.ts', 'scripts/page-theme-check.mjs', 'scripts/http-error-check.mjs', 'scripts/worker-privacy-actual.mjs', 'scripts/real-socks-acceptance.mjs',
  'build/icon.png', 'build/icon.ico', 'build/dmg-background.png', 'build/Install.txt', 'docs/demo.gif',
  'docs/DB-IP-LICENSE.txt', 'docs/IP-DIAGNOSTIC.md', 'scripts/check-http-error-visual-runtime.ts',
  'scripts/vendor-layout.cjs', 'scripts/vendor-layout.test.cjs',
  'installer/.gitignore', 'installer/build-setup.ps1', 'installer/make-payload.ps1', 'installer/embed-payload.ps1', 'installer/package.json', 'installer/package-lock.json',
  'installer/src-tauri/Cargo.toml', 'installer/src-tauri/Cargo.lock', 'installer/src-tauri/build.rs', 'installer/src-tauri/tauri.conf.json',
  'installer/src-tauri/capabilities/default.json', 'installer/src-tauri/src/main.rs', 'installer/src-tauri/src/safe_install.rs', 'installer/src-tauri/src/uninstall.ps1',
  'installer/ui/index.html', 'installer/ui/style.css', 'installer/ui/app.js', 'installer/ui/hero.jpg', 'installer/ui/logo.png',
  'installer/src-tauri/icons/icon.ico', 'installer/src-tauri/icons/icon.png',
  'installer/ui/fonts/Onest-400-cyrillic.woff2', 'installer/ui/fonts/Onest-400-latin.woff2', 'installer/ui/fonts/Onest-500-cyrillic.woff2', 'installer/ui/fonts/Onest-500-latin.woff2', 'installer/ui/fonts/Onest-600-cyrillic.woff2', 'installer/ui/fonts/Onest-600-latin.woff2', 'installer/ui/fonts/Unbounded-600-cyrillic.woff2', 'installer/ui/fonts/Unbounded-600-latin.woff2',
  'installer/ui/fonts/Onest-OFL.txt', 'installer/ui/fonts/Unbounded-OFL.txt',
])
export const isPublicPath = name => {
  if (!name || name.includes('\\') || name.split('/').includes('..') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) return false
  if (/(^|\/)(?:\.env[^/]*|\.dev\.vars[^/]*|node_modules|\.git|\.wrangler|\.claude|dist)(?:\/|$)/i.test(name)
      && name !== '.env.example' && name !== 'worker/.dev.vars.example') return false
  if (/^release[^/]*\//i.test(name)) return false
  if (/^(?:design\/|docs\/checks\/|tools\/)|(?:^|\/)(?:CLAUDE\.md|ROADMAP\.md|RELEASE-AUDIT\.md|vydacha-zhurnal\.jsonl)$/i.test(name)) return false
  return exact.has(name) || prefixes.some(p => name.startsWith(p))
}
export const git = (...args) => execFileSync(process.env.GIT_EXE || 'git', args, { encoding: 'utf8' })
export function listWorkingPublicFiles() {
  const root = resolve(git('rev-parse', '--show-toplevel').trim())
  if (resolve(process.cwd()).toLowerCase() !== root.toLowerCase()) throw new Error('Run from the repository root')
  const names = [...new Set(git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean))]
  return names.filter(isPublicPath).filter(name => {
    const file = resolve(root, name)
    const rel = relative(root, file)
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error('File escapes repository: ' + name)
    if (!existsSync(file)) return false
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Unexpected non-regular file: ' + name)
    return true
  }).sort()
}
