// Сборка лёгкая намеренно: esbuild для main/preload (мгновенно, почти без RAM),
// vite только для UI. Если сборка начнёт жрать память — упрощать, а не докупать железо.
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build as esbuild } from 'esbuild'
import { build as vite } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// @ghostery не бандлим: esbuild тянет его ESM-сборку с import.meta.url, которая в CJS-бандле падает
// (createRequire(undefined)). Через require() Node берёт их commonjs-сборку — работает.
// @walletconnect — ровно та же история, только злее: в бандле сначала ломалось их хранилище
// («…keyvaluestorage.default is not a constructor»), а потом молча вис сетевой слой — connect() не возвращался
// никогда. Эти пакеты изоморфные, и в один файл их сворачивать нельзя. Они лежат в dependencies, поэтому в
// установщик уезжают вместе с приложением.
const общее = { bundle: true, platform: 'node', format: 'cjs', external: ['electron', '@ghostery/*', '@walletconnect/*'], logLevel: 'info' }

// Заводские значения Pro (src/main/pay-config.ts): публичные ключи подписи и адреса Worker'а. Берутся из .env при сборке —
// в коде их нет. Переменная окружения сильнее файла: так проверочная сборка не требует трогать .env хозяина.
// Приватного ключа здесь нет и быть не может: в сборку попадают ТОЛЬКО эти две переменные, остальное содержимое .env не читается.
const изEnv = (имя) => {
  if (process.env[имя] !== undefined) return process.env[имя]
  if (!existsSync('.env')) return ''
  const м = readFileSync('.env', 'utf8').match(new RegExp(`^\\s*${имя}\\s*=\\s*(.*)$`, 'm'))
  return м ? м[1].trim().replace(/^["']|["']$/g, '') : ''
}
// SILAS_WC_PROJECT — ключ проекта WalletConnect. Он ПУБЛИЧНЫЙ по своей природе (лежит в коде любого кошелька и
// любого сайта), секрета в нём нет; берём его оттуда же, откуда остальные заводские значения, чтобы не хранить в коде.
const завод = {
  __SILAS_PRO_PUBKEYS__: JSON.stringify(изEnv('SILAS_PRO_PUBKEYS')),
  __SILAS_PAY_URLS__: JSON.stringify(изEnv('SILAS_PAY_URLS')),
  __SILAS_UPDATE_URL__: JSON.stringify(изEnv('SILAS_UPDATE_URL')),
  __SILAS_WC_PROJECT__: JSON.stringify(изEnv('SILAS_WC_PROJECT')),
}
console.log(`[pro] публичных ключей: ${изEnv('SILAS_PRO_PUBKEYS').split(',').filter((с) => с.trim()).length}, адресов Worker: ${изEnv('SILAS_PAY_URLS').split(',').filter((с) => с.trim()).length}, ключ WalletConnect: ${изEnv('SILAS_WC_PROJECT') ? 'есть' : 'НЕТ'}`)
// Помощник ВПН в репозитории не лежит (качается `npm run vendor` с проверкой sha256). Без него браузер работает,
// но ВПН внутри профиля поднять нечем — молча отпускать такую сборку нельзя, особенно перед выкладкой.
if (!existsSync('vendor/wireproxy.exe')) console.log('[впн] ВНИМАНИЕ: нет vendor/wireproxy.exe — ВПН внутри профиля работать не будет. Исправить: npm run vendor')

await esbuild({ ...общее, define: завод, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.js' })
// preload в sandbox-режиме должен быть одним файлом без require чужих модулей — поэтому bundle.
await esbuild({ ...общее, entryPoints: ['src/preload/ui.ts'], outfile: 'dist/preload/ui.js' })
await esbuild({ ...общее, entryPoints: ['src/preload/page.ts'], outfile: 'dist/preload/page.js' })
await esbuild({ ...общее, entryPoints: ['src/preload/menu.ts'], outfile: 'dist/preload/menu.js' })
await esbuild({ ...общее, entryPoints: ['src/preload/ctx.ts'], outfile: 'dist/preload/ctx.js' })
await esbuild({ ...общее, entryPoints: ['src/preload/find.ts'], outfile: 'dist/preload/find.js' })
await esbuild({ ...общее, entryPoints: ['src/preload/dl.ts'], outfile: 'dist/preload/dl.js' })
await esbuild({ ...общее, entryPoints: ['src/preload/plate.ts'], outfile: 'dist/preload/plate.js' })

// Стартовая страница — статика, просто копируем (vite ниже чистит свой outDir, но он dist/renderer, не трогает этот).
cpSync('src/startpage', 'dist/startpage', { recursive: true })
// Свой ползунок прокрутки: общий код для статических страниц (iife) и Svelte-окон (импорт из shared)
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/polzunok.ts'], outfile: 'dist/startpage/polzunok.js' })
// Словарь надписей для статических страниц: глобальная слово() (общий код с main и Svelte — shared/i18n.ts)
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/i18n-page.ts'], outfile: 'dist/startpage/i18n.js' })
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/podskazka-page.ts'], outfile: 'dist/startpage/podskazka.js' })
await esbuild({ bundle: true, platform: 'browser', format: 'iife', entryPoints: ['src/shared/cookies-parse-page.ts'], outfile: 'dist/startpage/kuki.js' })
// Шрифты и иконка нужны и стартовой странице: она автономна и бандл vite не использует.
cpSync('src/renderer/fonts', 'dist/startpage/fonts', { recursive: true })
cpSync('src/renderer/fonts.css', 'dist/startpage/fonts.css')
if (existsSync('build/icon.png')) cpSync('build/icon.png', 'dist/startpage/icon.png')

await vite({
  root: 'src/renderer',
  base: './',
  plugins: [svelte()],
  // Два входа: index.html (шапка) и menu.html (меню профиля в отдельном view) — общий бандл токенов и шрифтов.
  build: { outDir: '../../dist/renderer', emptyOutDir: true, rollupOptions: { input: { index: resolve('src/renderer/index.html'), menu: resolve('src/renderer/menu.html'), ctx: resolve('src/renderer/ctx.html'), find: resolve('src/renderer/find.html'), dl: resolve('src/renderer/dl.html'), plate: resolve('src/renderer/plate.html') } } },
  logLevel: 'warn',
})
