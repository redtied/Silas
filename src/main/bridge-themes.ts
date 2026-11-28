// Мост тем и вида (раскладки): список, выбор, правки, импорт, экспорт; раскладка шапки/стартовой. Только из наших окон.
import { ipcMain, webContents, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import { проверитьВид } from '../shared/vid'
import { ВСТРОЕННЫЕ, ЭЛЕМЕНТЫ_ТОЧЕЧНЫЕ } from '../shared/theme'
import type { Темы } from './themes'
import type { Настройки } from './settings'
import { слово } from '../shared/i18n'

const ПАПКА = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const ВСЕ_НАШИ = pathToFileURL(join(__dirname, '..')).href + '/' // dist целиком: шапка (renderer/) и внутренние страницы (startpage/)
const наша = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА)
const нашеОкно = (e: IpcMainEvent | IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ВСЕ_НАШИ)

export function подключитьТемы(т: Темы, настройки: Настройки, начатьПравкуШапки: () => void, вернутьВНастройки: (элемент?: string) => void, начатьПравкуСтарта: () => boolean): void {
  ipcMain.handle(КАНАЛ.нСтартПравкаНачать, (e) => (наша(e) ? начатьПравкуСтарта() : false))
  // Готово/Отмена на стартовой: выключаем режим на ВСЕХ стартовых (скрытые вкладки тоже получили включение) и возвращаем в настройки
  ipcMain.on(КАНАЛ.стартПравкаКонец, (e) => {
    if (!нашеОкно(e)) return
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.send(КАНАЛ.стартПравка, false)
    вернутьВНастройки()
  })
  // Правая кнопка по элементу в режиме «Настроить шапку»: открываем настройки на его точечных цветах. id — только из белого списка
  ipcMain.on(КАНАЛ.нТочечные, (e, id: unknown) => { if (нашеОкно(e) && typeof id === 'string' && (ЭЛЕМЕНТЫ_ТОЧЕЧНЫЕ as readonly string[]).includes(id)) вернутьВНастройки(id) })
  // Синхронно и без проверки отправителя: тема — не секрет, а прелоад окон нужна до первого кадра (шапка, меню — не из startpage)
  ipcMain.on(КАНАЛ.темаСинхр, (e) => { e.returnValue = т.текущая() })
  ipcMain.on(КАНАЛ.видСинхр, (e) => { e.returnValue = т.вид() })
  ipcMain.on(КАНАЛ.видЗадать, (e, в: unknown) => {
    if (!нашеОкно(e)) return
    т.задатьВид(в)
    т.почиститьКартинки()
  })
  ipcMain.handle(КАНАЛ.нВидКартинка, (e) => (наша(e) ? т.выбратьКартинку() : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.on(КАНАЛ.шапкаГотово, (e) => { if (нашеОкно(e)) вернутьВНастройки() })
  ipcMain.on(КАНАЛ.нШапкаПравка, (e) => { if (нашеОкно(e)) начатьПравкуШапки() })
  ipcMain.handle(КАНАЛ.нВидДать, (e) => (наша(e) ? т.вид() : null))
  ipcMain.handle(КАНАЛ.нТемыСписок, (e) => (наша(e) ? { темы: т.все(), текущая: т.текущая().imya, действующая: т.текущая(), фонБайт: т.текущая().fonStranicy ? т.размерФона(т.текущая().fonStranicy!.file) : 0, медиа: pathToFileURL(т.медиаПапка).href + '/', встроенные: ВСТРОЕННЫЕ.map((x) => x.imya) } : { темы: [], текущая: '' }))
  ipcMain.handle(КАНАЛ.нТемаВыбрать, (e, имя: unknown) => { if (наша(e) && typeof имя === 'string') т.выбрать(имя) })
  ipcMain.handle(КАНАЛ.нТемаПравка, (e, п: unknown) => (наша(e) && п && typeof п === 'object' ? т.править(п as never) : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.on(КАНАЛ.темаМедиа, (e) => { e.returnValue = pathToFileURL(т.медиаПапка).href + '/' })
  ipcMain.handle(КАНАЛ.нТемаФон, (e) => (наша(e) ? т.выбратьФон() : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.handle(КАНАЛ.нТемаКартинкаПов, (e, эл: unknown) => (наша(e) && typeof эл === 'string' ? т.выбратьКартинкуПоверхности(эл) : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.handle(КАНАЛ.нТемаСброс, (e) => { if (наша(e)) т.сбросить() })
  ipcMain.handle(КАНАЛ.нТемаСоздать, (e, имя: unknown, основа: unknown) => (наша(e) && typeof имя === 'string' ? т.создать(имя.slice(0, 40), основа === 'tekushchaya' ? 'tekushchaya' : 'zavod') : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.handle(КАНАЛ.нТемаДублировать, (e) => (наша(e) ? т.дублировать() : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.handle(КАНАЛ.нТемаПереименовать, (e, имя: unknown) => (наша(e) && typeof имя === 'string' ? т.переименовать(имя) : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.handle(КАНАЛ.нТемаУдалить, (e) => (наша(e) ? т.удалить() : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.handle(КАНАЛ.нТемыИмпорт, (e) => (наша(e) ? т.импортировать() : { ошибки: [слово('m.bridge-kopii.nedopustimyyIstochnik')] }))
  ipcMain.handle(КАНАЛ.нТемаЭкспорт, (e) => (наша(e) ? т.экспортировать() : false))
  ipcMain.handle(КАНАЛ.нТемыПапка, (e) => (наша(e) ? т.открытьПапку() : undefined))
}
