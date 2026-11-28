// Мост для интерфейса браузера (шапка). Страницы сайтов сюда не попадают.
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { КАНАЛ, type SilasAPI, type СостояниеВкладок } from '../shared/ipc'
import { задатьЯзык } from '../shared/i18n'

// Язык интерфейса — ДО первого кадра и до скриптов страницы. Спрашиваем синхронно (как тему): половина надписей
// шапки вычисляется при загрузке модуля, и асинхронный ответ опоздал бы. Кладём его и в главный мир страницы:
// у бандла шапки своя копия словаря, и она читает эту переменную при запуске (shared/i18n.ts).
const язык: string = ipcRenderer.sendSync(КАНАЛ.языкСинхр)
задатьЯзык(язык)
webFrame.executeJavaScript(`window.__silasЯзык = ${JSON.stringify(язык)}`).catch(() => {})

const api: SilasAPI = {
  новаяВкладка: (url) => ipcRenderer.send(КАНАЛ.новаяВкладка, url),
  закрыть: (id) => ipcRenderer.send(КАНАЛ.закрыть, id),
  выбрать: (id) => ipcRenderer.send(КАНАЛ.выбрать, id),
  перейти: (url) => ipcRenderer.send(КАНАЛ.перейти, url),
  назад: () => ipcRenderer.send(КАНАЛ.назад),
  вперёд: () => ipcRenderer.send(КАНАЛ.вперёд),
  обновить: () => ipcRenderer.send(КАНАЛ.обновить),
  выбратьПрофиль: (id) => ipcRenderer.send(КАНАЛ.выбратьПрофиль, id),
  создатьПрофиль: (name, mode) => ipcRenderer.send(КАНАЛ.создатьПрофиль, name, mode),
  удалитьПрофиль: (id) => ipcRenderer.send(КАНАЛ.удалитьПрофиль, id),
  высота: (px) => ipcRenderer.send(КАНАЛ.высотаUI, px),
  менюОткрыть: () => ipcRenderer.send(КАНАЛ.менюОткрыть),
  расширениеОткрыть: (ид) => ipcRenderer.send(КАНАЛ.расшИзШапки, ид),
  расширениеЗакрепить: (ид, закрепить) => ipcRenderer.send(КАНАЛ.расшЗакрепить, ид, закрепить),
  расширениеПопап: (ид, место) => ipcRenderer.send(КАНАЛ.расшПопап, ид, место),
  чатПереключить: () => ipcRenderer.send(КАНАЛ.чатПереключить),
  ииОткрыть: (сервис) => ipcRenderer.send(КАНАЛ.ииИзШапки, сервис),
  кошелёкОткрыть: () => ipcRenderer.send(КАНАЛ.кошИзШапки),
  переводСтраницы: () => ipcRenderer.send(КАНАЛ.переводСтраницы),
  наПолётЗагрузки: (cb) => { ipcRenderer.on(КАНАЛ.полётЗагрузки, (_e, т) => cb(т)) },
  блокировкаДляСайта: (отключить) => ipcRenderer.send(КАНАЛ.блокировкаСайта, отключить),
  настройкиСети: () => ipcRenderer.send(КАНАЛ.настройкиСети),
  вид: () => ipcRenderer.sendSync(КАНАЛ.видСинхр),
  наВид: (cb) => { ipcRenderer.on(КАНАЛ.вид, (_e, в) => cb(в)) },
  задатьВид: (в) => ipcRenderer.send(КАНАЛ.видЗадать, в),
  шапкаГотово: () => ipcRenderer.send(КАНАЛ.шапкаГотово),
  наФокусАдреса: (cb) => { ipcRenderer.on(КАНАЛ.фокусАдреса, () => cb()) },
  загрузкиПереключить: () => ipcRenderer.send(КАНАЛ.загрузкиПереключить),
  масштабСбросить: () => ipcRenderer.send(КАНАЛ.масштабСбросить),
  переставитьВкладку: (id, индекс) => ipcRenderer.send(КАНАЛ.вкладкаПереставить, id, индекс),
  вынестиВкладку: (id) => ipcRenderer.send(КАНАЛ.вкладкаВынести, id),
  окноПодКурсором: () => ipcRenderer.invoke(КАНАЛ.подКурсором),
  менюВкладки: (id, x, y) => ipcRenderer.send(КАНАЛ.нМенюВкладки, id, x, y),
  сеансВосстановить: () => ipcRenderer.send(КАНАЛ.нСеансИзШапки),
  парольОтвет: (id, ok) => ipcRenderer.send(КАНАЛ.нПарольОтвет, id, ok),
  парольВыбран: (id, логин) => ipcRenderer.send(КАНАЛ.нПарольВыбран, id, логин),
  закрепОтвет: (url, как) => ipcRenderer.send(КАНАЛ.закрепОтвет, url, как),
  разрешениеОтвет: (id, ok) => ipcRenderer.send(КАНАЛ.разрешениеОтвет, id, ok),
  наТост: (cb) => { ipcRenderer.on(КАНАЛ.тост, (_e, т) => cb(т)) },
  профильВыбрать: (id) => ipcRenderer.send(КАНАЛ.выбратьПрофиль, id),
  точечныеЦвета: (id) => ipcRenderer.send(КАНАЛ.нТочечные, id),
  наПравкуШапки: (cb) => { ipcRenderer.on(КАНАЛ.шапкаПравка, () => cb()) },
  наСостояние: (cb) => {
    ipcRenderer.on(КАНАЛ.состояние, (_e, s: СостояниеВкладок) => cb(s))
  },
}

contextBridge.exposeInMainWorld('silas', api)

// Тема окна: ставим на :root до первого кадра и слушаем смену (shared/theme.ts)
import type { Тема } from '../shared/theme'
import { применитьТему } from '../shared/theme-apply'
let тема: Тема = ipcRenderer.sendSync(КАНАЛ.темаСинхр)
const медиаБаза: string = ipcRenderer.sendSync(КАНАЛ.темаМедиа) // file:// папки медиа: картиночные поверхности шапки и меню
const поставить = () => { if (document.documentElement) применитьТему(тема, document.documentElement, медиаБаза) }
поставить()
document.addEventListener('DOMContentLoaded', поставить)
ipcRenderer.on(КАНАЛ.тема, (_e, т: Тема) => { тема = т; поставить() })
