// Мост истории и закладок. Правила те же, что у паролей (bridge-passwords.ts):
//  1. профиль берём у ОТПРАВИТЕЛЯ (какое окно спросило), а не из того, что прислала страница;
//  2. наружу отдаём только НАШИМ страницам (file:): сайту знать, что человек открывал, нечего и незачем;
//  3. список чужого профиля наша страница получить может — она сама показывает профиль, который человек выбрал
//     в настройках, но только по целому числу id и только после входа по номеру.
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import type { История } from './history'
import type { Окна } from './okna'

const ПАПКА_СТРАНИЦ = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const наша = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА_СТРАНИЦ)

export function подключитьИсторию(история: История, окна: Окна): void {
  const можно = (e: IpcMainInvokeEvent) => наша(e) && окна.общее.аккаунт.вошёл()
  const цел = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0)

  ipcMain.handle(КАНАЛ.нИстория, (e, id: unknown, поиск: unknown) => {
    if (!можно(e) || !цел(id)) return []
    return история.история(цел(id), typeof поиск === 'string' ? поиск : '')
  })
  ipcMain.handle(КАНАЛ.нИсторияУбрать, (e, id: unknown, url: unknown) => {
    if (!можно(e) || !цел(id) || typeof url !== 'string') return
    история.убратьИсторию(цел(id), url)
  })
  ipcMain.handle(КАНАЛ.нИсторияОчистить, (e, id: unknown) => {
    if (!можно(e) || !цел(id)) return
    история.очистить(цел(id))
  })
  ipcMain.handle(КАНАЛ.нЗакладки, (e, id: unknown) => (можно(e) && цел(id) ? история.закладки(цел(id)) : []))
  ipcMain.handle(КАНАЛ.нЗакладкуУбрать, (e, id: unknown, url: unknown) => {
    if (!можно(e) || !цел(id) || typeof url !== 'string') return
    история.убратьЗакладку(цел(id), url)
  })

  // «В закладки» для ТЕКУЩЕЙ вкладки: адрес и заголовок берёт main сам — страница их не присылает и прислать не может
  ipcMain.handle(КАНАЛ.нЗакладкуПереключить, (e) => {
    const о = окна.поSender(e.sender)
    if (!о || !окна.общее.аккаунт.вошёл()) return false
    return о.закладкуТекущей()
  })
  ipcMain.handle(КАНАЛ.нЗакладкаЛиТекущая, (e) => {
    const о = окна.поSender(e.sender)
    return о ? о.вЗакладкахЛиТекущая() : false
  })

  // Открыть ссылку из истории или закладок. Только http(s) и только в профиле ТОГО окна, где нажали: открывать чужой
  // профиль по просьбе страницы нельзя — это и склейка аккаунтов, и выход мимо прокси того профиля.
  ipcMain.on(КАНАЛ.нОткрытьВВкладке, (e, url: unknown) => {
    const о = окна.поSender(e.sender)
    if (!о || !окна.общее.аккаунт.вошёл() || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
    о.вкладки.создать(url)
  })
}
