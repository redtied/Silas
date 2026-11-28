// Разовые профили: удаление «на выходе».
//
// ПОЧЕМУ В ДВА ПРИЁМА. Полное удаление профиля асинхронное (session.clearStorageData), а before-quit ждать не умеет:
// приложение закроется раньше, чем очистка дойдёт до диска, — и «разовый» профиль остался бы лежать целиком.
// Поэтому на выходе делаем только СИНХРОННОЕ: убираем профиль из profiles.json и его секреты, а папку партиции
// записываем в метку. На следующем запуске (до того, как что-либо откроет партиции) папки стираются с диска.
//
// Худшее, что может случиться при обрыве между приёмами: папка партиции останется на диске, но профиля на неё уже
// нет — и она будет стёрта следующим запуском. Обратного (профиль есть, данные стёрты) быть не может, порядок именно
// такой: сначала метка, потом удаление профиля.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'

const файл = () => join(app.getPath('userData'), 'razovye-k-udaleniyu.json')

/** Записать, какие партиции стереть при следующем запуске. Синхронно: это делается на before-quit. */
export function пометитьКУдалению(ids: number[]): void {
  if (!ids.length) return
  try {
    const было: number[] = existsSync(файл()) ? JSON.parse(readFileSync(файл(), 'utf8')) : []
    const все = [...new Set([...(Array.isArray(было) ? было : []), ...ids])].filter((x) => Number.isInteger(x) && x > 0)
    writeFileSync(файл(), JSON.stringify(все))
  } catch { console.error('[разовый] метку на удаление не записали — данные профиля останутся на диске') }
}

/**
 * Стереть с диска то, что помечено. Зовётся на старте, ДО создания окон и партиций: удалять папку, которую Chromium
 * уже открыл, нельзя — часть файлов останется запертой.
 */
export function стеретьРазовые(): number {
  let сколько = 0
  try {
    if (!existsSync(файл())) return 0
    const ids: unknown = JSON.parse(readFileSync(файл(), 'utf8'))
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (!Number.isInteger(id) || (id as number) <= 0) continue
        for (const папка of [join(app.getPath('userData'), 'Partitions', `profile-${id}`), join(app.getPath('userData'), 'profile-data', String(id))]) {
          try { if (existsSync(папка)) { rmSync(папка, { recursive: true, force: true }); сколько++ } } catch { console.error('[разовый] папка не стёрлась:', папка) }
        }
      }
    }
    unlinkSync(файл())
  } catch { console.error('[разовый] метку на удаление не прочитали') }
  if (сколько) console.log('[разовый] стёрто папок с диска:', сколько)
  return сколько
}
