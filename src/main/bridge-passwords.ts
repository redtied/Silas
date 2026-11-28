// Мост менеджера паролей. Хранение — в passwords.ts, вопрос человеку — плашкой в шапке того окна, где живёт вкладка.
//
// ТРИ ПРАВИЛА, КОТОРЫЕ ЗДЕСЬ НЕЛЬЗЯ ОБОЙТИ:
//  1. хост берётся из адреса ОТПРАВИТЕЛЯ, а не из того, что прислала страница: иначе чужая вкладка попросила бы пароль
//     для любого сайта;
//  2. пароль сохраняется только после «Сохранить» от человека; вопрос без ответа через минуту гаснет как «нет»;
//  3. на страницу пароль уходит только для ЕЁ хоста и только в главный фрейм (это проверяет preload).
import { ipcMain, clipboard, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import { Пароли, хостПароля } from './passwords'
import type { Окна } from './okna'
import type { Настройки } from './settings'
import type { Пин } from './pin'
import { слово } from '../shared/i18n'

const ПАПКА_СТРАНИЦ = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const наша = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА_СТРАНИЦ)
const ЖИЗНЬ_ВОПРОСА = 60_000

interface Ждущий { профильId: number; host: string; login: string; пароль: string; таймер: ReturnType<typeof setTimeout> }
// Ждём выбора логина: пароль НЕ держим в этой записи, достанем из хранилища после выбора. Держать его в памяти,
// пока плашка висит минуту, незачем.
interface ЖдётВыбор { профильId: number; host: string; wc: WebContents; таймер: ReturnType<typeof setTimeout> }

export function подключитьПароли(пароли: Пароли, окна: Окна, настройки: Настройки, пин: Пин): void {
  const ждут = new Map<number, Ждущий>()
  const ждутВыбор = new Map<number, ЖдётВыбор>()
  let счётчик = 0

  const включено = () => настройки.получить().пароли !== false
  const профильОтправителя = (wc: WebContents): number | undefined => окна.профильПоWc(wc)

  // --- страница прислала введённую пару ---
  ipcMain.on(КАНАЛ.нПарольПредложить, (e: IpcMainEvent, логин: unknown, пароль: unknown) => {
    if (!включено() || typeof логин !== 'string' || typeof пароль !== 'string' || !пароль) return
    if (!окна.общее.аккаунт.вошёл()) return
    // Адрес берём у отправителя: страница могла бы прислать любой
    const host = хостПароля(e.senderFrame?.url ?? '')
    const профильId = профильОтправителя(e.sender)
    if (!host || профильId === undefined || профильId <= 0) return
    if (пароли.никогдаЛи(профильId, host)) return // человек сказал «тут меня не спрашивай» — молчим
    const сост = пароли.состояние(профильId, host, логин, пароль)
    if (сост === 'est') return // ровно этот пароль уже лежит — спрашивать не о чем
    const окно = окна.поSender(e.sender)
    if (!окно) return
    const id = ++счётчик
    const таймер = setTimeout(() => ждут.delete(id), ЖИЗНЬ_ВОПРОСА)
    taймерUnref(таймер)
    ждут.set(id, { профильId, host, login: логин, пароль, таймер })
    окно.спроситьПароль(id, host, логин, сост === 'drugoy')
  })

  // --- человек ответил ---
  ipcMain.on(КАНАЛ.нПарольОтвет, (e: IpcMainEvent, id: unknown, ok: unknown) => {
    if (!Number.isInteger(id)) return
    const з = ждут.get(id as number)
    if (!з) return
    // Отвечать может только шапка того окна, которое спрашивало
    if (!окна.список.some((о) => о.ui.webContents === e.sender)) return
    clearTimeout(з.таймер)
    ждут.delete(id as number)
    // «Никогда для этого сайта» — не просто «нет»: записываем решение, иначе вопрос всплывал бы на каждом входе
    if (ok === 'nikogda') { пароли.никогда(з.профильId, з.host, true); return }
    if (ok !== true) return
    try { пароли.сохранить(з.профильId, з.host, з.login, з.пароль) } catch (ош) {
      окна.поSender(e.sender)?.сказать(ош instanceof Error ? ош.message : слово('m.bridge-passwords.parolNeSohranen'))
    }
  })

  // --- автозаполнение: что подставить на этой странице ---
  ipcMain.handle(КАНАЛ.нПарольДляСтраницы, (e) => {
    if (!включено() || !окна.общее.аккаунт.вошёл()) return null
    const host = хостПароля(e.senderFrame?.url ?? '')
    const профильId = профильОтправителя(e.sender)
    if (!host || профильId === undefined || профильId <= 0) return null
    const один = пароли.дляХоста(профильId, host)
    if (один) return один
    // Логинов несколько — сами не выбираем (на одном сайте бывает рабочий и личный). Но и плашку сразу не показываем:
    // она всплывала бы на каждом заходе на сайт, даже когда человек просто читает страницу. Говорим странице «их
    // несколько» — она спросит, когда человек ткнёт в поле входа.
    return пароли.логиныХоста(профильId, host).length > 1 ? { несколько: true } : null
  })

  // --- человек ткнул в поле входа, а логинов на этом сайте несколько: спрашиваем, какой подставить ---
  ipcMain.on(КАНАЛ.нПарольСпроситьВыбор, (e: IpcMainEvent) => {
    if (!включено() || !окна.общее.аккаунт.вошёл()) return
    const host = хостПароля(e.senderFrame?.url ?? '')
    const профильId = профильОтправителя(e.sender)
    if (!host || профильId === undefined || профильId <= 0) return
    const логины = пароли.логиныХоста(профильId, host)
    if (логины.length < 2) return
    const окно = окна.поSender(e.sender)
    if (!окно) return
    // Уже спрашиваем про эту же вкладку — второй раз не спрашиваем
    for (const [, з] of ждутВыбор) if (з.wc === e.sender && з.host === host) return
    const id = ++счётчик
    const таймер = setTimeout(() => ждутВыбор.delete(id), ЖИЗНЬ_ВОПРОСА)
    taймерUnref(таймер)
    ждутВыбор.set(id, { профильId, host, wc: e.sender, таймер })
    окно.выборПароля(id, host, логины.slice(0, 4)) // больше четырёх в плашку не влезет, а свежие идут первыми
  })

  // --- человек выбрал, какой из логинов подставить ---
  ipcMain.on(КАНАЛ.нПарольВыбран, (e: IpcMainEvent, id: unknown, логин: unknown) => {
    if (!Number.isInteger(id) || typeof логин !== 'string') return
    const з = ждутВыбор.get(id as number)
    if (!з) return
    if (!окна.список.some((о) => о.ui.webContents === e.sender)) return // отвечает только шапка окна
    clearTimeout(з.таймер)
    ждутВыбор.delete(id as number)
    if (з.wc.isDestroyed()) return
    // Страница могла уйти на другой сайт, пока плашка висела: пароль отдаём только если хост ТОТ ЖЕ
    if (хостПароля(з.wc.getURL()) !== з.host) return
    const п = пароли.пароль(з.профильId, з.host, логин)
    if (п) з.wc.send(КАНАЛ.нПарольПодставить, { login: логин, пароль: п })
  })

  // --- экран настроек профиля ---
  ipcMain.handle(КАНАЛ.нПароли, (e, id: unknown) => (наша(e) && Number.isInteger(id) ? пароли.список(id as number) : []))
  ipcMain.handle(КАНАЛ.нПарольНикогдаСписок, (e, id: unknown) => (наша(e) && Number.isInteger(id) ? пароли.никогдаСписок(id as number) : []))
  ipcMain.handle(КАНАЛ.нПарольНикогда, (e, id: unknown, host: unknown, включить: unknown) => {
    if (!наша(e) || !Number.isInteger(id) || typeof host !== 'string') return
    пароли.никогда(id as number, host, включить === true)
  })
  ipcMain.handle(КАНАЛ.нПарольУбрать, (e, id: unknown, host: unknown, login: unknown) => {
    if (!наша(e) || !Number.isInteger(id) || typeof host !== 'string' || typeof login !== 'string') return
    пароли.убрать(id as number, host, login)
  })
  // Пароль не отдаём СТРАНИЦЕ даже по её просьбе: в буфер его кладёт main. Страница узнаёт только «получилось или нет».
  // И только при снятом ПИНе: «скопировать пароль» — тот самый быстрый путь, который ПИН и закрывает (main/pin.ts).
  ipcMain.handle(КАНАЛ.нПарольСкопировать, (e, id: unknown, host: unknown, login: unknown) => {
    if (!наша(e) || !окна.общее.аккаунт.вошёл() || !пин.открыто() || !Number.isInteger(id) || typeof host !== 'string' || typeof login !== 'string') return false
    const п = пароли.пароль(id as number, host, login)
    if (!п) return false
    clipboard.writeText(п)
    return true
  })
}

// unref у таймера есть не во всех типах окружения; вопрос не должен держать процесс живым
function taймерUnref(т: ReturnType<typeof setTimeout>): void { (т as unknown as { unref?: () => void }).unref?.() }
