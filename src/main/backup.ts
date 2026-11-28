// Резервные копии (plan.md, «Профили»). Две РАЗНЫЕ копии, потому что партиции профилей — гигабайты:
//  • «Настройки» — profiles.json, settings.json, session.json, темы с раскладками, аватарки, библиотека прокси БЕЗ паролей. Мелкая, по расписанию
//    (раз в сутки по умолчанию, хранится 7 последних). Секретов в ней нет вообще.
//  • «Полная» — то же плюс данные сайтов профилей (куки, localStorage, IndexedDB…) БЕЗ кэша. Только по кнопке, с размером ДО начала и только
//    с паролем: файл с куки — это вход во все аккаунты, он уедет на диск, флешку или в облако. Пароль человека шифрует весь файл (backup-core.ts),
//    секреты (safeStorage привязан к Windows этого пользователя и на другой машине не откроется) кладём в него расшифрованными.
// Куки берём через API сессии (файл Network/Cookies Chromium держит эксклюзивно и не отдаёт), остальное — копией файлов; что занято и не
// читается, пропускается и честно считается в результате.
// Восстановление НИКОГДА не затирает молча: файл проверяется и показывается (сколько профилей, дата, есть ли данные сайтов), после «да»
// распаковывается в карантин restore-pending, Silas перезапускается и ДО открытия любых данных переносит текущие в before-restore-<время>
// (ничего не удаляется), а копию кладёт на место.
import { app, session } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, readdirSync, mkdirSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { записать, извлечь, прочитатьЗаголовок, обойти, пропускПартиции, РАСШИРЕНИЕ_КОПИИ, type ФайлКопии, type Манифест, ОшибкаКопии } from './backup-core'
import type { Профили } from './profiles'
import type { Настройки } from './settings'
import type { Секреты } from './secrets'
import type { Библиотека } from './proxies'
import { слово } from '../shared/i18n'

const МЕДИА_МАКС = 8 * 1024 * 1024 // крупное видео-фон в мелкую копию не берём (список пропущенного — в результате)
const два = (n: number) => String(n).padStart(2, '0')
const метка = (д = new Date()) => `${д.getFullYear()}${два(д.getMonth() + 1)}${два(д.getDate())}-${два(д.getHours())}${два(д.getMinutes())}${два(д.getSeconds())}`

export interface ОценкаКопий { настройки: { байт: number }; полная: { байт: number; профилей: number } }
export interface ИтогКопии { путь: string; байт: number; пропущено: number }
export interface СводкаКопии { тип: Манифест['тип']; создана: number; профилей: number; сДанными: boolean; зашифрована: boolean; файлов: number; байт: number }

export class Копии {
  private ud = app.getPath('userData')
  занята = false
  constructor(private профили: Профили, private настройки: Настройки, private секреты: Секреты, private библиотека: Библиотека) {}

  папка(): string { return this.настройки.получить().копии?.папка || join(app.getPath('documents'), 'Silas', 'Backups') }

  // ---- что кладём
  private async файлыНастроек(): Promise<{ файлы: ФайлКопии[]; пропущено: string[] }> {
    const файлы: ФайлКопии[] = [], пропущено: string[] = []
    for (const имя of ['profiles.json', 'settings.json', 'session.json']) {
      const абс = join(this.ud, имя)
      if (existsSync(абс)) файлы.push({ путь: имя, размер: statSync(абс).size, абс })
    }
    // proxies.json БЕЗ паролей: зашифрованные safeStorage пароли на другой машине не откроются, а в открытом виде в мелкой копии им делать нечего
    const прокси = join(this.ud, 'proxies.json')
    if (existsSync(прокси)) {
      try { const j = JSON.parse(readFileSync(прокси, 'utf8')) as Array<Record<string, unknown>>; for (const з of j) delete з.parolEnc; const данные = Buffer.from(JSON.stringify(j)); файлы.push({ путь: 'proxies.json', размер: данные.length, данные }) } catch { /* битый файл — без него */ }
    }
    const тут: ФайлКопии[] = []
    await обойти(join(this.ud, 'themes'), 'themes', () => false, тут)
    await обойти(join(this.ud, 'avatars'), 'avatars', () => false, тут)
    for (const ф of тут) { if (ф.путь.startsWith('themes/media/') && ф.размер > МЕДИА_МАКС) пропущено.push(ф.путь); else файлы.push(ф) }
    return { файлы, пропущено }
  }
  private async файлыПартиций(): Promise<{ файлы: ФайлКопии[]; ids: number[] }> {
    const файлы: ФайлКопии[] = [], ids: number[] = []
    for (const п of this.профили.все()) {
      const корень = join(this.ud, 'Partitions', `profile-${п.id}`)
      if (!existsSync(корень)) continue
      ids.push(п.id)
      await обойти(корень, `Partitions/profile-${п.id}`, пропускПартиции, файлы)
    }
    return { файлы, ids }
  }

  async оценка(): Promise<ОценкаКопий> {
    const н = await this.файлыНастроек(), п = await this.файлыПартиций()
    const сум = (а: ФайлКопии[]) => а.reduce((s, ф) => s + ф.размер, 0)
    return { настройки: { байт: сум(н.файлы) }, полная: { байт: сум(н.файлы) + сум(п.файлы), профилей: this.профили.все().length } }
  }

  // ---- создание
  async лёгкая(авто: boolean): Promise<ИтогКопии> {
    if (this.занята) throw new Error('занято')
    this.занята = true
    try {
      const { файлы, пропущено } = await this.файлыНастроек()
      const путь = join(this.папка(), `silas-${авто ? 'avto' : 'nastroyki'}-${метка()}${РАСШИРЕНИЕ_КОПИИ}`)
      await записать(путь, { тип: 'nastroyki', создана: Date.now(), профилей: this.профили.все().length, сДанными: false, сСекретами: false }, файлы)
      if (авто) this.ротация()
      const н = this.настройки.получить(); this.настройки.задать({ копии: { ...(н.копии ?? { авто: true, хранить: 7 }), последняя: Date.now() } })
      return { путь, байт: statSync(путь).size, пропущено: пропущено.length }
    } finally { this.занята = false }
  }

  async полная(пароль: string, прогресс?: (байт: number) => void): Promise<ИтогКопии> {
    if (typeof пароль !== 'string' || пароль.length < 8) throw new Error(слово('m.backup.parolKopiiNeKoroche'))
    if (this.занята) throw new Error('занято')
    this.занята = true
    try {
      const н = await this.файлыНастроек(), п = await this.файлыПартиций()
      const доп: ФайлКопии[] = []
      // Куки по API сессии: файл Chromium занят. Каждая запись — как есть, чтобы вернуть через cookies.set
      for (const id of п.ids) {
        try {
          const куки = await session.fromPartition(`persist:profile-${id}`).cookies.get({})
          const д = Buffer.from(JSON.stringify(куки)); доп.push({ путь: `_cookies/${id}.json`, размер: д.length, данные: д })
        } catch { /* нет доступа к сессии — профиль без куки, но с остальными данными */ }
      }
      // Секреты: только здесь и только в файл, который целиком зашифрован паролем человека
      const с = Buffer.from(JSON.stringify({ секреты: this.секреты.доступно() ? this.секреты.выгрузить() : '{}', прокси: this.библиотека.пароли() })); доп.push({ путь: '_secrets.json', размер: с.length, данные: с })
      const файлы = [...н.файлы, ...п.файлы, ...доп]
      const путь = join(this.папка(), `silas-polnaya-${метка()}${РАСШИРЕНИЕ_КОПИИ}`)
      await записать(путь, { тип: 'polnaya', создана: Date.now(), профилей: this.профили.все().length, сДанными: true, сСекретами: true }, файлы, пароль, прогресс)
      return { путь, байт: statSync(путь).size, пропущено: н.пропущено.length }
    } finally { this.занята = false }
  }

  private ротация(): void {
    const хранить = Math.max(1, this.настройки.получить().копии?.хранить ?? 7)
    try {
      const имена = readdirSync(this.папка()).filter((и) => /^silas-avto-\d{8}-\d{6}\.silasbackup$/.test(и)).sort() // по имени = по времени
      for (const и of имена.slice(0, Math.max(0, имена.length - хранить))) rmSync(join(this.папка(), и), { force: true })
    } catch { /* папки ещё нет */ }
  }

  // Раз в сутки, пока Silas открыт, и один раз сразу после старта, если срок вышел
  запускПоРасписанию(): void {
    const проверить = () => {
      const к = this.настройки.получить().копии
      if (!к?.авто || this.занята) return
      if (Date.now() - (к.последняя ?? 0) > 24 * 3600_000) void this.лёгкая(true).catch(() => console.error('[копии] автокопия не сделана'))
    }
    setTimeout(проверить, 30_000).unref?.()
    setInterval(проверить, 3600_000).unref?.()
  }

  // ---- восстановление
  async сводка(путь: string): Promise<СводкаКопии> {
    const { манифест: м, размерФайла } = await прочитатьЗаголовок(путь)
    return { тип: м.тип, создана: м.создана, профилей: м.профилей, сДанными: m_данные(м), зашифрована: !!м.шифр, файлов: м.файлы.length, байт: размерФайла }
  }
  // Проверяем и распаковываем в карантин. Текущие данные пока не тронуты; применится при следующем старте
  async подготовитьВосстановление(путь: string, пароль?: string): Promise<СводкаКопии> {
    const куда = join(this.ud, 'restore-pending')
    rmSync(куда, { recursive: true, force: true })
    mkdirSync(join(куда, 'files'), { recursive: true })
    try {
      const м = await извлечь(путь, join(куда, 'files'), пароль)
      writeFileSync(join(куда, 'ready.json'), JSON.stringify({ тип: м.тип, создана: м.создана }))
      return await this.сводка(путь)
    } catch (e) { rmSync(куда, { recursive: true, force: true }); throw e }
  }
}
const m_данные = (м: Манифест) => !!м.сДанными

// ---- применение при СТАРТЕ (до того, как классы прочли profiles.json и открыли партиции)
export function применитьОтложенноеВосстановление(): void {
  const ud = app.getPath('userData'), куда = join(ud, 'restore-pending'), файлы = join(куда, 'files')
  if (!existsSync(join(куда, 'ready.json'))) { if (existsSync(куда)) rmSync(куда, { recursive: true, force: true }); return }
  const запас = join(ud, `before-restore-${метка()}`)
  const унести = (отн: string) => { const тек = join(ud, отн); if (!existsSync(тек)) return; const в = join(запас, отн); mkdirSync(join(в, '..'), { recursive: true }); renameSync(тек, в) }
  try {
    for (const имя of ['profiles.json', 'settings.json', 'session.json', 'proxies.json', 'themes', 'avatars']) {
      if (!existsSync(join(файлы, имя))) continue
      унести(имя); renameSync(join(файлы, имя), join(ud, имя))
    }
    const п = join(файлы, 'Partitions')
    if (existsSync(п)) for (const имя of readdirSync(п)) { унести(`Partitions/${имя}`); mkdirSync(join(ud, 'Partitions'), { recursive: true }); renameSync(join(п, имя), join(ud, 'Partitions', имя)) }
    // секреты и куки применяются после готовности safeStorage/сессий (ниже)
    for (const имя of ['_secrets.json', '_cookies']) if (existsSync(join(файлы, имя))) renameSync(join(файлы, имя), join(куда, имя))
    rmSync(join(куда, 'ready.json'), { force: true }); rmSync(файлы, { recursive: true, force: true })
  } catch (e) { console.error('[копии] восстановление не завершено, прежние данные в', запас); rmSync(join(куда, 'ready.json'), { force: true }) }
}
export async function применитьСекретыИКуки(секреты: Секреты, библиотека: Библиотека): Promise<void> {
  const ud = app.getPath('userData'), куда = join(ud, 'restore-pending')
  if (!existsSync(куда)) return
  try {
    const с = join(куда, '_secrets.json')
    if (existsSync(с)) { const j = JSON.parse(await readFile(с, 'utf8')) as { секреты: string; прокси: Record<string, string> }; if (секреты.доступно()) секреты.залить(j.секреты); библиотека.залитьПароли(j.прокси ?? {}) }
    const к = join(куда, '_cookies')
    if (existsSync(к)) for (const имя of readdirSync(к)) {
      const id = Number(имя.replace(/\.json$/, '')); if (!Number.isInteger(id)) continue
      const ses = session.fromPartition(`persist:profile-${id}`)
      for (const c of JSON.parse(await readFile(join(к, имя), 'utf8')) as Electron.Cookie[]) {
        try { await ses.cookies.set({ url: `${c.secure ? 'https' : 'http'}://${(c.domain ?? '').replace(/^\./, '')}${c.path ?? '/'}`, name: c.name, value: c.value, ...(c.hostOnly ? {} : { domain: c.domain }), path: c.path, secure: c.secure, httpOnly: c.httpOnly, expirationDate: c.expirationDate, sameSite: c.sameSite }) } catch { /* битая запись куки — пропускаем */ }
      }
    }
  } catch { console.error('[копии] секреты/куки восстановлены не полностью') }
  rmSync(куда, { recursive: true, force: true })
}
export { ОшибкаКопии }
