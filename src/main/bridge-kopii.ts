// Мост резервных копий: только страница settings.html и только после ввода номера Silas. Пути и пароль приходят от страницы, но
// путь файла для восстановления main берёт из своего диалога (страница путь не придумывает: выбранный путь запоминается тут).
import { ipcMain, dialog, app, type BaseWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import { ОшибкаКопии, РАСШИРЕНИЕ_КОПИИ } from './backup-core'
import type { Копии } from './backup'
import type { Настройки } from './settings'
import { слово } from '../shared/i18n'

const ПАПКА = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const текст = (e: unknown) => (e instanceof ОшибкаКопии ? e.message : e instanceof Error && e.message === 'занято' ? слово('m.bridge-kopii.drugayaKopiyaEscheDelaetsya') : e instanceof Error ? e.message.slice(0, 200) : слово('chat.copyFail'))

export function подключитьКопии(к: Копии, настройки: Настройки, вошёл: () => boolean, окноПо: (wc: WebContents) => BaseWindow | undefined): void {
  const можно = (e: IpcMainInvokeEvent) => (e.senderFrame?.url ?? '').startsWith(ПАПКА + 'settings.html') && вошёл()
  let выбранный: string | null = null // файл, который человек выбрал нашим диалогом
  ipcMain.handle(КАНАЛ.нКопииДанные, async (e) => {
    if (!можно(e)) return null
    return { оценка: await к.оценка(), копии: настройки.получить().копии ?? { авто: true, хранить: 7 }, папка: к.папка() }
  })
  ipcMain.handle(КАНАЛ.нКопииЗадать, (e, п: unknown) => { if (можно(e) && п && typeof п === 'object') настройки.задать({ копии: п as never }) })
  ipcMain.handle(КАНАЛ.нКопииПапка, async (e) => {
    if (!можно(e)) return null
    const о = окноПо(e.sender), р = await dialog.showOpenDialog(о!, { properties: ['openDirectory', 'createDirectory'], defaultPath: к.папка() })
    if (р.canceled || !р.filePaths[0]) return null
    настройки.задать({ копии: { папка: р.filePaths[0] } as never }); return р.filePaths[0]
  })
  ipcMain.handle(КАНАЛ.нКопииЛёгкая, async (e) => { if (!можно(e)) return { ошибка: слово('m.bridge-kopii.nedopustimyyIstochnik') }; try { return await к.лёгкая(false) } catch (x) { return { ошибка: текст(x) } } })
  ipcMain.handle(КАНАЛ.нКопииПолная, async (e, пароль: unknown) => { if (!можно(e) || typeof пароль !== 'string') return { ошибка: слово('m.bridge-kopii.nedopustimyyIstochnik') }; try { return await к.полная(пароль) } catch (x) { return { ошибка: текст(x) } } })
  ipcMain.handle(КАНАЛ.нКопииВыбрать, async (e) => {
    if (!можно(e)) return { ошибка: слово('m.bridge-kopii.nedopustimyyIstochnik') }
    const р = await dialog.showOpenDialog(окноПо(e.sender)!, { properties: ['openFile'], defaultPath: к.папка(), filters: [{ name: 'Silas backup', extensions: [РАСШИРЕНИЕ_КОПИИ.slice(1)] }] })
    if (р.canceled || !р.filePaths[0]) return null
    try { const с = await к.сводка(р.filePaths[0]); выбранный = р.filePaths[0]; return { путь: р.filePaths[0], ...с } } catch (x) { return { ошибка: текст(x) } }
  })
  ipcMain.handle(КАНАЛ.нКопииВосстановить, async (e, путь: unknown, пароль: unknown) => {
    if (!можно(e) || typeof путь !== 'string' || путь !== выбранный) return { ошибка: слово('m.bridge-kopii.snachalaVyberiFaylKopii') }
    try {
      await к.подготовитьВосстановление(путь, typeof пароль === 'string' ? пароль : undefined)
      setTimeout(() => { app.relaunch(); app.exit(0) }, 600) // применится при старте, до открытия любых данных
      return { ok: true }
    } catch (x) { return { ошибка: текст(x), парольНужен: x instanceof ОшибкаКопии && x.код === 'parol' } }
  })
}
