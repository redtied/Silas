// Мост Pro: лицензия и покупка. Отвечает только окну настроек (settings.html) и только после входа по номеру: прелоад у внутренних
// страниц один, мост видят все, но main проверяет адрес фрейма-отправителя — подделать его из страницы нельзя.
// Наружу, на страницу, не уходят: номер, его хэш, идентификатор заявки и сам ключ (кроме случая, когда человек сам вставил его в поле).
import { type ВПН } from './vpn'
import type { Сценарии } from './skripty'
import type { ЛокальныйAPI } from './api'
import type { Чат } from './chat'
import { ipcMain, clipboard, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import type { ИтогВводаКлюча, СостояниеПокупки, СостояниеЛицензии } from '../shared/pro'
import type { Лицензия } from './license'
import type { Покупка } from './pay-order'
import { слово } from '../shared/i18n'

const СТРАНИЦА = pathToFileURL(join(__dirname, '../startpage/settings.html')).href
// Чат живёт в двух местах: в разделе Pro настроек и в боковой панели (startpage/chat.html). Поэтому у его каналов
// отправителей двое, а у всего остального Pro — по-прежнему один.
const СТРАНИЦА_ЧАТА = pathToFileURL(join(__dirname, '../startpage/chat.html')).href
// Панель профиля тоже спрашивает СПИСОК конфигов ВПН: он теперь выбирается там же, где прокси. Отдаём ей только
// список (имена и адреса узлов) — ни конфигов, ни ключей в нём нет, они не уходят со страницы никогда.
const СТРАНИЦА_ПРОФИЛЯ = pathToFileURL(join(__dirname, '../startpage/profile.html')).href
const ТИКЕР = /^[A-Z0-9]{2,10}$/

export function подключитьPro(
  лицензия: Лицензия, покупка: Покупка, вошёл: () => boolean, профильОкна: (wc: WebContents) => number,
  впн: ВПН, сценарии: Сценарии, api: ЛокальныйAPI, чат: Чат,
  // Запуск сценария в АКТИВНОЙ странице того окна, из настроек которого нажали: окно знает свою вкладку, мост — нет
  запуститьСценарий: (из: WebContents, имя: string) => Promise<{ ok: true; ответ: string } | { ошибка: string }>,
): void {
  const наша = (e: IpcMainInvokeEvent) => вошёл() && (e.senderFrame?.url ?? '').split(/[?#]/)[0] === СТРАНИЦА
  const чатная = (e: IpcMainInvokeEvent) => {
    const u = (e.senderFrame?.url ?? '').split(/[?#]/)[0]
    return вошёл() && (u === СТРАНИЦА || u === СТРАНИЦА_ЧАТА)
  }
  const пусто: СостояниеЛицензии = { статус: 'free', до: null, проверкаЕсть: false, датаСтранная: false }
  const чужой: СостояниеПокупки = { настроено: false, заявка: null, ошибка: 'source' }

  ipcMain.handle(КАНАЛ.нProЛицензия, (e) => (наша(e) ? лицензия.состояние() : пусто))
  ipcMain.handle(КАНАЛ.нProКлюч, (e, ключ: unknown): Promise<ИтогВводаКлюча> | ИтогВводаКлюча => (наша(e) && typeof ключ === 'string' ? лицензия.ввести(ключ.slice(0, 600)) : { ошибка: 'source' }))
  // «Вставить»: буфер читает main и отдаёт только то, что по форме может быть ключом — остальное содержимое буфера странице не нужно
  ipcMain.handle(КАНАЛ.нProВставить, async (e) => {
    if (!наша(e)) return ''
    const т = (await clipboard.readText()).replace(/[\s"'«»]/g, '').slice(0, 300)
    return /^[A-Za-z0-9_-]+$/.test(т) ? т : ''
  })
  ipcMain.handle(КАНАЛ.нProПокупка, (e) => (наша(e) ? покупка.состояние() : чужой))
  ipcMain.handle(КАНАЛ.нProМеню, (e) => (наша(e) ? покупка.меню(профильОкна(e.sender)) : { ошибка: 'source' }))
  ipcMain.handle(КАНАЛ.нProСоздать, (e, asset: unknown, network: unknown, тариф: unknown) =>
    наша(e) && typeof asset === 'string' && ТИКЕР.test(asset) && typeof network === 'string' && ТИКЕР.test(network) && typeof тариф === 'string' && /^[a-z0-9_-]{1,16}$/.test(тариф)
      ? покупка.создать(asset, network, тариф, профильОкна(e.sender)) : чужой)
  ipcMain.handle(КАНАЛ.нProПроверить, async (e) => (наша(e) ? покупка.состояние(await покупка.проверить()) : чужой))
  ipcMain.handle(КАНАЛ.нProЗабыть, (e) => (наша(e) ? покупка.забыть() : чужой))
  ipcMain.handle(КАНАЛ.нProСкопировать, (e, что: unknown) => (наша(e) ? покупка.скопировать(что) : false))

  // --- VPN: свои конфиги WireGuard (main/vpn.ts) ---
  // Pro-фича, поэтому и живёт в этом мосте. Список отдаём БЕЗ конфигов: приватный ключ на страницу не уходит.
  // Туннель больше не системный: он поднимается внутри профиля и живёт, пока у профиля есть вкладки (main/vpn.ts).
  // Поэтому «включён» здесь — это «какой профиль прямо сейчас ходит через этот конфиг», а не состояние службы Windows.
  const проВПН = async () => (await лицензия.состояние()).статус === 'pro'
  const списокВпнМожно = (e: IpcMainInvokeEvent) => {
    const u = (e.senderFrame?.url ?? '').split(/[?#]/)[0]
    return вошёл() && (u === СТРАНИЦА || u === СТРАНИЦА_ПРОФИЛЯ)
  }
  ipcMain.handle(КАНАЛ.нВпнСписок, async (e) => {
    if (!списокВпнМожно(e)) return { pro: false, клиент: '', список: [] }
    const живые = впн.живые()
    const список = впн.список().map((з) => ({ ...з, включён: живые.some((ж) => ж.имя === з.имя) }))
    // «клиент» остался в ответе ради старой страницы: теперь это путь к нашему помощнику, а не к чужому клиенту
    return { pro: await проВПН(), клиент: впн.естьПомощник() ? 'wireproxy' : '', список }
  })
  ipcMain.handle(КАНАЛ.нВпнЖивые, (e) => (наша(e) ? впн.живые() : []))
  ipcMain.handle(КАНАЛ.нВпнДобавить, async (e, имя: unknown, конфиг: unknown) => {
    if (!наша(e)) return { ошибка: 'source' }
    if (!(await проВПН())) return { ошибка: слово('m.bridge-pro.etoVozmozhnostPro') }
    return впн.добавить(имя, конфиг)
  })
  ipcMain.handle(КАНАЛ.нВпнУбрать, (e, имя: unknown) => { if (наша(e)) впн.убрать(имя) })

  // --- сценарии автоматизации (main/skripty.ts) и локальный API (main/api.ts) ---
  // Сценарий — это код самого человека в его же странице, поэтому Pro-гейт стоит на хранении и запуске, а не на чтении
  ipcMain.handle(КАНАЛ.нСценарии, (e) => (наша(e) ? сценарии.все() : []))
  ipcMain.handle(КАНАЛ.нСценарийЗаписать, async (e, имя: unknown, код: unknown) => {
    if (!наша(e)) return { ошибка: 'source' }
    if (!(await проВПН())) return { ошибка: слово('m.bridge-pro.etoVozmozhnostPro') }
    return сценарии.записать(имя, код)
  })
  ipcMain.handle(КАНАЛ.нСценарийУбрать, (e, имя: unknown) => { if (наша(e)) сценарии.убрать(имя) })
  ipcMain.handle(КАНАЛ.нСценарийЗапустить, async (e, имя: unknown) => {
    if (!наша(e)) return { ошибка: 'source' }
    if (!(await проВПН())) return { ошибка: слово('m.bridge-pro.etoVozmozhnostPro') }
    return запуститьСценарий(e.sender, String(имя ?? ''))
  })
  ipcMain.handle(КАНАЛ.нApiСост, (e) => (наша(e) ? api.состояние() : { включён: false, порт: 0, токен: '' }))
  ipcMain.handle(КАНАЛ.нApiВключить, async (e, вкл: unknown, порт: unknown) => {
    if (!наша(e)) return { ошибка: 'source' }
    if (вкл !== true) { api.выключить(); return { ok: true } }
    if (!(await проВПН())) return { ошибка: слово('m.bridge-pro.etoVozmozhnostPro') }
    return api.включить(Number.isInteger(порт) ? (порт as number) : undefined)
  })
  ipcMain.handle(КАНАЛ.нApiТокен, async (e) => (наша(e) && (await проВПН()) ? api.сменитьТокен() : { ошибка: 'source' }))

  // --- P2P-чат на Nostr (main/chat.ts) ---
  // Приватный ключ наружу уходит ровно одним путём: «скопировать nsec» — и то через буфер обмена в main, а не в ответе
  ipcMain.handle(КАНАЛ.нЧатСост, async (e) => {
    if (!чатная(e)) return null
    if (await проВПН()) void чат.подключить()
    return чат.состояние()
  })
  ipcMain.handle(КАНАЛ.нЧатКлюч, async (e) => (чатная(e) && (await проВПН()) ? чат.создатьКлюч() : { ошибка: 'source' }))
  // nsec вводится ТОЛЬКО в настройках: приватный ключ не место вставлять мимоходом в узкую боковую панель
  ipcMain.handle(КАНАЛ.нЧатКлючВвести, async (e, nsec: unknown) => (наша(e) && (await проВПН()) ? чат.ввестиКлюч(nsec) : { ошибка: 'source' }))
  ipcMain.handle(КАНАЛ.нЧатКлючСкопировать, (e) => {
    if (!наша(e)) return false
    const n = чат.приватныйNsec()
    if (!n) return false
    clipboard.writeText(n)
    return true
  })
  ipcMain.handle(КАНАЛ.нЧатРелеи, (e, список: unknown) => { if (наша(e)) чат.задатьРелеи(список) })
  ipcMain.handle(КАНАЛ.нЧатСобеседник, (e, npub: unknown) => (чатная(e) ? чат.задатьСобеседника(npub) : { ошибка: 'source' }))
  ipcMain.handle(КАНАЛ.нЧатОтправить, async (e, текст: unknown, кому: unknown) => (чатная(e) && (await проВПН()) ? чат.отправить(текст, кому) : { ошибка: 'source' }))
  ipcMain.handle(КАНАЛ.нЧатОчистить, (e) => { if (наша(e)) чат.очистить() })
  // Свой npub в буфер: он не секрет (его и надо отдать собеседнику), но в буфер пишет main — странице доступа к буферу не даём
  ipcMain.handle(КАНАЛ.нЧатNpub, (e) => {
    if (!чатная(e)) return false
    const n = чат.состояние().npub
    if (!n) return false
    clipboard.writeText(n)
    return true
  })
  // Список собеседников. Pro спрашиваем только там, где уходит сеть: смотреть и подписывать своих людей человек
  // вправе и после того, как подписка кончилась, — иначе истёкший ключ отнимал бы доступ к собственной переписке.
  ipcMain.handle(КАНАЛ.нЧатДобавить, async (e, npub: unknown, имя: unknown) => (чатная(e) && (await проВПН()) ? чат.добавитьКонтакта(npub, имя) : { ошибка: 'source' }))
  ipcMain.handle(КАНАЛ.нЧатИмя, (e, npub: unknown, имя: unknown) => { if (чатная(e)) чат.переименовать(npub, имя) })
  ipcMain.handle(КАНАЛ.нЧатУбрать, (e, npub: unknown) => { if (чатная(e)) чат.удалитьКонтакта(npub) })
  ipcMain.handle(КАНАЛ.нЧатВыбрать, (e, npub: unknown) => { if (чатная(e)) чат.выбрать(npub) })
}
