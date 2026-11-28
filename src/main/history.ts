// История и закладки — ПО ПРОФИЛЯМ и ЗАШИФРОВАННЫЕ (safeStorage, на Windows DPAPI), как пароли.
//
// ПОЧЕМУ ШИФРУЕМ, хотя хром этого не делает. Список посещённых страниц — это и есть то, что человек покупает у браузера
// приватности. Оставить его открытым текстом в userData и при этом писать на сайте «приватный браузер» — обман
// покупателя. Честная граница та же, что у паролей: это защита от «забрали файл», а не от того, кто сидит за этой
// машиной под твоей учётной записью.
//
// ПОЧЕМУ ОДИН ФАЙЛ НА ОБА СПИСКА. История и закладки пишутся в одни и те же моменты (переход, добавление), читаются
// одними и теми же страницами и удаляются вместе с профилем. Два файла значили бы две очереди записи и два шифрования
// на каждый переход.
//
// ЗАПИСЬ НЕ НА КАЖДЫЙ ПЕРЕХОД. Шифрование всего списка на каждый переход — это десятки килобайт на клик на слабой
// машине. Поэтому в памяти сразу, на диск — с задержкой и обязательно при выходе.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { сейфДоступен, зашифровать, расшифровать, очередьЗаписи } from './seif'
import { слово } from '../shared/i18n'

export interface ЗаписьИстории { url: string; title: string; когда: number }
export interface Закладка { url: string; title: string; когда: number }

const МАКС_ИСТОРИИ = 3000 // на профиль; дальше режем старое. Это не архив, а «вернуться к тому, что открывал»
const МАКС_ЗАКЛАДОК = 2000
const ЗАДЕРЖКА_ЗАПИСИ = 4000
const ДЛИНА_АДРЕСА = 2000
const ДЛИНА_ЗАГОЛОВКА = 300

interface Внутри { и: Record<string, ЗаписьИстории[]>; з: Record<string, Закладка[]> }
const пусто = (): Внутри => ({ и: {}, з: {} })

/** Что в историю не пишем вовсе: свои страницы, служебные схемы и страницы расширений. */
export function годенДляИстории(url: string): boolean {
  return /^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1:0')
}

export class История {
  private файл = join(app.getPath('userData'), 'history.bin')
  private данные: Внутри | null = null
  private нечитаем = false
  private грязно = false
  private таймер: ReturnType<typeof setTimeout> | null = null
  private вОчередь = очередьЗаписи('history.bin')
  /** История выключена целиком (общая настройка) или в этом профиле — спрашивает тот, кто нас создал. */
  вестиЛи: (профильId: number) => boolean = () => true
  приИзменении: (() => void) | null = null
  /** Сбой записи на диск: без этого история молча терялась бы после перезапуска, как раньше. Как у паролей. */
  приСбоеЗаписи: ((текст: string) => void) | null = null
  private сбойСказан = false // чтобы серия неудачных записей не засыпала человека одинаковыми плашками

  доступно(): boolean { return сейфДоступен() }

  async загрузить(): Promise<void> {
    this.данные = пусто()
    try {
      if (!existsSync(this.файл) || !this.доступно()) return
      const р = await расшифровать(await readFile(this.файл))
      this.данные = разобрать(JSON.parse(р.текст))
      if (р.перешифровать) this.отложитьЗапись()
    } catch {
      this.данные = пусто()
      this.нечитаем = true // существующий файл не трогаем: запись пустого стёрла бы историю человека
      console.error('[история] history.bin не прочитан')
    }
  }

  private всё(): Внутри { return (this.данные ??= пусто()) }

  private отложитьЗапись(): void {
    this.грязно = true
    if (this.таймер) return
    this.таймер = setTimeout(() => { this.таймер = null; this.записать() }, ЗАДЕРЖКА_ЗАПИСИ)
    ;(this.таймер as unknown as { unref?: () => void }).unref?.()
  }

  private записать(): void {
    if (!this.грязно) return
    if (this.нечитаем || !this.доступно()) { this.грязно = false; return } // молча: это не потеря пароля, а не записанная история
    this.грязно = false
    const снимок = JSON.stringify(this.всё())
    // очередьЗаписи НЕ бросает, а отдаёт false при сбое — поэтому смотрим на результат, а не вешаем .catch (он бы не сработал).
    // Сбой: помечаем «грязно» заново, чтобы следующее изменение или выход попробовали ещё раз, и говорим человеку один раз за серию.
    void this.вОчередь(async () => { await writeFile(this.файл, await зашифровать(снимок)) }).then((ок) => {
      if (ок) { this.сбойСказан = false; return }
      this.грязно = true
      if (this.сбойСказан) return
      this.сбойСказан = true
      this.приСбоеЗаписи?.(слово('m.history.istoriyaNeZapisanaNa'))
    })
  }

  /** Выход из приложения: недописанное на диск. Иначе терялась бы история последних секунд работы. */
  приВыходе(): void {
    if (this.таймер) { clearTimeout(this.таймер); this.таймер = null }
    this.записать()
  }

  // --- история ---
  /**
   * Переход в вкладке. Подряд один и тот же адрес не дублируем (перезагрузка страницы — не новое посещение),
   * а заголовок у последней записи обновляем: он приходит ПОЗЖЕ самого перехода.
   */
  посещение(профильId: number, url: string, title: string): void {
    if (профильId <= 0 || !годенДляИстории(url) || !this.вестиЛи(профильId)) return
    const к = String(профильId)
    const список = (this.всё().и[к] ??= [])
    const последняя = список[список.length - 1]
    const адрес = url.slice(0, ДЛИНА_АДРЕСА), имя = (title || '').slice(0, ДЛИНА_ЗАГОЛОВКА)
    if (последняя && последняя.url === адрес) {
      if (имя && последняя.title !== имя) { последняя.title = имя; this.отложитьЗапись() }
      return
    }
    список.push({ url: адрес, title: имя, когда: Date.now() })
    if (список.length > МАКС_ИСТОРИИ) список.splice(0, список.length - МАКС_ИСТОРИИ)
    this.отложитьЗапись()
    this.приИзменении?.()
  }

  /** Для экрана: свежие первыми, с поиском по адресу и заголовку. */
  история(профильId: number, поиск = '', предел = 300): ЗаписьИстории[] {
    const п = поиск.trim().toLowerCase()
    const все = this.всё().и[String(профильId)] ?? []
    const нужные = п ? все.filter((з) => з.url.toLowerCase().includes(п) || з.title.toLowerCase().includes(п)) : все
    return нужные.slice(-предел).reverse()
  }

  /** Подсказки для адресной строки: по совпадению, свежие и частые впереди. */
  подсказки(профильId: number, кусок: string, предел = 8): ЗаписьИстории[] {
    const п = кусок.trim().toLowerCase()
    if (!п) return []
    const все = this.всё().и[String(профильId)] ?? []
    const счёт = new Map<string, { з: ЗаписьИстории; сколько: number }>()
    for (const з of все) {
      if (!з.url.toLowerCase().includes(п) && !з.title.toLowerCase().includes(п)) continue
      const было = счёт.get(з.url)
      if (было) { было.сколько++; if (з.когда > было.з.когда) было.з = з }
      else счёт.set(з.url, { з, сколько: 1 })
    }
    return [...счёт.values()].sort((a, b) => b.сколько - a.сколько || b.з.когда - a.з.когда).slice(0, предел).map((x) => x.з)
  }

  убратьИсторию(профильId: number, url: string): void {
    const к = String(профильId)
    const список = this.всё().и[к]
    if (!список) return
    const стало = список.filter((з) => з.url !== url)
    if (стало.length === список.length) return
    if (стало.length) this.всё().и[к] = стало; else delete this.всё().и[к]
    this.отложитьЗапись()
    this.приИзменении?.()
  }

  очистить(профильId: number): void {
    if (!(String(профильId) in this.всё().и)) return
    delete this.всё().и[String(профильId)]
    this.отложитьЗапись()
    this.приИзменении?.()
  }

  скольковИстории(профильId: number): number { return (this.всё().и[String(профильId)] ?? []).length }

  // --- закладки ---
  закладки(профильId: number): Закладка[] { return [...(this.всё().з[String(профильId)] ?? [])].reverse() }
  вЗакладках(профильId: number, url: string): boolean { return (this.всё().з[String(профильId)] ?? []).some((з) => з.url === url) }

  /** Добавить или убрать — одной кнопкой, как звёздочка в хроме. Возвращает, стало ли в закладках. */
  переключитьЗакладку(профильId: number, url: string, title: string): boolean {
    if (профильId <= 0 || !годенДляИстории(url)) return false
    const к = String(профильId)
    const список = (this.всё().з[к] ??= [])
    const i = список.findIndex((з) => з.url === url)
    if (i >= 0) список.splice(i, 1)
    else {
      if (список.length >= МАКС_ЗАКЛАДОК) return false
      список.push({ url: url.slice(0, ДЛИНА_АДРЕСА), title: (title || '').slice(0, ДЛИНА_ЗАГОЛОВКА), когда: Date.now() })
    }
    if (!список.length) delete this.всё().з[к]
    this.отложитьЗапись()
    this.приИзменении?.()
    return i < 0
  }

  убратьЗакладку(профильId: number, url: string): void {
    const к = String(профильId)
    const список = this.всё().з[к]
    if (!список) return
    const стало = список.filter((з) => з.url !== url)
    if (стало.length === список.length) return
    if (стало.length) this.всё().з[к] = стало; else delete this.всё().з[к]
    this.отложитьЗапись()
    this.приИзменении?.()
  }

  /** Профиль удалён: его история и закладки исчезают вместе с ним, как куки и пароли. */
  убратьПрофиль(профильId: number): void {
    const к = String(профильId)
    const было = к in this.всё().и || к in this.всё().з
    delete this.всё().и[к]; delete this.всё().з[к]
    if (было) this.отложитьЗапись()
  }

  /** Для ШИФРОВАННОЙ резервной копии (backup.ts): наружу только в копию с паролем человека. */
  выгрузить(): string { return JSON.stringify(this.всё()) }
  залить(json: string): void {
    this.данные = разобрать(JSON.parse(json))
    this.нечитаем = false
    this.отложитьЗапись()
  }
}

function разобрать(j: unknown): Внутри {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return пусто()
  const о = j as { и?: unknown; з?: unknown }
  const чистить = (сырое: unknown, предел: number): Record<string, ЗаписьИстории[]> => {
    const вых: Record<string, ЗаписьИстории[]> = {}
    if (!сырое || typeof сырое !== 'object') return вых
    for (const [к, список] of Object.entries(сырое as Record<string, unknown>)) {
      if (!Array.isArray(список)) continue
      const свои = список
        .filter((з): з is ЗаписьИстории => !!з && typeof з === 'object' && typeof (з as ЗаписьИстории).url === 'string')
        .map((з) => ({ url: з.url.slice(0, ДЛИНА_АДРЕСА), title: String(з.title ?? '').slice(0, ДЛИНА_ЗАГОЛОВКА), когда: Number(з.когда) || Date.now() }))
        .slice(-предел)
      if (свои.length) вых[к] = свои
    }
    return вых
  }
  return { и: чистить(о.и, МАКС_ИСТОРИИ), з: чистить(о.з, МАКС_ЗАКЛАДОК) }
}
