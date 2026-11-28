// Положить в vendor/ помощника для ВПН — wireproxy (проект windtf/wireproxy, Go, MIT).
//
// ПОЧЕМУ СКРИПТ, А НЕ ФАЙЛ В РЕПОЗИТОРИИ. Десять мегабайт чужого исполняемого файла, лежащие в репозитории
// браузера для приватности, — это ровно то, чему человек не должен верить на слово. Поэтому в репозитории лежит
// только адрес и контрольная сумма: файл скачивается с официального релиза и СВЕРЯЕТСЯ по sha256 перед тем, как
// попасть в сборку. Не сошлось — ничего не распаковываем и честно говорим об этом.
//
// Запуск: npm run vendor   (один раз после клонирования; в собранном приложении помощник уже внутри)
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, existsSync, rmSync, readFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// Версия и сумма зафиксированы нарочно: «последний релиз» означал бы, что в сборку каждый раз едет что-то другое.
const ВЕРСИЯ = 'v1.1.3'
const ФАЙЛ = 'wireproxy_windows_amd64.tar.gz'
const АДРЕС = `https://github.com/windtf/wireproxy/releases/download/${ВЕРСИЯ}/${ФАЙЛ}`
const SHA256 = 'bce041ea9fe0f8a3351301dcbe29cdf6a523bb25cf9c62f17ebb5699a8051d0f'

const корень = join(import.meta.dirname, '..')
const цель = join(корень, 'vendor', 'wireproxy.exe')

if (existsSync(цель) && !process.argv.includes('--force')) {
  console.log('помощник уже на месте:', цель, '(перекачать — npm run vendor -- --force)')
  process.exit(0)
}

const врем = join(tmpdir(), 'silas-wireproxy-' + Date.now())
mkdirSync(врем, { recursive: true })
try {
  console.log('качаю', АДРЕС)
  const ответ = await fetch(АДРЕС, { redirect: 'follow' })
  if (!ответ.ok) throw new Error(`сервер ответил ${ответ.status}`)
  const байты = Buffer.from(await ответ.arrayBuffer())
  const сумма = createHash('sha256').update(байты).digest('hex')
  if (сумма !== SHA256) throw new Error(`контрольная сумма не сошлась:\n  ожидали ${SHA256}\n  получили ${сумма}`)
  console.log(`скачано ${байты.length} байт, sha256 сошлась`)

  const архив = join(врем, ФАЙЛ)
  writeFileSync(архив, байты)
  // tar есть в Windows 10/11, macOS и Linux из коробки — ради одного распаковывания пакет не тянем
  execFileSync('tar', ['-xzf', архив, '-C', врем], { stdio: 'ignore' })
  const распакован = join(врем, 'wireproxy.exe')
  if (!existsSync(распакован)) throw new Error('в архиве нет wireproxy.exe')
  mkdirSync(join(корень, 'vendor'), { recursive: true })
  copyFileSync(распакован, цель)
  console.log('готово:', цель, `(${readFileSync(цель).length} байт)`)
} catch (e) {
  console.error('\nне вышло:', e instanceof Error ? e.message : e)
  console.error('Без помощника ВПН внутри профиля работать не будет — всё остальное будет.')
  process.exitCode = 1
} finally {
  rmSync(врем, { recursive: true, force: true })
}
