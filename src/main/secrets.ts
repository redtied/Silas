// Секреты профилей: пароль аккаунта, секрет 2FA, пароль прокси. ТОЛЬКО через electron safeStorage (на Windows это DPAPI:
// ключ привязан к учётной записи системы, своей криптографии не пишем). Лежат ОДНИМ зашифрованным файлом
// userData/secrets.bin, а не в profiles.json: список профилей читается часто и уходит в UI, секретам там не место.
//
// Правила, которые нельзя ломать:
//  • значения не попадают в console.log и в тексты ошибок никогда (в ошибках только имя поля, без значения);
//  • если шифрование недоступно, секрет НЕ пишем «хоть как-нибудь» — отказываем, а не падаем на открытый текст;
//  • честная граница: это защита от «украли файл», а не от «сидят под твоей учёткой Windows». Мастер-пароля нет.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { сейфДоступен, зашифровать, расшифровать, очередьЗаписи } from './seif'
import { слово } from '../shared/i18n'

export type ИмяСекрета = 'parol' | 'totp' | 'proxyParol'
const ИМЕНА: ИмяСекрета[] = ['parol', 'totp', 'proxyParol']

export class Секреты {
  private файл = join(app.getPath('userData'), 'secrets.bin')
  private данные: Record<string, Partial<Record<ИмяСекрета, string>>> | null = null // ключ — id профиля (число) или <id> для аккаунта из библиотеки (см. accounts.ts)

  private вОчередь = очередьЗаписи('secrets.bin')

  доступно(): boolean { return сейфДоступен() }

  // Один раз при старте, до первого окна (index.ts). Расшифровка теперь асинхронная (seif.ts), а читают секреты синхронно — в момент
  // подъёма прокси вкладки ждать нельзя. Поэтому файл расшифровывается здесь и дальше живёт в памяти, как и жил после первого чтения.
  async загрузить(): Promise<void> {
    this.данные = {}
    try {
      if (!existsSync(this.файл) || !this.доступно()) return
      const р = await расшифровать(await readFile(this.файл))
      this.данные = JSON.parse(р.текст)
      if (р.перешифровать) this.писать()
    } catch {
      // Файл не расшифровался (другая учётка Windows, битый) — начинаем пустым, НЕ печатая причину с содержимым.
      this.данные = {}
      this.нечитаем = true // существующий файл не трогаем: запись пустого поверх него стёрла бы чужие секреты
      console.error('[секреты] secrets.bin не прочитан')
    }
  }

  private читать(): Record<string, Partial<Record<ИмяСекрета, string>>> {
    return (this.данные ??= {}) // расшифровано при старте (загрузить)
  }

  private нечитаем = false

  // Отказы (файл не расшифровался, шифрования нет) — исключением сразу, как раньше. Сама запись уходит в очередь: в памяти значение
  // уже новое, на диск ложится следом. Снимок берём СЕЙЧАС, а не в момент записи, чтобы на диск попало ровно то, что было при вызове.
  // Сбой САМОЙ записи на диск (нет места, файл занят, нет прав) приходит сюда: подставляет index.ts, показывает плашкой в шапке.
  // Молчать о нём нельзя: в памяти пароль уже новый, человек видит «сохранено» и уходит, а после перезапуска пароля прокси нет,
  // и профиль идёт в сеть без авторизации. Значение секрета в текст, разумеется, не попадает — только имя файла из ошибки fs.
  приСбоеЗаписи: ((текст: string) => void) | null = null

  private писать(): void {
    if (this.нечитаем) throw new Error(слово('m.secrets.secretsBinNeRasshifrovalsya'))
    if (!this.доступно()) throw new Error(слово('m.secrets.shifrovanieSistemyNedostupnoSe'))
    const снимок = JSON.stringify(this.данные ?? {})
    // Та же беда, что и в паролях: очередьЗаписи возвращает false и ничего не бросает, поэтому .catch молчал, а сбой
    // записи секрета (пароль прокси, ключ чата) терялся без следа. Теперь проверяем результат.
    void this.вОчередь(async () => { await writeFile(this.файл, await зашифровать(снимок)) }).then((ок) => {
      if (ок) return
      this.приСбоеЗаписи?.(слово('m.secrets.sekretNeZapisanNa'))
    })
  }

  // Для ШИФРОВАННОЙ резервной копии (backup.ts): все секреты расшифрованными и обратно. Наружу этим путём уходит только в копию с паролем человека
  выгрузить(): string { return JSON.stringify(this.читать()) }
  залить(json: string): void {
    const д = JSON.parse(json) as Record<string, Partial<Record<ИмяСекрета, string>>>
    const чистые: Record<string, Partial<Record<ИмяСекрета, string>>> = {}
    for (const [к, з] of Object.entries(д)) for (const и of ИМЕНА) if (typeof з?.[и] === 'string') (чистые[к] ??= {})[и] = з[и] as string
    this.данные = чистые; this.нечитаем = false; this.писать()
  }

  есть(id: number | string, имя: ИмяСекрета): boolean { return !!this.читать()[String(id)]?.[имя] }
  дать(id: number | string, имя: ИмяСекрета): string | null { return this.читать()[String(id)]?.[имя] ?? null }

  // null или '' — удалить, строка — записать
  задать(id: number | string, имя: ИмяСекрета, значение: string | null): void {
    if (!ИМЕНА.includes(имя)) return
    const д = this.читать()
    const к = String(id)
    if (значение) (д[к] ??= {})[имя] = значение
    else if (д[к]) { delete д[к][имя]; if (!Object.keys(д[к]).length) delete д[к] }
    this.писать()
  }

  убратьВсе(id: number | string): void {
    const д = this.читать()
    if (String(id) in д) { delete д[String(id)]; this.писать() }
  }
}