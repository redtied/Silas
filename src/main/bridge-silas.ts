// Мост аккаунта Silas. Номер — единственный ключ, поэтому отдаём его только двум нашим страницам: welcome.html (вход и первый запуск)
// и settings.html (раздел «Аккаунт»). Стартовая и остальные внутренние страницы получают мост целиком (прелоад один), но main им не отвечает.
// Проверка по адресу фрейма-отправителя: сайт до file:// навигировать не может, а подделать senderFrame.url из страницы нельзя.
import { ipcMain, type BaseWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ, type ИтогАккаунта } from '../shared/ipc'
import type { АккаунтSilas } from './silas-account'

const ПАПКА = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const СТРАНИЦЫ = new Set(['welcome.html', 'settings.html'])
const наша = (e: IpcMainInvokeEvent) => {
  const u = e.senderFrame?.url ?? ''
  return u.startsWith(ПАПКА) && СТРАНИЦЫ.has(u.slice(ПАПКА.length).split(/[?#]/)[0])
}
const ЧТО = (в: unknown): 'tekushchij' | 'novyj' => (в === 'novyj' ? 'novyj' : 'tekushchij')

export interface ХодыАккаунта {
  окноПо(wc: WebContents): BaseWindow | undefined
  приВыходе(wc: WebContents): void // «Выйти»: поднять экран входа во всех окнах
  приВходе(wc: WebContents): void // вошли: убрать экран входа в ДРУГИХ окнах (в своём он закроется сам, с анимацией)
}

export function подключитьАккаунтSilas(а: АккаунтSilas, ходы: ХодыАккаунта): void {
  const источник: ИтогАккаунта = { ошибка: 'source' }
  // Ждём, пока номер ляжет на диск (запись под safeStorage асинхронная, seif.ts): «вошёл» говорим только после этого
  const итог = async (e: IpcMainInvokeEvent, обещание: Promise<ИтогАккаунта>): Promise<ИтогАккаунта> => { const р = await обещание; if ('ok' in р) ходы.приВходе(e.sender); return р }
  ipcMain.handle(КАНАЛ.нСиласСост, (e) => (наша(e) ? а.состояниеЭкрана() : { режим: 'vhod', естьНомер: true, proДо: null, подождать: 0 }))
  ipcMain.handle(КАНАЛ.нСиласНомер, (e) => (наша(e) ? а.номерДляПоказа() : null))
  ipcMain.handle(КАНАЛ.нСиласСоздать, (e) => (наша(e) ? а.создать() : ''))
  ipcMain.handle(КАНАЛ.нСиласПодтвердить, (e, ч: unknown) => (наша(e) && typeof ч === 'string' ? итог(e, а.подтвердить(ч.slice(0, 12))) : источник))
  ipcMain.handle(КАНАЛ.нСиласВойти, (e, н: unknown) => (наша(e) && typeof н === 'string' ? итог(e, а.войти(н.slice(0, 64))) : источник))
  ipcMain.handle(КАНАЛ.нСиласСкопировать, (e, что: unknown) => (наша(e) ? а.скопировать(ЧТО(что)) : false))
  ipcMain.handle(КАНАЛ.нСиласФайл, (e, что: unknown) => (наша(e) ? а.вФайл(ЧТО(что), ходы.окноПо(e.sender)) : 'oshibka'))
  ipcMain.handle(КАНАЛ.нСиласВыйти, (e) => { if (наша(e)) { а.выйти(); ходы.приВыходе(e.sender) } })
}
