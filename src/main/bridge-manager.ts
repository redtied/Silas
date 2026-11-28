// Мост менеджера «Все профили»: данные строк, место на диске, сон и очистка кэша. Только из наших внутренних страниц.
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import type { ДанныеМенеджера } from '../shared/ipc'
import type { Профили } from './profiles'
import type { Окна } from './okna'
import type { Настройки } from './settings'
import type { Сон } from './sleep'
import type { Место } from './disk'
import type { Библиотека } from './proxies'
import type { Секреты } from './secrets'
import { проверитьПрокси } from './proxycheck'

const ПАПКА = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const наша = (e: IpcMainInvokeEvent | IpcMainEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА)

export function подключитьМенеджер(d: { профили: Профили; вкладки: Окна; настройки: Настройки; сон: Сон; место: Место; библиотека: Библиотека; секреты: Секреты }): void {
  const { профили, вкладки, настройки, сон, место, библиотека, секреты } = d
  ipcMain.on(КАНАЛ.нМенОткрыть, (e) => { if (наша(e)) вкладки.открытьМенеджер() })
  ipcMain.on(КАНАЛ.нМенВыбрать, (e, id: unknown) => { if (наша(e) && вкладки.общее.аккаунт.вошёл() && Number.isInteger(id)) вкладки.выбратьПрофиль(id as number) })
  ipcMain.handle(КАНАЛ.нМенДанные, (e): ДанныеМенеджера => {
    if (!наша(e)) return { строки: [], avatarsUrl: '', живых: 0, потолок: 0 }
    const живые = new Set(вкладки.живые())
    return {
      avatarsUrl: профили.avatarsUrl(), живых: живые.size, потолок: настройки.получить().сон.потолок,
      строки: профили.все().map((p) => ({
        id: p.id, name: p.name, mode: p.mode, metka: p.metka, avatar: p.avatar,
        proxy: p.proxy && p.proxy.tip !== 'net' ? `${p.proxyGeo?.countryCode ? p.proxyGeo.countryCode + ' · ' : ''}${p.proxy.host}` : '',
        tabs: вкладки.числоВкладок(p.id),
        состояние: p.id === вкладки.активныйПрофильId() ? 'aktiven' : живые.has(p.id) ? 'zhivoy' : 'spit',
        gruppa: p.gruppa ?? '', notes: p.notes ?? '', poslednijVhod: p.poslednijVhod ?? 0,
      })),
    }
  })
  // Место считается по требованию и только для запрошенных (видимых) строк; по 40 за вызов — страница не должна повесить main
  ipcMain.handle(КАНАЛ.нМенМесто, async (e, ids: unknown) => {
    const р: Record<number, number> = {}
    if (!наша(e) || !Array.isArray(ids)) return р
    for (const id of ids.slice(0, 40)) if (Number.isInteger(id)) р[id] = await место.профиль(id)
    return р
  })
  ipcMain.handle(КАНАЛ.нМенСон, (e, id: unknown) => (наша(e) && Number.isInteger(id) ? сон.уснуть(id as number) : false))
  ipcMain.handle(КАНАЛ.нМенСонВсех, (e) => (наша(e) ? сон.уснутьВсех() : 0))
  ipcMain.handle(КАНАЛ.нМенКэш, async (e, id: unknown) => { if (наша(e) && Number.isInteger(id)) await сон.очиститьКэш(id as number) })
  ipcMain.handle(КАНАЛ.нМенКэшСпящих, (e) => (наша(e) ? сон.очиститьКэшСпящих() : 0))

  // --- массовые операции (выбранные строки менеджера) ---
  // Все они проверяют вход по номеру: это правки профилей, а не чтение. Потолок на пачку — 200: больше за один раз
  // и не нужно, и опасно (удаление необратимо), а страница рисует выбор из того же списка.
  const пачка = (e: IpcMainInvokeEvent, ids: unknown): number[] =>
    наша(e) && вкладки.общее.аккаунт.вошёл() && Array.isArray(ids)
      ? [...new Set(ids.filter((x): x is number => Number.isInteger(x) && x > 0))].slice(0, 200)
      : []

  // Усыпляем по очереди, а не Promise.all: десять профилей разом снимают десять наборов вкладок, и на слабой машине
  // это заметный провал — последовательно дольше, но без рывка
  ipcMain.handle(КАНАЛ.нМенСонПачка, async (e, ids: unknown) => {
    let сколько = 0
    for (const id of пачка(e, ids)) if (await сон.уснуть(id)) сколько++
    return сколько
  })

  ipcMain.handle(КАНАЛ.нМенГруппаПачка, (e, ids: unknown, группа: unknown) => {
    if (typeof группа !== 'string') return 0
    const свои = пачка(e, ids)
    for (const id of свои) профили.задатьГруппу(id, группа)
    if (свои.length) профили.приИзменении?.()
    return свои.length
  })

  // Прокси берём ИЗ БИБЛИОТЕКИ по id записи: так пароль остаётся в библиотеке и не копируется в каждый профиль.
  // bibId = 0 — снять прокси. Вкладки живых профилей при этом НЕ перезапускаем: правило прокси применяется при
  // подъёме вкладки, и человек, который раздал прокси сотне профилей, не ждёт, что сотня вкладок разом перезагрузится.
  ipcMain.handle(КАНАЛ.нМенПроксиПачка, (e, ids: unknown, bibId: unknown) => {
    const свои = пачка(e, ids)
    if (!свои.length) return { сколько: 0, живых: 0 }
    const снять = bibId === 0
    const з = снять ? null : (Number.isInteger(bibId) ? библиотека.найти(bibId as number) : undefined)
    if (!снять && !з) return { сколько: 0, живых: 0 }
    for (const id of свои) профили.задатьПроксиИзБиблиотеки(id, з ? { id: з.id, tip: з.tip, host: з.host, port: з.port, login: з.login } : null)
    профили.приИзменении?.()
    // Сколько из них сейчас живые: страница скажет человеку, что им нужен перезапуск, чтобы прокси применился
    const живые = new Set(вкладки.живые())
    return { сколько: свои.length, живых: свои.filter((id) => живые.has(id)).length }
  })

  /**
   * «Не склеились ли профили» — проверка внешнего IP у выбранных профилей.
   * САМАЯ ДОРОГАЯ ОШИБКА многоаккаунтной работы: два профиля с одного IP для сайта это один человек, и никакой
   * отпечаток этого не спасёт. Поэтому проверяем не «работает ли прокси», а СОВПАДАЮТ ли адреса — сравнение делает
   * страница, здесь только честные ответы по каждому профилю.
   * Проверяем по очереди: десяток одновременных проверок — это десяток сессий и запросов к стороннему сервису разом.
   */
  ipcMain.handle(КАНАЛ.нМенПроверитьIP, async (e, ids: unknown) => {
    const свои = пачка(e, ids).slice(0, 40) // сорок за раз: дальше человек ждёт минуту и думает, что всё повисло
    const вых: Record<number, { ok: boolean; ip: string; страна: string; ошибка: string; безПрокси: boolean }> = {}
    for (const id of свои) {
      const p = профили.найти(id)
      if (!p) continue
      const px = p.proxy && p.proxy.tip !== 'net' ? p.proxy : undefined
      // Пароль берём там, где он лежит: у прокси из библиотеки — в библиотеке, у своего — в секретах профиля
      const пароль = px ? (px.bibId !== undefined ? библиотека.пароль(px.bibId) : секреты.дать(id, 'proxyParol')) : null
      const р = await проверитьПрокси(px, пароль)
      if (р.ok && р.geo) профили.записатьГео(id, р.geo)
      вых[id] = { ok: !!р.ok, ip: р.geo?.ip ?? '', страна: р.geo?.countryCode ?? '', ошибка: р.ok ? '' : String(р.error ?? '').slice(0, 120), безПрокси: !px }
    }
    return вых
  })

  // Удаление необратимо, поэтому: активный профиль не удаляем (человек сидит в нём) и последний не удаляем
  // (браузеру негде открывать вкладки). Что не удалили — возвращаем числом, страница это показывает.
  ipcMain.handle(КАНАЛ.нМенУдалитьПачка, async (e, ids: unknown) => {
    const свои = пачка(e, ids)
    let удалено = 0, пропущено = 0
    for (const id of свои) {
      if (id === вкладки.активныйПрофильId() || профили.все().length <= 1) { пропущено++; continue }
      await вкладки.удалитьПрофиль(id)
      удалено++
    }
    return { удалено, пропущено }
  })
}
