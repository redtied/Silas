// Preload для КАЖДОЙ вкладки. Здесь будет вкрапляться подмена отпечатка в страницу.
// Подмена только на JS-уровне (движок не трогаем) — что не перебить тут, юзеру не обещаем.
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { КАНАЛ, type СтартAPI } from '../shared/ipc'
import type { Отпечаток } from '../shared/fingerprint'
import { подмена } from '../fingerprint/inject'
import { вJS } from '../shared/vjs'
import { подключитьПароли } from './passwords'
import type { Тема } from '../shared/theme'
import { применитьТему } from '../shared/theme-apply'
import { задатьЯзык } from '../shared/i18n'
import { провайдерКошелька } from './eip1193'

// Отпечаток профиля main кладёт в аргументы процесса (sync, без IPC-гонки до скриптов сайта).
const арг = process.argv.find((a) => a.startsWith('--silas-fp='))
if (арг) {
  const fp: Отпечаток = JSON.parse(decodeURIComponent(арг.slice('--silas-fp='.length)))
  // Одноразовый мост «какое разрешение реально выдано» для подмены permissions.query (inject.ts забирает его и удаляет имя из window)
  const мост = '__' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
  // Ответы подмены на вопросы страницы «что разрешено»: события со случайными именами на window, ответ — preventDefault (ни свойства в window, ни функции)
  const состояния = (): Record<string, string> => ipcRenderer.sendSync(КАНАЛ.разрешенияСост)
  window.addEventListener(мост + 'g', (e) => { if (состояния()[(e as CustomEvent).detail] === 'granted') e.preventDefault() })
  window.addEventListener(мост + 'd', (e) => { if (состояния()[(e as CustomEvent).detail] === 'denied') e.preventDefault() })
  // .catch нужен: в iframe с песочницей (sandbox без allow-scripts) executeJavaScript отклоняется, и без обработчика
  // это необработанный отказ промиса на каждый такой кадр. Подменять там всё равно нечего — скрипты в кадре не идут.
  webFrame.executeJavaScript(`(${подмена.toString()})(${вJS({ ...fp, мостРазрешений: мост })})`).catch(() => {})
  // Менеджер паролей — только во вкладках профиля (отпечаток в аргументах есть только у них) и только в ГЛАВНОМ фрейме:
  // поля входа во вложенном фрейме чужого домена нам не принадлежат, и подставлять туда пароль профиля нельзя.
  if (window === window.top) подключитьПароли(ipcRenderer, КАНАЛ.нПарольПредложить, КАНАЛ.нПарольДляСтраницы, КАНАЛ.нПарольПодставить, КАНАЛ.нПарольСпроситьВыбор)

  // КОШЕЛЁК. Включается попрофильно и по умолчанию выключен (main/koshelek.ts: наличие window.ethereum — заметный
  // признак, вешать его всем молча нельзя). Главный мир с ipcRenderer не говорит, поэтому между провайдером и
  // мостом — события со случайными именами, как у подмены разрешений.
  const кош = process.argv.find((a) => a.startsWith('--silas-wallet='))
  if (кош && window === window.top && /^https?:$/.test(location.protocol)) {
    const нач = JSON.parse(decodeURIComponent(кош.slice('--silas-wallet='.length))) as { сеть: string; адрес: string }
    const мостК = '__' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    window.addEventListener(мостК + 'req', (e) => {
      let з: { ид?: string; метод?: string; парам?: unknown[] } = {}
      try { з = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { return }
      if (!з.ид || !з.метод) return
      void ipcRenderer.invoke(КАНАЛ.нКошЗапрос, з.метод, з.парам ?? [])
        .then((р: unknown) => window.dispatchEvent(new CustomEvent(мостК + з.ид, { detail: JSON.stringify(р ?? { ошибка: { code: -32603, message: 'no answer' } }) })))
        .catch((о: Error) => window.dispatchEvent(new CustomEvent(мостК + з.ид, { detail: JSON.stringify({ ошибка: { code: -32603, message: String(о?.message ?? о).slice(0, 200) } }) })))
    })
    // События от кошелька (сменился счёт или сеть, человек отвязал телефон) — страница обязана узнать сразу
    ipcRenderer.on(КАНАЛ.нКошСобытие, (_e, имя: string, данные: unknown) => {
      window.dispatchEvent(new CustomEvent(мостК + 'event', { detail: JSON.stringify({ имя, данные }) }))
    })
    webFrame.executeJavaScript(`(${провайдерКошелька.toString()})(${вJS(мостК)}, ${вJS(нач.сеть || '0x1')}, ${вJS(нач.адрес || '')})`).catch(() => {})
  }
}

// Язык интерфейса для НАШИХ страниц — до того, как они начнут строить надписи (заголовки разделов настроек
// вычисляются прямо при загрузке модуля). Сайтам сюда не кладём ничего: лишняя переменная в window — это признак,
// по которому узнают браузер.
if (location.protocol === 'file:' && location.pathname.includes('/startpage/')) {
  const я: string = ipcRenderer.sendSync(КАНАЛ.языкСинхр)
  задатьЯзык(я)
  webFrame.executeJavaScript(`window.__silasЯзык = ${JSON.stringify(я)}`).catch(() => {})
}

// --- Страницы расширений: дописываем chrome.*, которых в Electron нет ---
//
// НАЙДЕНО ЖИВЬЁМ НА PHANTOM (27.11.2026). Popup кошелька открывался пустым прямоугольником. В консоли страницы:
// «Uncaught TypeError: Cannot read properties of undefined (reading 'getRedirectURL')» — Phantom на запуске зовёт
// chrome.identity.getRedirectURL(), а в Electron объекта chrome.identity нет вовсе. Исключение валит сборку
// интерфейса целиком, и человек видит пустоту. Это не особенность Phantom: identity просит добрая половина
// кошельков и расширений со входом.
//
// Что можно честно: getRedirectURL — чистая арифметика над идентификатором расширения, повторяем её точно.
// launchWebAuthFlow (окно входа) мы не подделываем: вместо тихого вранья отвечаем ошибкой, чтобы расширение
// показало свой запасной путь, а не ждало ответа вечно.
//
// Патчим только chrome-extension:// — на сайты это не попадает никогда: трогать window на сайте значило бы
// добавить признак, по которому нас узнают.
if (location.protocol === 'chrome-extension:') {
  const дополнить = function (): void {
    const w = window as unknown as { chrome?: Record<string, unknown> }
    const поставить = (c?: Record<string, unknown>): void => {
      const runtime = c?.runtime as { id?: string } | undefined
      if (!c || !runtime?.id) return
      const ид = runtime.id
      const i = (c.identity ?? (c.identity = {})) as Record<string, unknown>
      if (typeof i.getRedirectURL !== 'function') {
        i.getRedirectURL = (путь?: string) => `https://${ид}.chromiumapp.org/${String(путь ?? '').replace(/^\//, '')}`
      }
      if (typeof i.launchWebAuthFlow !== 'function') {
        i.launchWebAuthFlow = (_о: unknown, cb?: (u?: string) => void) => {
          if (typeof cb === 'function') { cb(undefined); return undefined }
          return Promise.reject(new Error('launchWebAuthFlow is not supported'))
        }
      }
      if (typeof i.getProfileUserInfo !== 'function') {
        i.getProfileUserInfo = (cb?: (р: { email: string; id: string }) => void) => {
          const р = { email: '', id: '' }
          if (typeof cb === 'function') { cb(р); return undefined }
          return Promise.resolve(р)
        }
      }
    }
    поставить(w.chrome)
    // chrome мог ещё не появиться: ловим присвоение и добиваем несколькими попытками — порядок инициализации
    // расширений в Electron не обещан
    if (!w.chrome?.runtime) {
      let хранимое = w.chrome
      try {
        Object.defineProperty(w, 'chrome', { configurable: true, get: () => хранимое, set: (v) => { хранимое = v as Record<string, unknown>; поставить(хранимое) } })
      } catch { /* не вышло — остаются попытки по таймеру */ }
      for (const т of [0, 1, 5, 20, 100]) setTimeout(() => поставить((window as unknown as { chrome?: Record<string, unknown> }).chrome), т)
    }
  }
  webFrame.executeJavaScript(`(${дополнить.toString()})()`).catch(() => {})
}

// Мост отдаём ТОЛЬКО нашим внутренним страницам (стартовая и окно настроек). Обычные сайты — https, до file://
// они навигировать не могут, так что проверка по протоколу и пути достаточна; сайтам IPC не даём.
const НАШИ_СТРАНИЦЫ = ['index.html', 'settings.html', 'profile.html', 'welcome.html', 'manager.html', 'choose.html', 'ai.html', 'ext.html', 'chat.html', 'koshelek.html', 'proverka.html']
if (location.protocol === 'file:' && НАШИ_СТРАНИЦЫ.some((с) => location.pathname.endsWith('/startpage/' + с))) {
  const api: СтартAPI = {
    настройкиПрофиля: (id) => ipcRenderer.send(КАНАЛ.нОткрытьПрофиль, id),
    настройкиПриложения: (раздел) => ipcRenderer.send(КАНАЛ.нОткрытьПриложение, раздел),
    закрытьНастройки: () => ipcRenderer.send(КАНАЛ.нЗакрыть),
    открытьСтарт: () => ipcRenderer.send(КАНАЛ.нСтартовая),
    открытьВВкладке: (url) => ipcRenderer.send(КАНАЛ.нОткрытьВВкладке, url),
    открытьПроверку: () => ipcRenderer.send(КАНАЛ.нПроверкаОткрыть),
    импортВыбрать: () => ipcRenderer.invoke(КАНАЛ.нИмпортВыбрать),
    портативный: () => ipcRenderer.invoke(КАНАЛ.нПортативный),
    обновление: (принудительно) => ipcRenderer.invoke(КАНАЛ.нОбновление, принудительно === true),
    сеансДать: () => ipcRenderer.invoke(КАНАЛ.нСеансДать),
    сеансВосстановить: () => ipcRenderer.invoke(КАНАЛ.нСеансВосстановить),
    впнСписок: () => ipcRenderer.invoke(КАНАЛ.нВпнСписок),
    впнДобавить: (имя, конфиг) => ipcRenderer.invoke(КАНАЛ.нВпнДобавить, имя, конфиг),
    впнУбрать: (имя) => ipcRenderer.invoke(КАНАЛ.нВпнУбрать, имя),
    впнЖивые: () => ipcRenderer.invoke(КАНАЛ.нВпнЖивые),
    сценарии: () => ipcRenderer.invoke(КАНАЛ.нСценарии),
    сценарийЗаписать: (имя, код) => ipcRenderer.invoke(КАНАЛ.нСценарийЗаписать, имя, код),
    сценарийУбрать: (имя) => ipcRenderer.invoke(КАНАЛ.нСценарийУбрать, имя),
    сценарийЗапустить: (имя) => ipcRenderer.invoke(КАНАЛ.нСценарийЗапустить, имя),
    apiСост: () => ipcRenderer.invoke(КАНАЛ.нApiСост),
    apiВключить: (вкл, порт) => ipcRenderer.invoke(КАНАЛ.нApiВключить, вкл, порт),
    apiТокен: () => ipcRenderer.invoke(КАНАЛ.нApiТокен),
    чатСост: () => ipcRenderer.invoke(КАНАЛ.нЧатСост),
    чатКлюч: () => ipcRenderer.invoke(КАНАЛ.нЧатКлюч),
    чатКлючВвести: (nsec) => ipcRenderer.invoke(КАНАЛ.нЧатКлючВвести, nsec),
    чатКлючСкопировать: () => ipcRenderer.invoke(КАНАЛ.нЧатКлючСкопировать),
    чатРелеи: (список) => ipcRenderer.invoke(КАНАЛ.нЧатРелеи, список),
    чатСобеседник: (npub) => ipcRenderer.invoke(КАНАЛ.нЧатСобеседник, npub),
    чатОтправить: (текст, кому) => ipcRenderer.invoke(КАНАЛ.нЧатОтправить, текст, кому),
    чатОчистить: () => ipcRenderer.invoke(КАНАЛ.нЧатОчистить),
    чатNpubКопировать: () => ipcRenderer.invoke(КАНАЛ.нЧатNpub),
    кошСост: () => ipcRenderer.invoke(КАНАЛ.нКошСост),
    кошСвязать: () => ipcRenderer.invoke(КАНАЛ.нКошСвязать),
    кошОтвязать: () => ipcRenderer.invoke(КАНАЛ.нКошОтвязать),
    наКошелёк: (cb) => { ipcRenderer.on(КАНАЛ.нКошСобытие, () => cb()) },
    язык: () => ipcRenderer.sendSync(КАНАЛ.языкСинхр),
    языкЗадать: (я) => ipcRenderer.invoke(КАНАЛ.нЯзыкЗадать, я),
    устройства: () => ipcRenderer.invoke(КАНАЛ.нУстрСписок),
    наУстройства: (cb) => { ipcRenderer.on(КАНАЛ.нУстрОбновились, () => cb()) },
    устройствоВыгнать: (ид) => ipcRenderer.invoke(КАНАЛ.нУстрВыгнать, ид),
    устройствоИмя: (имя) => ipcRenderer.invoke(КАНАЛ.нУстрИмя, имя),
    переводНастройки: () => ipcRenderer.invoke(КАНАЛ.нПереводНастройки),
    переводЗадать: (п) => ipcRenderer.invoke(КАНАЛ.нПереводЗадать, п),
    чатДобавить: (npub, имя) => ipcRenderer.invoke(КАНАЛ.нЧатДобавить, npub, имя),
    чатИмя: (npub, имя) => ipcRenderer.invoke(КАНАЛ.нЧатИмя, npub, имя),
    чатУбрать: (npub) => ipcRenderer.invoke(КАНАЛ.нЧатУбрать, npub),
    чатВыбрать: (npub) => ipcRenderer.invoke(КАНАЛ.нЧатВыбрать, npub),
    наЧатНовое: (cb) => { ipcRenderer.on(КАНАЛ.нЧатНовое, () => cb()) },
    пинСост: () => ipcRenderer.invoke(КАНАЛ.нПинСост),
    пинСнять: (пин) => ipcRenderer.invoke(КАНАЛ.нПинСнять, пин),
    пинЗадать: (старый, новый) => ipcRenderer.invoke(КАНАЛ.нПинЗадать, старый, новый),
    пинУбрать: (старый) => ipcRenderer.invoke(КАНАЛ.нПинУбрать, старый),
    импортТекст: (текст) => ipcRenderer.invoke(КАНАЛ.нИмпортТекст, текст),
    импортСоздать: (индексы) => ipcRenderer.invoke(КАНАЛ.нИмпортСоздать, индексы),
    наСостояниеНастроек: (cb) => { ipcRenderer.on(КАНАЛ.нСостояние, (_e, с) => cb(с)) },
    наЗапросЗакрыть: (cb) => { ipcRenderer.on(КАНАЛ.нЗапросЗакрыть, () => cb()) },
    слойГотов: () => ipcRenderer.send(КАНАЛ.слойГотов),
    слойСбой: (текст) => ipcRenderer.send(КАНАЛ.слойСбой, String(текст).slice(0, 300)),
    темыСписок: () => ipcRenderer.invoke(КАНАЛ.нТемыСписок),
    темаВыбрать: (имя) => ipcRenderer.invoke(КАНАЛ.нТемаВыбрать, имя),
    темыИмпорт: () => ipcRenderer.invoke(КАНАЛ.нТемыИмпорт),
    темаЭкспорт: () => ipcRenderer.invoke(КАНАЛ.нТемаЭкспорт),
    темыПапка: () => ipcRenderer.invoke(КАНАЛ.нТемыПапка),
    выбратьПапку: () => ipcRenderer.invoke(КАНАЛ.нПапка),
    стартНастроить: () => ipcRenderer.invoke(КАНАЛ.нСтартПравкаНачать),
    темаКартинкаПов: (э) => ipcRenderer.invoke(КАНАЛ.нТемаКартинкаПов, э),
    видКартинка: () => ipcRenderer.invoke(КАНАЛ.нВидКартинка),
    темаФон: () => ipcRenderer.invoke(КАНАЛ.нТемаФон),
    темаПравка: (п) => ipcRenderer.invoke(КАНАЛ.нТемаПравка, п),
    темаСброс: () => ipcRenderer.invoke(КАНАЛ.нТемаСброс),
    темаСоздать: (имя, основа) => ipcRenderer.invoke(КАНАЛ.нТемаСоздать, имя, основа),
    темаДублировать: () => ipcRenderer.invoke(КАНАЛ.нТемаДублировать),
    темаПереименовать: (имя) => ipcRenderer.invoke(КАНАЛ.нТемаПереименовать, имя),
    темаУдалить: () => ipcRenderer.invoke(КАНАЛ.нТемаУдалить),
    видДать: () => ipcRenderer.invoke(КАНАЛ.нВидДать),
    видЗадать: async (в) => { ipcRenderer.send(КАНАЛ.видЗадать, в) },
    шапкаНастроить: () => ipcRenderer.send(КАНАЛ.нШапкаПравка),
    открытьМенеджер: () => ipcRenderer.send(КАНАЛ.нМенОткрыть),
    менеджерДанные: () => ipcRenderer.invoke(КАНАЛ.нМенДанные),
    менеджерМесто: (ids) => ipcRenderer.invoke(КАНАЛ.нМенМесто, ids),
    менеджерУснуть: (id) => ipcRenderer.invoke(КАНАЛ.нМенСон, id),
    менеджерУснутьВсех: () => ipcRenderer.invoke(КАНАЛ.нМенСонВсех),
    менеджерСонПачка: (ids) => ipcRenderer.invoke(КАНАЛ.нМенСонПачка, ids),
    менеджерПроверитьIP: (ids) => ipcRenderer.invoke(КАНАЛ.нМенПроверитьIP, ids),
    менеджерГруппаПачка: (ids, группа) => ipcRenderer.invoke(КАНАЛ.нМенГруппаПачка, ids, группа),
    менеджерПроксиПачка: (ids, bibId) => ipcRenderer.invoke(КАНАЛ.нМенПроксиПачка, ids, bibId),
    менеджерУдалитьПачка: (ids) => ipcRenderer.invoke(КАНАЛ.нМенУдалитьПачка, ids),
    менеджерКэш: (id) => ipcRenderer.invoke(КАНАЛ.нМенКэш, id),
    менеджерКэшСпящих: () => ipcRenderer.invoke(КАНАЛ.нМенКэшСпящих),
    менеджерВыбрать: (id) => ipcRenderer.send(КАНАЛ.нМенВыбрать, id),
    наПрофили: (cb) => { ipcRenderer.on(КАНАЛ.профилиИзменились, () => cb()) },
    кукиИмпорт: (id, записи) => ipcRenderer.invoke(КАНАЛ.нКукиИмпорт, id, записи),
    клавиши: () => ipcRenderer.invoke(КАНАЛ.нКлавиши),
    клавишуЗадать: (ид, сочетание) => ipcRenderer.invoke(КАНАЛ.нКлавишуЗадать, ид, сочетание),
    клавишиСброс: () => ipcRenderer.invoke(КАНАЛ.нКлавишиСброс),
    дискПрофиля: (id) => ipcRenderer.invoke(КАНАЛ.нДиск, id), кэшОчистить: (id) => ipcRenderer.invoke(КАНАЛ.нКэшОчистить, id),
    разрешенияСписок: (id) => ipcRenderer.invoke(КАНАЛ.нРазрешенияСписок, id), разрешениеОтозвать: (id, о, р) => ipcRenderer.invoke(КАНАЛ.нРазрешениеОтозвать, id, о, р),
    // Панель ИИ: её шапка — наша страница ai.html, поэтому мост тот же, что у остальных внутренних страниц
    ииЗакрыть: () => ipcRenderer.send(КАНАЛ.нИИЗакрыть),
    ииСервис: (с) => ipcRenderer.send(КАНАЛ.нИИСервис, с),
    ииОбновить: () => ipcRenderer.send(КАНАЛ.нИИОбновить),
    ииШире: () => ipcRenderer.send(КАНАЛ.нИИШире),
    ииВВкладку: () => ipcRenderer.send(КАНАЛ.нИИВВкладку),
    наИИСостояние: (cb) => { ipcRenderer.on(КАНАЛ.нИИСостояние, (_e, с) => cb(с)) },
    ииСоСтраницы: () => ipcRenderer.send(КАНАЛ.нИИСоСтраницы),
    ииСсылки: () => ipcRenderer.send(КАНАЛ.нИИСсылки),
    ииОткрыть: (url) => ipcRenderer.send(КАНАЛ.нИИОткрыть, url),
    наИИСказать: (cb) => { ipcRenderer.on(КАНАЛ.нИИСказать, (_e, к) => cb(к)) },
    ииВысота: (px) => ipcRenderer.send(КАНАЛ.нИИВысота, px),
    расшПанельЗакрыть: () => ipcRenderer.send(КАНАЛ.нРасшПанельЗакрыть),
    расшПанельВыбрать: (ид) => ipcRenderer.send(КАНАЛ.нРасшПанельВыбрать, ид),
    расшПанельОбновить: () => ipcRenderer.send(КАНАЛ.нРасшПанельОбновить),
    расшПанельШире: () => ipcRenderer.send(КАНАЛ.нРасшПанельШире),
    расшПанельОткрыть: (ид) => ipcRenderer.send(КАНАЛ.нРасшПанельОткрыть, ид),
    расшПанельЗакладка: (з) => ipcRenderer.send(КАНАЛ.нРасшПанельЗакладка, з),
    расширениеЗакрепить: (ид, закрепить) => ipcRenderer.send(КАНАЛ.расшЗакрепить, ид, закрепить),
    наРасшПанельСостояние: (cb) => { ipcRenderer.on(КАНАЛ.нРасшПанельСостояние, (_e, с) => cb(с)) },
    пароли: (id) => ipcRenderer.invoke(КАНАЛ.нПароли, id),
    парольУбрать: (id, host, login) => ipcRenderer.invoke(КАНАЛ.нПарольУбрать, id, host, login),
    парольСкопировать: (id, host, login) => ipcRenderer.invoke(КАНАЛ.нПарольСкопировать, id, host, login),
    расширения: () => ipcRenderer.invoke(КАНАЛ.нРасширения),
    расширениеДобавить: () => ipcRenderer.invoke(КАНАЛ.нРасширениеДобавить),
    расширениеУбрать: (путь) => ipcRenderer.invoke(КАНАЛ.нРасширениеУбрать, путь),
    расширениеВПрофиле: (путь, включить) => ipcRenderer.invoke(КАНАЛ.нРасширениеВПрофиле, путь, включить),
    история: (профиль, поиск) => ipcRenderer.invoke(КАНАЛ.нИстория, профиль, поиск ?? ''),
    историюУбрать: (профиль, url) => ipcRenderer.invoke(КАНАЛ.нИсторияУбрать, профиль, url),
    историюОчистить: (профиль) => ipcRenderer.invoke(КАНАЛ.нИсторияОчистить, профиль),
    закладки: (профиль) => ipcRenderer.invoke(КАНАЛ.нЗакладки, профиль),
    закладкуУбрать: (профиль, url) => ipcRenderer.invoke(КАНАЛ.нЗакладкуУбрать, профиль, url),
    парольНикогдаСписок: (профиль) => ipcRenderer.invoke(КАНАЛ.нПарольНикогдаСписок, профиль),
    парольНикогда: (профиль, host, включить) => ipcRenderer.invoke(КАНАЛ.нПарольНикогда, профиль, host, включить),
    копииДанные: () => ipcRenderer.invoke(КАНАЛ.нКопииДанные), копииЗадать: (п) => ipcRenderer.invoke(КАНАЛ.нКопииЗадать, п), копииПапка: () => ipcRenderer.invoke(КАНАЛ.нКопииПапка),
    копииЛёгкая: () => ipcRenderer.invoke(КАНАЛ.нКопииЛёгкая), копииПолная: (п) => ipcRenderer.invoke(КАНАЛ.нКопииПолная, п), копииВыбрать: () => ipcRenderer.invoke(КАНАЛ.нКопииВыбрать), копииВосстановить: (п, к) => ipcRenderer.invoke(КАНАЛ.нКопииВосстановить, п, к),
    ссылкаВыбрана: (url, id, запомнить) => ipcRenderer.invoke(КАНАЛ.нСсылкаВыбрана, url, id, запомнить),
    правилаСписок: () => ipcRenderer.invoke(КАНАЛ.нПравилаСписок), правилоЗадать: (д, id) => ipcRenderer.invoke(КАНАЛ.нПравилоЗадать, д, id), правилоУбрать: (д) => ipcRenderer.invoke(КАНАЛ.нПравилоУбрать, д),
    клонировать: (id) => ipcRenderer.invoke(КАНАЛ.нКлон, id),
    // Аккаунт Silas: методы отдаёт main только страницам settings/welcome (bridge-silas.ts). В отпечаток, additionalArguments и сайты номер не попадает.
    silasСостояние: () => ipcRenderer.invoke(КАНАЛ.нСиласСост),
    silasНомер: () => ipcRenderer.invoke(КАНАЛ.нСиласНомер),
    silasСоздать: () => ipcRenderer.invoke(КАНАЛ.нСиласСоздать),
    silasПодтвердить: (ч) => ipcRenderer.invoke(КАНАЛ.нСиласПодтвердить, ч),
    silasВойти: (н) => ipcRenderer.invoke(КАНАЛ.нСиласВойти, н),
    silasСкопировать: (что) => ipcRenderer.invoke(КАНАЛ.нСиласСкопировать, что),
    silasВФайл: (что) => ipcRenderer.invoke(КАНАЛ.нСиласФайл, что),
    silasВыйти: () => ipcRenderer.invoke(КАНАЛ.нСиласВыйти),
    // Pro: main отвечает только окну настроек (bridge-pro.ts)
    proЛицензия: () => ipcRenderer.invoke(КАНАЛ.нProЛицензия), proКлюч: (к) => ipcRenderer.invoke(КАНАЛ.нProКлюч, к), proВставить: () => ipcRenderer.invoke(КАНАЛ.нProВставить),
    proПокупка: () => ipcRenderer.invoke(КАНАЛ.нProПокупка), proМеню: () => ipcRenderer.invoke(КАНАЛ.нProМеню), proСоздать: (a, n, т) => ipcRenderer.invoke(КАНАЛ.нProСоздать, a, n, т),
    proПроверить: () => ipcRenderer.invoke(КАНАЛ.нProПроверить), proЗабыть: () => ipcRenderer.invoke(КАНАЛ.нProЗабыть), proСкопировать: (что) => ipcRenderer.invoke(КАНАЛ.нProСкопировать, что),
    профили: () => ipcRenderer.invoke(КАНАЛ.стартПрофили),
    опции: () => ipcRenderer.invoke(КАНАЛ.стартОпции),
    выбратьКартинку: () => ipcRenderer.invoke(КАНАЛ.стартКартинка),
    искать: (запрос) => ipcRenderer.send(КАНАЛ.стартПоиск, запрос),
    выбрать: (id) => ipcRenderer.send(КАНАЛ.выбратьПрофиль, id),
    сохранить: (данные) => ipcRenderer.invoke(КАНАЛ.стартСохранить, данные),
    удалить: (id) => ipcRenderer.send(КАНАЛ.удалитьПрофиль, id),
    настройки: () => ipcRenderer.invoke(КАНАЛ.стартНастройки),
    задатьНастройки: (п) => ipcRenderer.send(КАНАЛ.стартНастройкиЗадать, п),
    профиль: (id) => ipcRenderer.invoke(КАНАЛ.нПрофиль, id),
    секрет: (id, имя) => ipcRenderer.invoke(КАНАЛ.нСекрет, id, имя),
    превью: (п) => ipcRenderer.invoke(КАНАЛ.нПревью, п),
    новоеЗерно: () => ipcRenderer.invoke(КАНАЛ.нЗерно),
    новыйПрофиль: () => ipcRenderer.invoke(КАНАЛ.нНовыйПрофиль),
    проксиСписок: () => ipcRenderer.invoke(КАНАЛ.нПроксиСписок),
    проксиИмпорт: (текст) => ipcRenderer.invoke(КАНАЛ.нПроксиИмпорт, текст),
    проксиУдалить: (id, force) => ipcRenderer.invoke(КАНАЛ.нПроксиУдалить, id, force),
    проксиПроверить: (п) => ipcRenderer.invoke(КАНАЛ.нПроксиПроверить, п),
    исключения: () => ipcRenderer.invoke(КАНАЛ.нИсключения),
    снятьИсключение: (д) => ipcRenderer.invoke(КАНАЛ.нИсключениеСнять, д),
  }
  contextBridge.exposeInMainWorld('silasStart', api)
}

// Страница ошибки загрузки: две кнопки, больше у неё ничего нет
if (location.protocol === 'file:' && location.pathname.endsWith('/startpage/error.html')) {
  contextBridge.exposeInMainWorld('silasErr', { обновить: () => ipcRenderer.send(КАНАЛ.ошибкаОбновить), проверитьПрокси: () => ipcRenderer.send(КАНАЛ.ошибкаПрокси), исключение: () => ipcRenderer.send(КАНАЛ.ошибкаИсключение) })
}

// Тема — только внутренним страницам (не сайтам): ставим переменные на :root до первого кадра и слушаем смену.
// Мотив фона читает страница через window.silasTheme (стартовая и превью карточек тем в настройках).
if (location.protocol === 'file:' && location.pathname.includes('/startpage/')) {
  let тема: Тема = ipcRenderer.sendSync(КАНАЛ.темаСинхр)
  const медиаБаза: string = ipcRenderer.sendSync(КАНАЛ.темаМедиа)
  const слушатели: Array<(т: Тема) => void> = []
  const поставить = () => { if (document.documentElement) применитьТему(тема, document.documentElement, медиаБаза) }
  поставить()
  document.addEventListener('DOMContentLoaded', поставить)
  ipcRenderer.on(КАНАЛ.тема, (_e, т: Тема) => { тема = т; поставить(); for (const с of слушатели) с(т) })
  // Папка медиа и «окно в фокусе» нужны видео-фону стартовой: путь строит main, страница склеивает его с уже проверенным именем файла
  const медиа = медиаБаза
  const активность: Array<(а: boolean) => void> = []
  ipcRenderer.on(КАНАЛ.окноАктивно, (_e, а: boolean) => { for (const с of активность) с(!!а) })
  contextBridge.exposeInMainWorld('silasTheme', {
    текущая: () => тема, наИзменение: (cb: (т: Тема) => void) => { слушатели.push(cb) },
    медиа: (файл: string) => (/^[A-Za-z0-9_-]{1,60}\.[A-Za-z0-9]{2,4}$/.test(файл) ? медиа + файл : ''), наАктивность: (cb: (а: boolean) => void) => { активность.push(cb) },
  })
}
// Вид (раскладка стартовой и т.п.) — внутренним страницам: синхронно до первого кадра и подписка на смену
if (location.protocol === 'file:' && location.pathname.includes('/startpage/')) {
  let вид = ipcRenderer.sendSync(КАНАЛ.видСинхр)
  const сл: Array<(в: unknown) => void> = []
  ipcRenderer.on(КАНАЛ.вид, (_e, в) => { вид = в; for (const с of сл) с(в) })
  const наПравку: Array<(вкл: boolean) => void> = []
  ipcRenderer.on(КАНАЛ.стартПравка, (_e, вкл: boolean) => { for (const с of наПравку) с(!!вкл) })
  contextBridge.exposeInMainWorld('silasVid', {
    текущий: () => вид, наИзменение: (cb: (в: unknown) => void) => { сл.push(cb) },
    // расстановка блоков стартовой прямо на странице: запись раскладки, вход/выход из режима, переход к цветам элемента
    задать: (в: unknown) => ipcRenderer.send(КАНАЛ.видЗадать, в),
    наПравку: (cb: (вкл: boolean) => void) => { наПравку.push(cb) },
    закончить: () => ipcRenderer.send(КАНАЛ.стартПравкаКонец),
    цвета: (id: string) => ipcRenderer.send(КАНАЛ.нТочечные, id),
  })
}
