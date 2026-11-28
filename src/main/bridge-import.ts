// Мост импорта профилей из других антидетектов (разбор — в import-profiles.ts).
//
// ДВА ШАГА, И ЭТО ВАЖНО. Сначала «посмотреть» (разбор и показ: что поняли, чего не поняли, что сознательно не
// переносим), и только потом «создать». Импорт сорока чужих профилей — необратимая штука, и человек должен увидеть,
// что получится, ДО того, как оно появится.
//
// ТЕКСТ ФАЙЛА ОСТАЁТСЯ В MAIN. Странице отдаём только разбор без паролей: пароль прокси из чужого файла — секрет,
// и он уходит прямо в secrets.bin (DPAPI), минуя страницу, журнал и ответы IPC.
import { ipcMain, dialog, session, type IpcMainInvokeEvent } from 'electron'
import { readFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import { разобратьИмпорт, type РазобранныйПрофиль } from './import-profiles'
import type { Профили } from './profiles'
import type { Секреты } from './secrets'
import type { Настройки } from './settings'
import type { Окна } from './okna'
import { слово } from '../shared/i18n'

const ПАПКА = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const наша = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА)
const МАКС_ФАЙЛ = 40 * 1024 * 1024 // 40 МБ: выгрузка с куками на сотню профилей столько и весит, больше — это не профили

export function подключитьИмпорт(d: { профили: Профили; секреты: Секреты; настройки: Настройки; окна: Окна }): void {
  const { профили, секреты, настройки, окна } = d
  // Текст выбранного файла живёт здесь до создания профилей: гонять мегабайты через IPC дважды незачем
  let буфер: { текст: string; путь: string } | null = null

  const безПаролей = (п: РазобранныйПрофиль) => ({
    name: п.name, proxy: п.proxy ? { tip: п.proxy.tip, host: п.proxy.host, port: п.proxy.port, login: п.proxy.login } : undefined,
    естьПароль: !!п.proxyParol, куки: п.cookies?.length ?? 0,
    понято: п.понято, неПонято: п.неПонято, неПереносим: п.неПереносим,
  })

  ipcMain.handle(КАНАЛ.нИмпортВыбрать, async (e) => {
    if (!наша(e) || !окна.общее.аккаунт.вошёл()) return { ошибка: 'istochnik' }
    const окно = окна.поSender(e.sender)?.окно
    const р = await (окно ? dialog.showOpenDialog(окно, { properties: ['openFile'], filters: [{ name: слово('m.bridge-import.vygruzkaProfileyJson'), extensions: ['json', 'txt'] }], title: слово('m.bridge-import.faylVygruzkiIzDrugogo') })
      : dialog.showOpenDialog({ properties: ['openFile'] }))
    if (р.canceled || !р.filePaths[0]) return { ошибка: 'otmena' }
    const путь = р.filePaths[0]
    try {
      if (statSync(путь).size > МАКС_ФАЙЛ) return { ошибка: слово('m.bridge-import.faylBolshe40Mb') }
      const текст = await readFile(путь, 'utf8')
      буфер = { текст, путь }
      const раз = разобратьИмпорт(текст)
      return { источник: раз.источник, путь, ошибки: раз.ошибки, профили: раз.профили.map(безПаролей) }
    } catch (ош) {
      буфер = null
      return { ошибка: ош instanceof Error ? ош.message.slice(0, 160) : слово('m.bridge-import.faylNeProchitalsya') }
    }
  })

  /**
   * То же самое, но текстом из поля «вставь выгрузку». Так же устроен импорт куки в профиле: человек чаще копирует
   * содержимое, чем ищет файл, да и файл не всегда есть под рукой (например, выгрузка пришла в сообщении).
   * Предел меньше, чем у файла: мегабайты через буфер обмена никто не вставляет, а IPC с таким телом стоит дорого.
   */
  ipcMain.handle(КАНАЛ.нИмпортТекст, (e, текст: unknown) => {
    if (!наша(e) || !окна.общее.аккаунт.вошёл()) return { ошибка: 'istochnik' }
    if (typeof текст !== 'string' || !текст.trim()) return { ошибка: 'otmena' }
    if (текст.length > 8 * 1024 * 1024) return { ошибка: слово('m.bridge-import.slishkomMnogoTekstaVyberi') }
    буфер = { текст, путь: '' }
    const раз = разобратьИмпорт(текст)
    return { источник: раз.источник, путь: '', ошибки: раз.ошибки, профили: раз.профили.map(безПаролей) }
  })

  /**
   * Создать профили по разбору ТОГО ЖЕ файла. Текст перечитываем и разбираем здесь заново: то, что показала страница,
   * мы не принимаем обратно как данные — иначе страница могла бы подсунуть чужой прокси или куки.
   */
  ipcMain.handle(КАНАЛ.нИмпортСоздать, async (e, индексы: unknown) => {
    if (!наша(e) || !окна.общее.аккаунт.вошёл() || !буфер) return { создано: 0, ошибки: [слово('m.bridge-import.faylNeVybran')] }
    const раз = разобратьИмпорт(буфер.текст)
    const нужные = Array.isArray(индексы) ? new Set(индексы.filter((x): x is number => Number.isInteger(x))) : null
    const н = настройки.получить().новыйПрофиль
    const ошибки: string[] = []
    let создано = 0, сКуки = 0
    for (let i = 0; i < раз.профили.length; i++) {
      if (нужные && !нужные.has(i)) continue
      const п = раз.профили[i]
      try {
        // Режим и остальные умолчания — наши (из настроек «новый профиль»): чужой файл задаёт данные, а не наши правила
        const профиль = профили.создать(п.name, {
          режим: н.режим, sinhroPoyas: н.sinhroPoyas !== false, sinhroYazyk: н.sinhroYazyk !== false,
          skrytWebrtc: н.skrytWebrtc !== false, geoPoStrane: н.geoPoStrane !== false, clientHints: н.clientHints !== false, fp: н.fp,
        }, п.proxy ? { proxy: п.proxy } : undefined)
        // Пароль прокси — сразу в секреты, в profiles.json он не попадает
        if (п.proxy && п.proxyParol) { try { секреты.задать(профиль.id, 'proxyParol', п.proxyParol) } catch { ошибки.push(слово('m.bridge-import.parolProksiNeSohranilsya', { name: String(п.name) })) } }
        // Отпечаток: переносим только то, что у нас настраивается и не ломает согласованность
        const fp = { ...(профиль.fp ?? {}) }
        if (п.languages?.length) fp.languages = п.languages
        if (п.timezone) fp.timezone = п.timezone
        if (п.screen) fp.screen = п.screen
        if (п.cores) fp.cores = п.cores
        if (п.memory) fp.memory = п.memory
        профили.задатьОтпечаток(профиль.id, fp)
        if (п.gruppa) профили.задатьГруппу(профиль.id, п.gruppa)
        if (п.notes) профили.задатьЗаметки(профиль.id, п.notes)
        // Куки, если они были внутри выгрузки: кладём в партицию ЭТОГО профиля
        if (п.cookies?.length) {
          const ses = session.fromPartition(`persist:profile-${профиль.id}`)
          let легло = 0
          for (const c of п.cookies) {
            const к = чистаяКука(c)
            if (!к) continue
            try { await ses.cookies.set(к); легло++ } catch { /* кука не подошла — остальные это не отменяет */ }
          }
          if (легло) сКуки++
        }
        создано++
      } catch (ош) {
        ошибки.push(`${п.name}: ${ош instanceof Error ? ош.message.slice(0, 100) : слово('m.bridge-import.neSozdalsya')}`)
      }
    }
    профили.приИзменении?.()
    return { создано, сКуки, ошибки: [...раз.ошибки, ...ошибки].slice(0, 10) }
  })
}

/** Кука из чужого файла — только понятные поля и только http(s). Имена полей у всех одинаковые, это формат самого Chrome. */
function чистаяКука(c: unknown): Electron.CookiesSetDetails | null {
  if (!c || typeof c !== 'object') return null
  const о = c as Record<string, unknown>
  const name = typeof о.name === 'string' ? о.name.slice(0, 256) : ''
  const domain = typeof о.domain === 'string' ? о.domain.replace(/^\./, '').slice(0, 253) : ''
  if (!name || !domain) return null
  const path = typeof о.path === 'string' && о.path.startsWith('/') ? о.path.slice(0, 256) : '/'
  const secure = о.secure === true
  const url = `${secure ? 'https' : 'http'}://${domain}${path}`
  const срок = Number(о.expirationDate ?? о.expires ?? 0)
  return {
    url, name, value: typeof о.value === 'string' ? о.value.slice(0, 4096) : '', domain: о.hostOnly === true ? undefined : '.' + domain,
    path, secure, httpOnly: о.httpOnly === true,
    ...(срок > Date.now() / 1000 ? { expirationDate: Math.min(срок, Date.now() / 1000 + 400 * 86400) } : {}),
    ...(о.sameSite === 'no_restriction' || о.sameSite === 'unspecified' ? {} : typeof о.sameSite === 'string' ? { sameSite: о.sameSite === 'lax' ? 'lax' as const : о.sameSite === 'strict' ? 'strict' as const : 'no_restriction' as const } : {}),
  }
}
