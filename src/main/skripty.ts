// Сценарии автоматизации (Pro): свои куски JS, которые человек запускает в странице профиля одной кнопкой.
//
// ЗАЧЕМ. Рутина многоаккаунтной работы — это «нажать те же три кнопки на сорока аккаунтах». Сценарий избавляет от
// повторения, не превращая браузер в бота: он выполняется в ТЕКУЩЕЙ странице по явному нажатию, а не сам по себе.
//
// ЧЕГО ЗДЕСЬ НЕТ НАМЕРЕННО:
//   • расписаний и автозапуска. Скрипт, который стартует сам, — это уже бот, и первым делом он утащит профиль в
//     бан: сайты ловят не «скрипт», а нечеловеческую регулярность. Запуск только руками;
//   • доступа к Node и к нашим данным. Сценарий — обычный JS В СТРАНИЦЕ: у него ровно права той страницы, ни
//     файлов, ни профилей, ни секретов. Поэтому его нельзя использовать, чтобы вытащить пароли из браузера.
//
// ЧЕСТНОЕ ПРЕДУПРЕЖДЕНИЕ, которое висит на экране: чужой сценарий — это чужой код в твоей странице с твоим входом в
// аккаунт. Вставлять его, не читая, нельзя. Мы ничего не проверяем за человека и проверить не можем.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { слово } from '../shared/i18n'

export interface Сценарий { имя: string; код: string; правлен: number }

const МАКС = 50
const МАКС_КОД = 20000
const ИМЯ_ОК = /^[A-Za-zА-Яа-яЁё0-9 _.-]{1,40}$/

export class Сценарии {
  private файл = join(app.getPath('userData'), 'skripty.json')
  private список: Сценарий[] = []

  constructor() {
    // Открытым текстом сознательно: это код самого человека, он его пишет и читает, а секретов в нём быть не должно
    // (и об этом сказано на экране). Шифровать то, что человек обязан видеть глазами, смысла нет.
    try {
      if (existsSync(this.файл)) {
        const j: unknown = JSON.parse(readFileSync(this.файл, 'utf8'))
        if (Array.isArray(j)) this.список = j.filter((с): с is Сценарий => !!с && typeof с.имя === 'string' && typeof с.код === 'string').slice(0, МАКС)
      }
    } catch { console.error('[сценарии] skripty.json не прочитан — начинаем с пустого списка') }
  }

  все(): Сценарий[] { return this.список.map((с) => ({ ...с })) }
  найти(имя: string): Сценарий | undefined { return this.список.find((с) => с.имя === имя) }

  записать(имя: unknown, код: unknown): { ok: true } | { ошибка: string } {
    const и = String(имя ?? '').trim()
    if (!ИМЯ_ОК.test(и)) return { ошибка: слово('m.skripty.imyaDo40Bukv') }
    const к = String(код ?? '')
    if (!к.trim()) return { ошибка: слово('m.skripty.pustoyStsenariy') }
    if (к.length > МАКС_КОД) return { ошибка: слово('m.skripty.stsenariyBolsheSimvolovTakoe', { МАКС_КОД: String(МАКС_КОД) }) }
    const был = this.список.find((с) => с.имя === и)
    if (был) { был.код = к; был.правлен = Date.now() }
    else {
      if (this.список.length >= МАКС) return { ошибка: слово('m.skripty.bolsheStsenarievNeHranim', { МАКС: String(МАКС) }) }
      this.список.push({ имя: и, код: к, правлен: Date.now() })
    }
    this.сохранить()
    return { ok: true }
  }

  убрать(имя: unknown): void {
    const было = this.список.length
    this.список = this.список.filter((с) => с.имя !== String(имя ?? ''))
    if (this.список.length !== было) this.сохранить()
  }

  private сохранить(): void {
    try { writeFileSync(this.файл, JSON.stringify(this.список, null, 2)) } catch { console.error('[сценарии] не записались на диск') }
  }
}

/**
 * Запуск сценария в странице. Оборачиваем в async-функцию: человек пишет обычный код с await, а нам нужно одно
 * выражение. Результат приводим к строке — на страницу (и в API) уходит ответ, а не живой объект из чужого контекста.
 */
export async function выполнитьСценарий(wc: Electron.WebContents, код: string): Promise<{ ok: true; ответ: string } | { ошибка: string }> {
  if (wc.isDestroyed()) return { ошибка: слово('m.skripty.stranitsaZakrylas') }
  const url = wc.getURL()
  // Наши собственные страницы сценариями не трогаем: у них наш мост, и чужой код в них — это дыра, а не удобство
  if (!/^https?:/i.test(url)) return { ошибка: слово('m.skripty.stsenariyZapuskaetsyaTolkoNa') }
  try {
    const р = await wc.executeJavaScript(`(async () => { ${код}\n })().then((з) => (з === undefined ? 'готово' : String(з)), (е) => 'ошибка: ' + (е && е.message ? е.message : е))`, true)
    return { ok: true, ответ: String(р ?? '').slice(0, 2000) }
  } catch (e) {
    return { ошибка: (e instanceof Error ? e.message : слово('m.skripty.stsenariyNeVypolnilsya')).slice(0, 300) }
  }
}
