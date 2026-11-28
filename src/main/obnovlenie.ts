// Проверка обновлений — ТОЛЬКО проверка, без скачивания и установки.
//
// ПОЧЕМУ НЕ АВТООБНОВЛЕНИЕ. Чтобы обновляться самим, нужна подпись кода: иначе браузер приватности скачивает
// неподписанный exe и запускает его у человека на машине. Подпись стоит денег (plan.md, раздел «Выкладка»), и до
// неё автообновление — это дыра, которую мы бы сами и сделали. Поэтому: говорим, что вышла новая версия, и даём
// адрес страницы релиза. Скачивает и ставит человек сам, своими руками, из репозитория.
//
// ЧТО УХОДИТ НАРУЖУ. Один GET по адресу обновлений, без параметров: ни номера Silas, ни профилей, ни счётчиков.
// Адрес берётся из сборки (.env → SILAS_UPDATE_URL, как адреса Worker'а) или из файла obnovlenie.json в данных
// приложения — лазейка для старой сборки, если адрес сменится. Адреса нет — проверка просто не делается.
//
// КОГДА. Раз в сутки, не на старте (на старте и так много работы), и только если человек не выключил проверку.
import { app, net } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import type { Настройки } from './settings'

declare const __SILAS_UPDATE_URL__: string

export interface ЕстьОбновление { версия: string; адрес: string; заметки: string }

const СУТКИ = 24 * 3600_000

const адрес = (): string => {
  const свой = (() => {
    try {
      const ф = join(app.getPath('userData'), 'obnovlenie.json')
      if (!existsSync(ф)) return ''
      const j = JSON.parse(readFileSync(ф, 'utf8')) as { adres?: unknown }
      return typeof j.adres === 'string' ? j.adres : ''
    } catch { return '' }
  })()
  const из = свой || (typeof __SILAS_UPDATE_URL__ === 'string' ? __SILAS_UPDATE_URL__ : '')
  try {
    const u = new URL(из)
    // Только https: по http ответ о «новой версии» подменит любой посредник, а человек пойдёт скачивать по его ссылке
    return u.protocol === 'https:' ? u.href : ''
  } catch { return '' }
}

/** Сравнение версий вида 1.2.3. Больше ли «новая» текущей. Буквенные хвосты (1.2.3-beta) считаем младше релиза. */
export function новее(новая: string, текущая: string): boolean {
  const ч = (с: string) => String(с).split('-')[0].split('.').map((x) => Number(x) || 0)
  const a = ч(новая), b = ч(текущая)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0
    if (x !== y) return x > y
  }
  // Версии равны по числам: релиз старше беты той же версии
  return !новая.includes('-') && текущая.includes('-')
}

export class Обновление {
  private последняя = 0
  private найдено: ЕстьОбновление | null = null
  constructor(private настройки: Настройки) {}

  включено(): boolean { return this.настройки.получить().обновления !== false && !!адрес() }
  что(): ЕстьОбновление | null { return this.найдено }

  /**
   * Спросить у сервера. Возвращает находку или null. Ошибки сети — это НЕ ошибка приложения: нет связи, нет ответа,
   * кривой JSON — молча пропускаем до следующего раза, ругаться человеку тут не на что.
   */
  async проверить(принудительно = false): Promise<ЕстьОбновление | null> {
    if (!this.включено()) return null
    if (!принудительно && Date.now() - this.последняя < СУТКИ) return this.найдено
    this.последняя = Date.now()
    const u = адрес()
    try {
      const о = await net.fetch(u, { method: 'GET', cache: 'no-store' })
      if (!о.ok) return null
      const j = await о.json() as { versiya?: unknown; adres?: unknown; zametki?: unknown }
      const версия = String(j.versiya ?? '').slice(0, 20)
      const стр = String(j.adres ?? '')
      if (!/^\d+(\.\d+){1,3}(-[\w.]+)?$/.test(версия)) return null
      if (!/^https:\/\//i.test(стр)) return null // ссылка «скачать» только по https и только из ответа, который мы проверили
      if (!новее(версия, app.getVersion())) { this.найдено = null; return null }
      this.найдено = { версия, адрес: стр, заметки: String(j.zametki ?? '').slice(0, 500) }
      return this.найдено
    } catch { return null }
  }
}
