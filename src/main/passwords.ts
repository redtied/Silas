// Менеджер паролей: ПО ПРОФИЛЯМ, с согласием на каждое сохранение. Шифрование — только electron safeStorage (на Windows
// DPAPI, ключ привязан к учётной записи системы), как у секретов профилей (secrets.ts). Свою криптографию не пишем.
//
// ЧЕМ ЭТО НЕ ПРОТИВОРЕЧИТ отменённому «вводу логина и пароля в профиле» (plan.md, п. 2). Там браузер хранил бы данные
// чужих аккаунтов САМ, как часть настройки профиля, — человек заводил профиль и отдавал нам пароли. Здесь всё наоборот:
// пароль попадает в хранилище только после того, как человек на прямой вопрос ответил «сохранить», и ровно тот, который
// он уже ввёл на сайте своими руками. Это обычный менеджер паролей браузера, а не склад аккаунтов.
//
// ЧЕСТНАЯ ГРАНИЦА, которую надо говорить вслух: это защита от «украли файл», а не от того, кто сидит за этой машиной под
// твоей учёткой Windows. Мастер-пароля нет (его забывают, а восстановить нечем), и 16-значный номер Silas тут не замок:
// он привязывает подписку, а не шифрует диск.
//
// Пароли НЕ попадают в логи, в тексты ошибок, в состояние UI и в экспорт профилей. Наружу (на страницу) пароль уходит
// ровно одним путём — автозаполнение поля на ТОМ ЖЕ хосте, для которого он сохранён.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { сейфДоступен, зашифровать, расшифровать, очередьЗаписи } from './seif'
import { слово } from '../shared/i18n'

export interface ЗаписьПароля { host: string; login: string; обновлён: number }
interface Полная extends ЗаписьПароля { пароль: string }

const МАКС_НА_ПРОФИЛЬ = 500 // больше — это уже не менеджер паролей, а чья-то база; на всякий случай потолок
const ДЛИНА_ЛОГИНА = 200
const ДЛИНА_ПАРОЛЯ = 400

/** Хост из адреса. Поддомены НЕ склеиваем: пароль от mail.example.com не предлагается на shop.example.com. */
export function хостПароля(url: string): string {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return ''
    return u.hostname.toLowerCase()
  } catch { return '' }
}

// Файл внутри: пароли и отдельно список «никогда не спрашивать на этом сайте» (по профилям).
// СТАРЫЙ формат — просто Record<профиль, Полная[]> — читаем как есть: у людей он уже лежит на диске.
interface Внутри { п: Record<string, Полная[]>; никогда: Record<string, string[]> }

export class Пароли {
  private файл = join(app.getPath('userData'), 'passwords.bin')
  private данные: Внутри | null = null
  private нечитаем = false
  private вОчередь = очередьЗаписи('passwords.bin')
  /** Сбой записи на диск: в памяти пароль уже новый, человек ушёл довольный, а после перезапуска его нет. Молчать нельзя. */
  приСбоеЗаписи: ((текст: string) => void) | null = null

  доступно(): boolean { return сейфДоступен() }

  async загрузить(): Promise<void> {
    this.данные = пусто()
    try {
      if (!existsSync(this.файл) || !this.доступно()) return
      const р = await расшифровать(await readFile(this.файл))
      this.данные = разобрать(JSON.parse(р.текст))
      if (р.перешифровать) this.писать()
    } catch {
      this.данные = пусто()
      this.нечитаем = true // существующий файл не трогаем: запись пустого стёрла бы чужие пароли
      console.error('[пароли] passwords.bin не прочитан')
    }
  }

  private всё(): Внутри { return (this.данные ??= пусто()) }
  private читать(): Record<string, Полная[]> { return this.всё().п }

  private писать(): void {
    if (this.нечитаем) throw new Error(слово('m.passwords.passwordsBinNeRasshifrovalsya'))
    if (!this.доступно()) throw new Error(слово('m.passwords.shifrovanieSistemyNedostupnoPa'))
    const снимок = JSON.stringify(this.данные ?? {})
    // .catch ЗДЕСЬ НИКОГДА НЕ СРАБАТЫВАЛ: очередьЗаписи не бросает, а отдаёт false (см. seif.ts). То есть сбой записи
    // пароля проходил молча — человек видел «сохранено», а после перезапуска пароля не было. Смотрим на результат.
    void this.вОчередь(async () => { await writeFile(this.файл, await зашифровать(снимок)) }).then((ок) => {
      if (ок) return
      this.приСбоеЗаписи?.(слово('m.passwords.parolNeZapisanNa'))
    })
  }

  /** Список для экрана: БЕЗ паролей. Наружу пароль уходит только отдельной просьбой «скопировать». */
  список(профильId: number): ЗаписьПароля[] {
    return (this.читать()[String(профильId)] ?? []).map((з) => ({ host: з.host, login: з.login, обновлён: з.обновлён }))
  }

  /**
   * Что подставить на этом хосте. Один логин — подставляем молча. Несколько — НЕ угадываем: сами подставить чужой
   * аккаунт нельзя (на том же сайте может быть рабочий и личный), поэтому отдаём список логинов и спрашиваем человека.
   */
  дляХоста(профильId: number, host: string): { login: string; пароль: string } | null {
    const свои = (this.читать()[String(профильId)] ?? []).filter((з) => з.host === host)
    if (свои.length !== 1) return null
    return { login: свои[0].login, пароль: свои[0].пароль }
  }

  /** Все логины для хоста, свежие первыми: из них человек выбирает в плашке, когда их несколько. */
  логиныХоста(профильId: number, host: string): string[] {
    return (this.читать()[String(профильId)] ?? []).filter((з) => з.host === host)
      .sort((a, b) => b.обновлён - a.обновлён).map((з) => з.login)
  }

  // --- «никогда для этого сайта» ---
  // Хранится по профилям и ТОЛЬКО по хосту: это не пароль, а решение человека «тут меня не спрашивай».
  // Нужен отдельный список, а не отсутствие записи: иначе вопрос всплывал бы на каждом входе заново.
  никогдаЛи(профильId: number, host: string): boolean {
    return (this.всё().никогда[String(профильId)] ?? []).includes(host)
  }
  никогдаСписок(профильId: number): string[] { return [...(this.всё().никогда[String(профильId)] ?? [])] }
  никогда(профильId: number, host: string, включить: boolean): void {
    if (!host) return
    const н = this.всё().никогда
    const к = String(профильId)
    const было = н[к] ?? []
    if (было.includes(host) === включить) return // уже так — файл не трогаем
    const стало = включить ? [...было, host].slice(0, МАКС_НА_ПРОФИЛЬ) : было.filter((х) => х !== host)
    if (стало.length) н[к] = стало; else delete н[к]
    this.писать()
  }

  /** Есть ли уже такая пара (для вопроса «сохранить» или «обновить») и совпадает ли пароль. */
  состояние(профильId: number, host: string, login: string, пароль: string): 'net' | 'est' | 'drugoy' {
    const з = (this.читать()[String(профильId)] ?? []).find((x) => x.host === host && x.login === login)
    if (!з) return 'net'
    return з.пароль === пароль ? 'est' : 'drugoy'
  }

  /** Сохранить или обновить. Зовётся ТОЛЬКО после согласия человека. */
  сохранить(профильId: number, host: string, login: string, пароль: string): void {
    if (!host || !пароль) return
    const л = login.slice(0, ДЛИНА_ЛОГИНА), п = пароль.slice(0, ДЛИНА_ПАРОЛЯ)
    const д = this.читать()
    const к = String(профильId)
    const список = (д[к] ??= [])
    const был = список.find((x) => x.host === host && x.login === л)
    if (был) { был.пароль = п; был.обновлён = Date.now() }
    else {
      if (список.length >= МАКС_НА_ПРОФИЛЬ) return
      список.push({ host, login: л, пароль: п, обновлён: Date.now() })
    }
    this.писать()
  }

  убрать(профильId: number, host: string, login: string): void {
    const д = this.читать()
    const к = String(профильId)
    const было = д[к]?.length ?? 0
    if (!было) return
    д[к] = d_фильтр(д[к], host, login)
    if (!д[к].length) delete д[к]
    if ((д[к]?.length ?? 0) !== было) this.писать()
  }

  /** Пароль для копирования в буфер. Отдаётся только main'у (bridge), на страницу настроек не уходит. */
  пароль(профильId: number, host: string, login: string): string | null {
    return (this.читать()[String(профильId)] ?? []).find((x) => x.host === host && x.login === login)?.пароль ?? null
  }

  убратьПрофиль(профильId: number): void {
    const в = this.всё()
    const к = String(профильId)
    const было = к in в.п || к in в.никогда
    delete в.п[к]; delete в.никогда[к]
    if (было) this.писать()
  }

  /** Для ШИФРОВАННОЙ резервной копии (backup.ts): как у секретов — наружу только в копию с паролем человека. */
  выгрузить(): string { return JSON.stringify(this.всё()) }
  залить(json: string): void {
    const разобранное = разобрать(JSON.parse(json))
    const чистые: Record<string, Полная[]> = {}
    for (const [к, список] of Object.entries(разобранное.п)) {
      if (!Array.isArray(список)) continue
      const свои = список.filter((з) => з && typeof з.host === 'string' && typeof з.login === 'string' && typeof з.пароль === 'string')
        .slice(0, МАКС_НА_ПРОФИЛЬ)
        .map((з) => ({ host: з.host.toLowerCase().slice(0, 253), login: з.login.slice(0, ДЛИНА_ЛОГИНА), пароль: з.пароль.slice(0, ДЛИНА_ПАРОЛЯ), обновлён: Number(з.обновлён) || Date.now() }))
      if (свои.length) чистые[к] = свои
    }
    this.данные = { п: чистые, никогда: разобранное.никогда }; this.нечитаем = false; this.писать()
  }
}

const d_фильтр = (список: Полная[], host: string, login: string) => список.filter((x) => !(x.host === host && x.login === login))
const пусто = (): Внутри => ({ п: {}, никогда: {} })

/**
 * Разобрать содержимое файла (или резервной копии). Старый формат — Record<профиль, пароли[]> без списка «никогда»:
 * такие файлы уже лежат у людей на диске, и ронять их из-за нового поля нельзя.
 */
function разобрать(j: unknown): Внутри {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return пусто()
  const о = j as Record<string, unknown>
  const старый = !('п' in о)
  const п = (старый ? о : о.п) as Record<string, Полная[]>
  const сырое = (старый ? {} : (о.никогда ?? {})) as Record<string, unknown>
  const никогда: Record<string, string[]> = {}
  for (const [к, список] of Object.entries(сырое)) {
    if (!Array.isArray(список)) continue
    const хосты = список.filter((х): х is string => typeof х === 'string' && !!х).map((х) => х.toLowerCase().slice(0, 253)).slice(0, МАКС_НА_ПРОФИЛЬ)
    if (хосты.length) никогда[к] = хосты
  }
  const пароли: Record<string, Полная[]> = {}
  for (const [к, список] of Object.entries(п ?? {})) if (Array.isArray(список)) пароли[к] = список
  return { п: пароли, никогда }
}
