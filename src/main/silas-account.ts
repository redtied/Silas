// Аккаунт Silas: один 16-значный номер вместо почты и пароля (plan.md 8б). Номер — и логин, и пароль, и то, к чему потом привяжется Pro.
//
// Где лежит: userData/account.bin под safeStorage (DPAPI), в данных ПРИЛОЖЕНИЯ, а не профиля. Это ключ от приложения, а не от аккаунтов
// внутри него. Номера нет НИГДЕ больше: ни в profiles.json, ни в экспортах, ни в резервных копиях, ни в логах (сюда он не пишется ни в
// console.*, ни в тексты ошибок), ни в отпечатке и прелоадах вкладок. Иначе он стал бы общим признаком, склеивающим все профили человека.
// Рядом account-state.json: там ТОЛЬКО счётчик неверных попыток и «номер уже когда-то создавался» — без самого номера.
//
// Номер: 15 случайных цифр (crypto.randomInt) + контрольная по Luhn. Контрольная нужна, потому что сервера нет и «верен ли номер»
// спросить не у кого: опечатку при вводе на новой машине иначе не поймать. Цена — 10^15 вариантов вместо 10^16, на угадывание это не влияет.
import { app, clipboard, dialog, type BaseWindow } from 'electron'
import { join } from 'node:path'
import { randomInt, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { сейфДоступен, зашифровать, расшифровать, очередьЗаписи } from './seif'
import type { СостояниеАккаунта, ИтогАккаунта } from '../shared/ipc'

export const контрольная = (цифры15: string): string => {
  // Luhn: удвоение каждой второй цифры справа, начиная с позиции перед контрольной
  let сумма = 0
  for (let i = 0; i < цифры15.length; i++) {
    let д = +цифры15[цифры15.length - 1 - i]
    if (i % 2 === 0) { д *= 2; if (д > 9) д -= 9 }
    сумма += д
  }
  return String((10 - (сумма % 10)) % 10)
}
export const номерВерен = (н: string) => /^\d{16}$/.test(н) && контрольная(н.slice(0, 15)) === н[15]
export const группами = (н: string) => н.replace(/(\d{4})(?=\d)/g, '$1 ')
// Пробелы, дефисы и их типографские двойники (при копировании из заметок/Word прилетает «–» и неразрывный пробел)
const очистить = (с: unknown) => String(с ?? '').replace(/[\s\-‐-―−]/g, '')

const ПАУЗА_МАКС = 60 // секунд: 1, 2, 4, 8 … и потолок, чтобы честный человек не ждал вечность

export class АккаунтSilas {
  private файлНомера = join(app.getPath('userData'), 'account.bin')
  private файлСост = join(app.getPath('userData'), 'account-state.json')
  private старыйФайл = join(app.getPath('userData'), 'account.json') // прошлая версия хранила номер открытым текстом
  private номер: string | null = null
  private pro: string | null = null
  private вошёл_ = false
  private ожидает: string | null = null // созданный, но ещё не подтверждённый номер: только в памяти
  private состояние = { byl: false, oshibok: 0, do: 0 }

  constructor() {
    try { if (existsSync(this.файлСост)) { const j = JSON.parse(readFileSync(this.файлСост, 'utf8')); this.состояние = { byl: j.byl === true, oshibok: Math.max(0, Math.min(20, +j.oshibok || 0)), do: +j.do || 0 } } } catch { /* начинаем с нуля */ }
  }

  // Один раз при старте, ДО первого окна (index.ts): расшифровка асинхронная (seif.ts), а экран входа решает «создать или войти»
  // по тому, есть ли сохранённый номер. Откроется окно раньше — человеку с номером предложили бы создать новый.
  async загрузить(): Promise<void> {
    await this.перенестиСтарый()
    await this.читать()
  }

  // Прошлая версия клала номер в account.json открытым текстом. Переносим под safeStorage и стираем файл — второй копии быть не должно.
  private async перенестиСтарый(): Promise<void> {
    if (!existsSync(this.старыйФайл)) return
    let перенесён = true
    try {
      const j = JSON.parse(readFileSync(this.старыйФайл, 'utf8')) as { nomer?: string; pro?: { kluch?: string } }
      if (typeof j.nomer === 'string' && номерВерен(j.nomer) && сейфДоступен() && !existsSync(this.файлНомера)) {
        this.номер = j.nomer; this.pro = typeof j.pro?.kluch === 'string' ? j.pro.kluch : null
        перенесён = await this.записатьНомер()
      }
      if (j.nomer) this.состояние.byl = true
    } catch { /* файл битый — просто убираем */ }
    this.номер = null; this.pro = null
    // Старый файл стираем, только если номер действительно лёг в новый: запись теперь асинхронная и может не удаться,
    // а стереть единственную копию номера — значит отобрать у человека оплаченный Pro.
    if (перенесён) try { unlinkSync(this.старыйФайл) } catch { /* уже нет */ }
    this.записатьСост()
  }

  private async читать(): Promise<void> {
    this.номер = null; this.pro = null
    try {
      if (!existsSync(this.файлНомера) || !сейфДоступен()) return
      const р = await расшифровать(await readFile(this.файлНомера))
      const j = JSON.parse(р.текст) as { nomer?: string; pro?: string }
      if (typeof j.nomer === 'string' && номерВерен(j.nomer)) {
        this.номер = j.nomer; this.pro = typeof j.pro === 'string' ? j.pro : null; this.состояние.byl = true
        // Как в Mullvad: номер вводится ОДИН РАЗ на устройстве. Спрашивать его на каждом запуске — не защита, а раздражение:
        // он и так лежит в account.bin, зашифрованный ключом этого пользователя Windows, и кто сидит за машиной, тот его и
        // прочитает. Экран входа остаётся там, где он осмыслен: новое устройство и «Выйти» (он номер стирает).
        this.вошёл_ = true
        this.состояние = { byl: true, oshibok: 0, do: 0 }
        this.записатьСост()
        if (р.перешифровать) await this.записатьНомер()
      }
    } catch { console.error('[аккаунт] account.bin не прочитан') } // причину не печатаем: в ней мог оказаться кусок содержимого
  }
  // true — номер лёг на диск. Ждём именно записи, а не «поставили в очередь»: от ответа зависит, пустят ли человека дальше
  // (подтвердить/войти) — сказать «готово» и потерять номер при сбое диска нельзя.
  private вОчередь = очередьЗаписи('account.bin')
  private записатьНомер(): Promise<boolean> {
    if (!this.номер || !сейфДоступен()) return Promise.resolve(false)
    const снимок = JSON.stringify({ nomer: this.номер, ...(this.pro ? { pro: this.pro } : {}) })
    return this.вОчередь(async () => { await writeFile(this.файлНомера, await зашифровать(снимок)) })
  }
  private записатьСост(): void { try { writeFileSync(this.файлСост, JSON.stringify(this.состояние)) } catch { console.error('[аккаунт] состояние не записано') } }

  вошёл(): boolean { return this.вошёл_ }
  состояниеЭкрана(): СостояниеАккаунта {
    const сек = Math.max(0, Math.ceil((this.состояние.do - Date.now()) / 1000))
    const режим = this.вошёл_ ? 'ok' : this.номер || this.состояние.byl ? 'vhod' : 'sozdanie'
    const proДо = this.вошёл_ ? this.proДо() : null
    return { режим, естьНомер: !!this.номер, proДо, подождать: сек }
  }
  номерДляПоказа(): string | null { return this.вошёл_ ? this.номер : null }

  // Ключ Pro лежит в том же account.bin, что и номер: он подписан на этот номер и без него бессмыслен, а «Выйти» и смена номера
  // обязаны уносить его вместе с номером. Проверяет ключ не аккаунт, а license.ts — сюда он приходит уже проверенным.
  proДо: () => number | null = () => null // подставляет license.ts: последняя посчитанная дата окончания
  ключPro(): string | null { return this.вошёл_ ? this.pro : null }
  async задатьКлючPro(ключ: string | null): Promise<boolean> {
    if (!this.вошёл_ || !this.номер) return false
    const был = this.pro
    this.pro = ключ
    if (await this.записатьНомер()) return true
    this.pro = был
    return false
  }

  // 15 цифр из crypto.randomInt — не из времени, не из счётчика, не из хэша: предсказуемый номер означал бы чужой оплаченный Pro
  новыйНомер(): string {
    let с = ''
    for (let i = 0; i < 15; i++) с += String(randomInt(0, 10))
    return с + контрольная(с)
  }
  // Номер рождается в main и ждёт в памяти. Сохраняется только после того, как человек ввёл его последние четыре цифры (подтвердить()):
  // проверка здесь, а не на странице, поэтому пропустить её нельзя
  создать(): string { this.ожидает = this.новыйНомер(); return this.ожидает }

  async подтвердить(ввод: unknown): Promise<ИтогАккаунта> {
    if (!this.ожидает) return { ошибка: 'nopending' }
    const ч = очистить(ввод)
    if (ч !== this.ожидает.slice(12)) return { ошибка: 'last4' }
    if (!сейфДоступен()) return { ошибка: 'nostore' }
    if (this.номер !== this.ожидает) this.pro = null // Pro подписан на номер: к новому он не подходит
    this.номер = this.ожидает; this.ожидает = null
    if (!await this.записатьНомер()) { this.номер = null; return { ошибка: 'nostore' } }
    this.вошёл_ = true; this.состояние = { byl: true, oshibok: 0, do: 0 }; this.записатьСост()
    return { ok: true }
  }

  // Вход. Есть сохранённый номер — сравниваем с ним, неверный тормозит с растущей паузой (1, 2, 4 … секунд), иначе его перебрали бы скриптом.
  // Пауза считается здесь и хранится на диске: страницу не обойти, а перезапуск не обнуляет. Нет сохранённого (после «Выйти» или на новой
  // машине) — принимаем любой номер с верной контрольной цифрой: проверять не с чем, номер потом проверит только подпись Pro-ключа.
  async войти(ввод: unknown): Promise<ИтогАккаунта> {
    const сейчас = Date.now()
    if (сейчас < this.состояние.do) return { ошибка: 'pause', подождать: Math.ceil((this.состояние.do - сейчас) / 1000) }
    const н = очистить(ввод)
    if (!/^\d{16}$/.test(н)) return { ошибка: 'format' }
    if (!номерВерен(н)) return { ошибка: 'typo' } // не совпасть с настоящим не может: штраф не начисляем
    if (this.номер) {
      const а = Buffer.from(н), б = Buffer.from(this.номер)
      if (а.length !== б.length || !timingSafeEqual(а, б)) {
        this.состояние.oshibok = Math.min(this.состояние.oshibok + 1, 20)
        const пауза = Math.min(ПАУЗА_МАКС, 2 ** (this.состояние.oshibok - 1))
        this.состояние.do = сейчас + пауза * 1000
        this.записатьСост()
        return { ошибка: 'wait', подождать: пауза }
      }
    } else {
      if (!сейфДоступен()) return { ошибка: 'nostore' }
      this.номер = н; this.pro = null
      if (!await this.записатьНомер()) { this.номер = null; return { ошибка: 'nostore' } }
    }
    this.вошёл_ = true; this.состояние = { byl: true, oshibok: 0, do: 0 }; this.записатьСост()
    return { ok: true }
  }

  // «Выйти»: номер забывается (файл стирается), экран входа возвращается. Профили и их данные не трогаются
  выйти(): void {
    this.номер = null; this.pro = null; this.вошёл_ = false; this.ожидает = null
    try { unlinkSync(this.файлНомера) } catch { /* его не было */ }
    this.состояние = { byl: true, oshibok: 0, do: 0 }; this.записатьСост()
  }

  private текст(что: 'tekushchij' | 'novyj'): string | null { return что === 'novyj' ? this.ожидает : this.номерДляПоказа() }
  скопировать(что: 'tekushchij' | 'novyj'): boolean {
    const н = this.текст(что)
    if (!н) return false
    clipboard.writeText(группами(н))
    return true
  }
  async вФайл(что: 'tekushchij' | 'novyj', окно?: BaseWindow): Promise<'ok' | 'otmena' | 'oshibka'> {
    const н = this.текст(что)
    if (!н) return 'oshibka'
    const опц = { defaultPath: join(app.getPath('documents'), 'silas-number.txt'), filters: [{ name: 'Text', extensions: ['txt'] }] }
    const р = окно ? await dialog.showSaveDialog(окно, опц) : await dialog.showSaveDialog(опц)
    if (р.canceled || !р.filePath) return 'otmena'
    try { writeFileSync(р.filePath, `Silas\r\n${группами(н)}\r\n`); return 'ok' } catch { return 'oshibka' }
  }
}
