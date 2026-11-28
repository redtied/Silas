// Вкладки = WebContentsView поверх окна с UI. Профиль = session-партиция
// `persist:profile-N`: у каждой вкладки партиция её профиля, куки/хранилище не пересекаются.
// UI видит только вкладки активного профиля; чужие остаются жить в фоне, но не в окне.
import { app, BaseWindow, WebContentsView, session } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ВЫСОТА_ШАПКИ } from '../shared/tokens'
import { ПОИСКОВИКИ } from '../shared/search'
import type { СостояниеВкладок, РежимОтпечатка, ПрофильВвод, СостояниеНастроек, РасширениеШапки } from '../shared/ipc'
import { включитьБлокировку, подписатьсяНаБлокировки, блокировок, сбросСчёта, домен, сайтОтключён, переключитьДляСайта } from '../blocker'
import type { Профили } from './profiles'
import { отпечатокДляПрофиля, эффективныйПояс, заголовкиCH, геоТочка, ПамятьПодсказок } from '../fingerprint'
// Что сайты попросили через Accept-CH: по одной памяти на партицию профиля (обработчик заголовков переустанавливается на каждую вкладку)
const ПАМЯТЬ_ПОДСКАЗОК = new WeakMap<Electron.Session, ПамятьПодсказок>()
const БАЗОВЫЕ_ПОДСКАЗКИ = new Set(['Sec-CH-UA', 'Sec-CH-UA-Mobile', 'Sec-CH-UA-Platform'])
import type { Секреты } from './secrets'
import type { Библиотека } from './proxies'
import type { Настройки } from './settings'
import { Ретранслятор, ОшибкаПрокси } from './socks-relay'
import type { Сессия } from './session-store'
import type { Сон } from './sleep'
import type { Профиль } from '../shared/ipc'
import { КАНАЛ } from '../shared/ipc'
import { обработатьКлавишу, type ДействияКлавиш } from './hotkeys'
import { следующийМасштаб, допустимыйМасштаб } from '../shared/zoom'
import type { Загрузки } from './downloads'
import type { Разрешения } from './permissions'
import { хостИз, type ПравилаСайтов } from './site-rules'
import { хостДляИсключения, type ИсключенияСертификата } from './cert-exceptions'
import { слово } from '../shared/i18n'

// СПЯЩАЯ ВКЛАДКА. В Electron нет chrome-овского «discard», поэтому сон вкладки — это закрытый WebContents при живой записи:
// id, профиль и место в полосе остаются, а памяти вкладка не занимает (процесс рендерера уходит целиком). Возврат — это новая
// вьюха по тому же адресу с восстановленной прокруткой, ровно как возврат профиля из сна (sleep.ts), только по одной вкладке.
// ЧЕСТНАЯ ГРАНИЦА та же: незаполненная форма, непроигранное видео и состояние, которое страница держала в памяти, теряются.
// Поэтому срок по умолчанию длинный, спящая вкладка видна в полосе тусклой, а активная не усыпляется никогда.
interface Запись { id: number; profileId: number; view: WebContentsView | null; спит: ВкладкаСна | null }
// Профиль не выбран: браузер открывается на стартовой, и ни одна партиция профиля не поднимается, пока человек сам не вошёл.
// Автоподъём означал бы, что браузер сам открывает рабочий аккаунт и сам ходит в сеть с его IP.
export const НЕТ_ПРОФИЛЯ = 0

const СТАРТ = pathToFileURL(join(__dirname, '../startpage/index.html')).href
// В адресной строке у стартовой страницы пусто, как у Chrome на новой вкладке, а не file:///…
const этоСтарт = (u: string) => u.split('#')[0] === СТАРТ
// Страница самопроверки — ВКЛАДКА, а не оверлей: подмена отпечатка живёт только во вкладках профиля, и в оверлее
// проверка показывала бы настоящую машину вместо того, что видит сайт.
const ПРОВЕРКА = pathToFileURL(join(__dirname, '../startpage/proverka.html')).href
// Своя страница ошибки загрузки (startpage/error.html): данные — в параметрах адреса. В адресной строке вместо неё показываем исходный адрес.
const СТРАНИЦА_ОШИБКИ = pathToFileURL(join(__dirname, '../startpage/error.html')).href
// Сведения о сертификате из события certificate-error: нужны странице ошибки, чтобы сказать, ЧТО именно не так
const сертификаты = new Map<number, { issuer: string; subject: string; from: string; to: string }>()
export const запомнитьСертификат = (wcId: number, с: { issuerName: string; subjectName: string; validStart: number; validExpiry: number }): void => {
  const д = (с_: number) => new Date(с_ * 1000).toLocaleDateString('ru-RU')
  сертификаты.set(wcId, { issuer: с.issuerName, subject: с.subjectName, from: д(с.validStart), to: д(с.validExpiry) })
}
const ПРОКСИ_ОШИБКИ = new Set(['ERR_PROXY_CONNECTION_FAILED', 'ERR_TUNNEL_CONNECTION_FAILED', 'ERR_SOCKS_CONNECTION_FAILED', 'ERR_PROXY_AUTH_UNSUPPORTED'])
const ПОХОЖЕ_НА_ПРОКСИ = new Set(['ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'ERR_CONNECTION_RESET', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_CLOSED', 'ERR_EMPTY_RESPONSE'])
const дляАдреса = (u: string) => (этоСтарт(u) ? '' : u)

// Параметры окна, в котором живут вкладки. Профиль открыт строго в одном окне: занят() говорит, что профиль уже в другом, и тогда
// вместо переключения фокус уходит туда (два окна на один профиль — это две вкладки одной сессии с гонкой за куки).
export interface ОпцииОкна { главное: () => boolean; профильСтарта?: number; занятВДругом?: (id: number) => boolean; занят?: (id: number) => boolean; загрузки?: Загрузки; разрешения?: Разрешения; исключения?: ИсключенияСертификата; доступ?: () => boolean; правила?: ПравилаСайтов; спроситьПравило?: (url: string, профильId: number, домен: string) => void
  /** Есть ли у этого профиля живые вкладки в ДРУГИХ окнах. Нужно ретранслятору SOCKS5: он общий на профиль, и гасить его,
   *  пока другое окно через него работает, значит оставить то окно с правилом на мёртвый порт — то есть без интернета. */
  живыеВкладкиВне?: (профильId: number) => boolean
  /** Запомнить вкладки ВСЕХ окон: память сессии ключуется профилем, и окно, пишущее только свои, затёрло бы вкладки другого окна того же профиля. */
  запомнитьВсе?: () => void
  /** Вынести вкладку в своё окно (окна создаёт Окна, не Вкладки). */
  вынести?: (профильId: number, url: string, прокрутка: { x: number; y: number }) => boolean
  /** Расширения Chrome: грузятся в партицию профиля при подъёме его первой вкладки (main/extensions.ts). */
  расширения?: { подключить(ses: Electron.Session, профиль?: number): void }
  /** Пароли сайтов: нужны здесь ровно для одного — стереть их вместе с удалённым профилем. */
  пароли?: { убратьПрофиль(профильId: number): void }
  /** История и закладки: вкладка — единственное место, которое знает о переходе (main/history.ts). */
  история?: { посещение(профильId: number, url: string, title: string): void; убратьПрофиль(профильId: number): void }
  /** Что сделать перед паникой: app.exit не даёт случиться before-quit, а разовые профили убрать надо тем более. */
  передПаникой?: () => void
  /** Готово ли под курсором ДРУГОЕ наше окно принять вкладку ЭТОГО профиля: от этого зависит, вынос это или перенос туда (okna.ts). */
  естьОкноПодКурсором?: (профиль: number) => boolean
  /** ВПН профиля (main/vpn.ts): поднимает туннель своим процессом и отдаёт его локальным портом SOCKS5. */
  впн?: { портПрофиля(имя: string, профиль: number): Promise<number>; остановить(профиль: number): void }
  /** Кошелёк профиля (main/koshelek.ts): с чем страница стартует, если кошелёк у профиля включён. */
  кошелёк?: { состояние(профиль: number): { связан: boolean; адрес: string; сеть: string } } }

export interface ВкладкаСна { url: string; title: string; x: number; y: number }
export interface ВкладкиСна { вкладки: ВкладкаСна[]; активная: number; уснулВ: number }

const партиция =(id: number) => `persist:profile-${id}`

// Ретрансляторы SOCKS5 — один на профиль на всё приложение (см. комментарий у геттера в классе)
const РЕТРАНСЛЯТОРЫ = new Map<number, Promise<Ретранслятор>>()

export class Вкладки {
  private список: Запись[] = []
  private активная: number | null = null
  private счётчик = 0
  private активныйПрофиль: number
  private высотаШапки = ВЫСОТА_ШАПКИ
  // Меню профиля подписывается: любой выбор вкладки/профиля закрывает его.
  приВыборе: (() => void) | null = null
  private таймерСчёта: ReturnType<typeof setTimeout> | undefined
  // Окно закрыто. Всё, что может выстрелить ПОЗЖЕ (таймер счётчика, ответ сети, долетевшее событие вьюхи), обязано
  // молчать: шапки уже нет, и попытка в неё отправить роняла приложение целиком.
  private уничтожено = false
  private отписатьсяОтБлокировок: (() => void) | null = null
  // Стопка закрытых вкладок (Ctrl+Shift+T): адрес, заголовок и ПРОФИЛЬ — вернуть надо туда же, откуда закрыли
  // СВОЯ стопка на каждый профиль: Ctrl+Shift+T возвращает только закрытую в ТЕКУЩЕМ профиле и никогда не переключает профиль за человека
  private закрытые = new Map<number, Array<{ url: string; title: string }>>()
  private шапка: Electron.WebContents | null = null
  // SOCKS5 с логином: один ретранслятор на профиль (socks-relay.ts). Хранится промис — два одновременных старта вкладок не поднимут два порта.
  // Карта ОБЩАЯ на приложение, а не на окно: правило прокси ставится на партицию профиля, а партиция одна на все окна. Два окна
  // с одним профилем поднимали бы два порта, и закрытие одного окна оставляло бы второе с правилом на мёртвый порт — то есть
  // без интернета (и это правильнее утечки, но это поломка). Поэтому порт один, а гаснет он, когда живых вкладок профиля не осталось нигде.
  private get ретрансляторы(): Map<number, Promise<Ретранслятор>> { return РЕТРАНСЛЯТОРЫ }
  // Почему прокси профиля не работает (текст для плашки в шапке); пусто — всё в порядке
  private ошибкиПрокси = new Map<number, string>()

  constructor(
    private окно: BaseWindow,
    private профили: Профили,
    private секреты: Секреты,
    private библиотека: Библиотека,
    private настройки: Настройки,
    private сессия: Сессия,
    private приУзменении: (s: СостояниеВкладок) => void,
    private опции: ОпцииОкна = { главное: () => true },
  ) {
    // Профиль, который был активен в прошлый раз (если его не удалили), иначе первый
    // Профиль «как в прошлый раз» НЕ восстанавливаем: окно стартует без профиля. Явно заказанный профиль (новое окно) — да.
    this.активныйПрофиль = опции.профильСтарта !== undefined && профили.найти(опции.профильСтарта) ? опции.профильСтарта : НЕТ_ПРОФИЛЯ
    // Счётчик блокировок растёт десятками в секунду — в UI шлём не чаще раза в 300 мс.
    this.отписатьсяОтБлокировок = подписатьсяНаБлокировки(() => {
      if (this.таймерСчёта || this.уничтожено) return
      this.таймерСчёта = setTimeout(() => { this.таймерСчёта = undefined; this.сообщить() }, 300)
    })
  }

  // Плашка «отключить блокировку для сайта»: домен берём из URL активной вкладки здесь, в main, а не
  // доверяем рендереру. После смены правила страницу перезагружаем — иначе уже заблокированное не вернётся.
  async блокировкаДляСайта(отключить: boolean): Promise<void> {
    const wc = this.текущая()
    const д = wc && домен(wc.getURL())
    if (!wc || !д) return
    await переключитьДляСайта(д, отключить)
    wc.reload()
    this.сообщить()
  }

  // Вкладка без профиля: только наша стартовая, в безымянной партиции в памяти. Сеть для неё отрезана целиком (onBeforeRequest), прокси нет.
  private создатьНейтральную(): number {
    const z: Запись = { id: ++this.счётчик, profileId: НЕТ_ПРОФИЛЯ, view: null, спит: null }
    this.список.push(z)
    this.поднятьНейтральную(z)
    this.выбрать(z.id)
    return z.id
  }
  private поднятьНейтральную(z: Запись): void {
    const ses = session.fromPartition('silas-start')
    if (!this.нейтральнаяГотова) {
      this.нейтральнаяГотова = true
      void ses.setProxy({ mode: 'direct' })
      ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] }, (_d, cb) => cb({ cancel: true }))
      ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    }
    const view = new WebContentsView({ webPreferences: { session: ses, preload: join(__dirname, '../preload/page.js'), sandbox: true, contextIsolation: true } })
    z.view = view
    const wc = view.webContents
    for (const ev of ['did-navigate', 'page-title-updated', 'did-start-loading', 'did-stop-loading'] as const) wc.on(ev as 'did-navigate', () => this.сообщить())
    wc.on('will-navigate', (e, u) => { if (!этоСтарт(u)) e.preventDefault() }) // уйти со стартовой без профиля некуда
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('context-menu', (_e, p) => this.приКонтекстном?.(wc, p)) // поле поиска нейтральной стартовой
    this.слушатьКлавиши(wc)
    void wc.loadURL(СТАРТ)
  }
  private нейтральнаяГотова = false

  // профиль — явный профиль вкладки (ссылка «в другом профиле», вкладки возвращаемого профиля); показать=false — создать фоном, не выбирая
  создать(url = СТАРТ, явныйПрофиль?: number, показать = true, прокрутка?: { x: number; y: number }): number {
    if (явныйПрофиль === undefined && this.активныйПрофиль === НЕТ_ПРОФИЛЯ) return this.создатьНейтральную()
    if (url !== СТАРТ && this.нарушает(явныйПрофиль ?? this.активныйПрофиль, url)) return 0 // закреплённый за другим профилем сайт: вопрос вместо вкладки
    if (this.опции.доступ && !this.опции.доступ()) return 0 // номер не введён: партиция, прокси и сеть профиля не поднимаются ни одним путём (хоткей, ссылка, восстановление)
    const profileId = явныйПрофиль ?? this.активныйПрофиль
    const z: Запись = { id: ++this.счётчик, profileId, view: null, спит: null }
    this.список.push(z)
    this.поднять(z, url, прокрутка)
    this.использованаВ.set(z.id, Date.now())
    if (показать && profileId === this.активныйПрофиль) this.выбрать(z.id)
    else this.сообщить()
    return z.id
  }

  // Поднять вьюху для УЖЕ существующей записи: и при создании вкладки, и при возврате её из сна. Одним кодом сознательно —
  // отпечаток, Client Hints, прокси, пояс и геолокация должны ставиться на разбуженную вкладку точно так же, как на новую,
  // иначе вернувшаяся из сна вкладка пошла бы в сеть с другими настройками (а то и мимо прокси).
  private поднять(z: Запись, url: string, прокрутка?: { x: number; y: number }): void {
    if (z.profileId === НЕТ_ПРОФИЛЯ) { this.поднятьНейтральную(z); return }
    const id = z.id
    const profileId = z.profileId
    const ses = session.fromPartition(партиция(profileId))
    включитьБлокировку(ses)
    // Расширения (кошельки) — в партицию профиля, при первой его вкладке. Electron не запоминает загруженные расширения
    // между запусками, поэтому это делается каждый раз, и только для постоянной партиции (в память он их не берёт).
    this.опции.расширения?.подключить(ses, profileId) // профиль нужен: часть расширений человек мог выключить именно в нём
    this.опции.загрузки?.подключить(ses, profileId) // will-download на партиции ЭТОГО профиля
    this.опции.разрешения?.подключить(ses, profileId) // разрешения сайтов: свои у каждого профиля (permissions.ts)
    const профиль = this.профили.найти(profileId)!
    const отпечаток = отпечатокДляПрофиля(профиль, process.versions.chrome)
    // HTTP-заголовки (User-Agent, Accept-Language) должны совпадать с тем, что видит JS, иначе сайт ловит расхождение.
    ses.setUserAgent(отпечаток.userAgent, отпечаток.languages.join(','))
    // Client Hints: заголовки Sec-CH-UA-* из того же объекта, что и navigator.userAgentData (fingerprint/clienthints.ts),
    // иначе уходят настоящие от Chromium и расходятся с JS. Высокоэнтропийные подменяем только если Chromium их уже
    // добавил (сайт попросил через Accept-CH): присылать их незапрошенными — само по себе признак подмены.
    // Выключатель «переписывать Client Hints» — в профиле; обработчик на партиции один, поэтому при выключении снимаем его
    // Правка захода по утечкам (см. clienthints.ts): подсказку пишем, только если Chromium уже положил её в запрос (значит, по
    // https) или сайт попросил её через Accept-CH. Имя заголовка оставляем как у Chromium и добавляем строчными: по HTTP/1.1
    // регистр виден сайту, а Chrome шлёт «sec-ch-ua», не «Sec-CH-UA».
    let память = ПАМЯТЬ_ПОДСКАЗОК.get(ses)
    if (!память) { память = new ПамятьПодсказок(); ПАМЯТЬ_ПОДСКАЗОК.set(ses, память) }
    const пам = память
    // onResponseStarted, а не onHeadersReceived: тот слот на сессии один и занят блокировщиком
    ses.webRequest.onResponseStarted(профиль.clientHints === false ? null : (d) => {
      if (d.resourceType !== 'mainFrame' || !d.responseHeaders) return
      const имя = Object.keys(d.responseHeaders).find((k) => k.toLowerCase() === 'accept-ch')
      if (имя) пам.запомнить(d.url, d.responseHeaders[имя].join(','))
    })
    ses.webRequest.onBeforeSendHeaders(профиль.clientHints === false ? null : (d, cb) => {
      const h = d.requestHeaders
      const ключи = new Map(Object.keys(h).map((k) => [k.toLowerCase(), k]))
      // Проверено живым запросом: Electron не шлёт Client Hints ВООБЩЕ, даже три базовых (в нём нет этой части Chrome). Поэтому
      // по https базовые добавляем сами всегда — Chrome шлёт их каждому https-сайту, — а по http не шлём ничего, как и он.
      const https = d.url.startsWith('https:') || d.url.startsWith('wss:')
      const новые = заголовкиCH(отпечаток, (имя) => ключи.has(имя.toLowerCase()) || (https && (БАЗОВЫЕ_ПОДСКАЗКИ.has(имя) || пам.просил(d.url, имя))))
      for (const [имя, зн] of Object.entries(новые)) h[ключи.get(имя.toLowerCase()) ?? имя.toLowerCase()] = зн
      cb({ requestHeaders: h })
    })
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: join(__dirname, '../preload/page.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegrationInSubFrames: true, // preload и в iframe, иначе подмена обходится одним фреймом
        // Встроенный просмотр PDF. Он сделан как внутреннее расширение Chromium, и без plugins ссылка на счёт или
        // накладную просто скачивалась файлом — для браузера это дыра в самом обычном сценарии.
        // Отпечаток от этого не страдает: navigator.plugins мы и так подменяем на набор настоящего Chrome (inject.ts).
        plugins: true,
        additionalArguments: [
          `--silas-fp=${encodeURIComponent(JSON.stringify(отпечаток))}`,
          // Кошелёк вшивается в аргументы вкладки, а не спрашивается по IPC: window.ethereum должен существовать
          // ДО первого скрипта сайта, иначе dApp успеет решить, что кошелька нет, и покажет «установите расширение».
          ...(профиль.koshelek ? [`--silas-wallet=${encodeURIComponent(JSON.stringify(this.опции.кошелёк?.состояние(profileId) ?? { сеть: '0x1', адрес: '' }))}`] : []),
        ],
      },
    })
    z.view = view
    const wc = view.webContents
    // Своих слушателей у вкладки пять, но каждый незавершённый loadURL вешает на тот же WebContents ещё и свои внутренние
    // (Electron ждёт did-stop-loading, чтобы разрешить промис). Быстрые переходы подряд — и Node ругается «возможная течь,
    // 11 слушателей при пределе 10». Течи тут нет, свои слушатели живут ровно до закрытия вкладки, поэтому поднимаем потолок,
    // а не прячем предупреждение глобально: настоящую течь в другом месте оно по-прежнему поймает.
    wc.setMaxListeners(40)
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading'] as const) {
      wc.on(ev as 'did-navigate', () => this.сообщить())
    }
    // История: пишем по did-navigate (переход состоялся) и по приходу заголовка — он приходит позже перехода, а в списке
    // человек ищет по названию сайта, а не по адресу. Историю фреймов и переходов внутри страницы не пишем.
    const вИсторию = () => { if (!wc.isDestroyed()) this.опции.история?.посещение(profileId, wc.getURL(), wc.getTitle()) }
    wc.on('did-navigate', вИсторию)
    wc.on('page-title-updated', вИсторию)
    // ОДИН слушатель навигации на вкладку вместо четырёх. Их набралось столько, что пришлось поднимать потолок
    // слушателей до 40, а порядок срабатывания стал неочевидным; условия у них разные — они теперь внутри.
    wc.on('did-start-navigation', (e) => {
      if (!e.isMainFrame) return
      this.приЦели?.('', true) // ушли со страницы — подсказку со ссылкой внизу убрать
      if (e.isSameDocument) return
      сбросСчёта(wc.id) // новая страница — счёт заблокированного с нуля, иначе щит показывал бы сумму за всю сессию
      this.приНавигацииВкладки?.(id)
      if (!e.url.startsWith(СТРАНИЦА_ОШИБКИ)) this.ошибкиВкладок.delete(id)
      this.применитьМасштаб(wc, profileId, e.url) // масштаб по домену — до первого кадра
    })
    wc.on('will-navigate', (e, u) => { if (this.нарушает(profileId, u)) e.preventDefault() })
    wc.on('will-redirect', (e, u) => { if (this.нарушает(profileId, u)) e.preventDefault() })
    // ПОЛНЫЙ ЭКРАН ИЗ СТРАНИЦЫ (кнопка «во весь экран» у плеера). Без этого видео растягивалось только до размеров
    // своей вьюхи — то есть под шапкой и рядом с панелью, — и человек не мог посмотреть фильм (жалоба хозяина
    // 28.11.2026). Шапку и панели убирает окно (okna.ts), вьюха вкладки занимает всё содержимое окна.
    wc.on('enter-html-full-screen', () => { this.полныйЭкран = true; this.приПолномЭкране?.(true) })
    wc.on('leave-html-full-screen', () => { this.полныйЭкран = false; this.приПолномЭкране?.(false) })
    wc.on('found-in-page', (_e, r) => this.приНайдено?.(id, r))
    wc.on('update-target-url', (_e, u) => this.приЦели?.(u, wc === this.текущая()))
    // Ошибка загрузки: только главный фрейм и НЕ ERR_ABORTED (-3: обычная отмена при нормальной навигации — страницу ошибки на ней показывать нельзя)
    wc.on('did-fail-load', (_e, код, описание, url, главный) => this.приОшибкеЗагрузки(id, wc, profileId, код, описание, url, главный))
    // Масштаб по домену ставится и после завершения навигации; Ctrl+колесо приходит событием zoom-changed
    wc.on('did-navigate', () => this.применитьМасштаб(wc, profileId, wc.getURL()))
    wc.on('zoom-changed', (_e, напр) => this.изменитьМасштаб(wc, profileId, напр === 'in' ? 1 : -1))
    this.слушатьКлавиши(wc)
    wc.setWindowOpenHandler(({ url }) => {
      this.создать(url, profileId, profileId === this.активныйПрофиль) // всплывающее окно остаётся в профиле вкладки, которая его открыла
      return { action: 'deny' }
    })
    wc.on('context-menu', (_e, p) => this.приКонтекстном?.(wc, p))
    // Прокси на партицию: ставим ДО первой загрузки, иначе первый запрос уйдёт напрямую и засветит настоящий IP.
    // Если прокси задан, но не применился — не грузим вообще (лучше пустая вкладка, чем утечка IP).
    const p = профиль.proxy
    const провайдерскоеПравило = p && p.tip !== 'net' ? `${p.tip === 'socks5' ? 'socks5' : 'http'}://${p.host}:${p.port}` : null
    // Часовой пояс — настоящая подмена движком (CDP Emulation), а не правка JS: Intl, Date и смещение с переходом на
    // летнее время согласованы сами. ГРАБЛИ (проверено): у вкладки без единой страницы sendCommand не отвечает вовсе, и
    // подмена, отправленная до загрузки, не применяется. Поэтому сначала грузим about:blank (мгновенно, сети нет),
    // потом подключаем отладчик и ждём ответ (с таймаутом, чтобы вкладка не зависла), и только потом идём на адрес.
    // Подмена живёт на вкладке и переживает навигации. Не применилась — страница грузится с системным поясом (в лог, без данных).
    const пояс = эффективныйПояс(профиль)
    const точка = профиль.geoPoStrane === false ? undefined : геоТочка(профиль)
    // WebRTC: у Electron для этого есть своя настройка вкладки (в CDP такой команды нет). default_public_interface_only —
    // звонки работают, но локальные адреса сети в кандидатах не светятся. Ставим до первой загрузки и перепроверяем.
    if (профиль.skrytWebrtc) {
      wc.setWebRTCIPHandlingPolicy('default_public_interface_only')
      if (wc.getWebRTCIPHandlingPolicy() !== 'default_public_interface_only') console.error('[webrtc] политика не применилась')
    }
    const сДебаггером = async <T>(имя: string, команда: string, параметры: object) => {
      try {
        await Promise.race([
          wc.debugger.sendCommand(команда, параметры),
          new Promise<T>((_, reject) => setTimeout(() => reject(new Error('таймаут')), 3000)),
        ])
      } catch { console.error(`[${имя}] подмена не применилась`) }
    }
    void this.правилоПрокси(profileId, p)
      .then(async (правило) => {
        await ses.setProxy(правило ? { proxyRules: правило } : { mode: 'direct' })
        if (пояс || точка) {
          try {
            await wc.loadURL('about:blank')
            wc.debugger.attach('1.3')
            if (пояс) await сДебаггером('пояс', 'Emulation.setTimezoneOverride', { timezoneId: пояс.tz })
            // Разрешение на геолокацию НЕ выдаём: подмена только на случай, когда человек разрешил сайту сам
            if (точка) await сДебаггером('геолокация', 'Emulation.setGeolocationOverride', точка)
          } catch { console.error('[отладчик] не подключился, пояс и геолокация не подменены') }
        }
        await wc.loadURL(url).catch(() => {}) // отмена навигации и сетевые ошибки страницы — не ошибка прокси
      })
      .catch(async (e) => {
        // Прокси не поднялся или не принял пароль: вкладку НЕ грузим вообще (пустая лучше засвеченного IP). Правило остаётся
        // провайдерским: без авторизации оно трафик не пропустит, а «direct» пустил бы его мимо прокси. Человеку — плашка в шапке.
        if (провайдерскоеПравило) await ses.setProxy({ proxyRules: провайдерскоеПравило }).catch(() => {})
        this.поставитьОшибкуПрокси(profileId, e instanceof ОшибкаПрокси ? e.message : слово('m.tabs.proksiNePodnyalsya'))
      })
    // Первая успешная загрузка страницы в профиле — прокси работает, плашку про него снимаем
    wc.on('did-finish-load', () => { if (/^https?:/.test(wc.getURL())) this.снятьОшибкуПрокси(profileId) })
    // Прокрутка возвращается один раз, после загрузки: и при возврате вкладки из сна, и при восстановлении сохранённых вкладок профиля
    if (прокрутка && (прокрутка.x || прокрутка.y)) {
      const { x, y } = прокрутка
      wc.once('did-finish-load', () => void wc.executeJavaScript(`scrollTo(${Math.round(x)}, ${Math.round(y)})`).catch(() => {}))
    }
    // Размер ставим сразу: разбуженную фоном вкладку разложить() ещё не трогал, и без этого она первый кадр рисовалась бы не по окну
    const { width, height } = this.окно.getContentBounds()
    view.setBounds({ x: 0, y: this.высотаШапки, width, height: Math.max(0, height - this.высотаШапки) })
  }

  // --- сон отдельных вкладок ---
  private использованаВ = new Map<number, number>() // вкладка → когда её последний раз смотрели (для автосна)
  /** Усыпить вкладку: закрыть её WebContents, оставив запись, адрес, заголовок и прокрутку. Активную не усыпляем никогда. */
  async усыпитьВкладку(id: number): Promise<boolean> {
    const z = this.список.find((v) => v.id === id)
    if (!z || !z.view || z.спит || z.id === this.активная || z.profileId === НЕТ_ПРОФИЛЯ) return false
    const wc = z.view.webContents
    if (wc.isDestroyed()) return false
    const u = wc.getURL()
    const url = этоСтарт(u) ? 'start' : /^https?:\/\//.test(u) ? u : null
    // Страницу, адрес которой мы не умеем вернуть (about:blank, наша страница ошибки, идущая загрузка), не усыпляем:
    // разбудить её было бы нечем, и человек получил бы пустую вкладку вместо своей.
    if (!url) return false
    let x = 0, y = 0
    try {
      const п = await Promise.race([wc.executeJavaScript('[scrollX, scrollY]'), new Promise<null>((r) => setTimeout(() => r(null), 400))])
      if (Array.isArray(п)) [x, y] = п.map((n) => Math.round(Number(n) || 0))
    } catch { /* страница не отвечает — без прокрутки */ }
    if (wc.isDestroyed() || z.id === this.активная) return false // пока читали прокрутку, вкладку выбрали или закрыли
    z.спит = { url, title: wc.getTitle(), x, y }
    const wcId = wc.id // читаем ДО закрытия: у закрытого WebContents обращение к id уже бросает
    try { this.окно.contentView.removeChildView(z.view) } catch { /* не была в окне */ }
    z.view = null
    wc.close()
    this.ошибкиВкладок.delete(z.id)
    сбросСчёта(wcId)
    // Все вкладки профиля уснули — порт ретранслятора SOCKS5 держать незачем; первая разбуженная поднимет свой
    if (!this.список.some((v) => v.profileId === z.profileId && v.view)) this.освободитьПрокси(z.profileId)
    this.сообщить()
    return true
  }
  /** Вернуть вкладку из сна. Возвращает false, только если возвращать нечего. */
  пробудитьВкладку(id: number): boolean {
    const z = this.список.find((v) => v.id === id)
    if (!z || !z.спит) return false
    if (this.опции.доступ && !this.опции.доступ()) return false // номер не введён: партиция и прокси профиля не поднимаются ни одним путём
    const с = z.спит
    z.спит = null
    this.поднять(z, с.url === 'start' ? СТАРТ : с.url, { x: с.x, y: с.y })
    this.использованаВ.set(z.id, Date.now())
    return true
  }
  /** Автосон: усыпить вкладки этого окна, на которые не смотрели дольше указанного (0 — не усыплять). Зовёт sleep.ts. */
  async усыпитьДавние(минут: number): Promise<number> {
    if (минут <= 0) return 0
    const порог = Date.now() - минут * 60_000
    let n = 0
    for (const z of [...this.список]) {
      if (!z.view || z.спит || z.id === this.активная || z.profileId === НЕТ_ПРОФИЛЯ) continue
      if ((this.использованаВ.get(z.id) ?? 0) > порог) continue
      if (await this.усыпитьВкладку(z.id)) n++
    }
    return n
  }
  /** Сколько вкладок окна сейчас спит (для счётчика в шапке и проверок). */
  спящихВкладок(): number { return this.список.filter((v) => v.спит).length }
  /** Есть ли у профиля в этом окне ЖИВАЯ (не спящая) вкладка — для общего ретранслятора прокси. */
  естьЖивыеВкладки(профильId: number): boolean { return this.список.some((v) => v.profileId === профильId && !!v.view) }

  // --- вынос вкладки в своё окно ---
  // Страница при выносе ОТКРЫВАЕТСЯ ЗАНОВО по тому же адресу, с той же прокруткой, в том же профиле (значит, с теми же куки
  // и тем же входом в аккаунт). Перенести живой WebContentsView между окнами технически можно, но все его слушатели завязаны
  // на окно-источник (шапка, поиск, плашка адреса, горячие клавиши), и перевешивать их — это второй экземпляр всей обвязки.
  // Честная граница, и её надо знать: несохранённая форма и состояние страницы при выносе теряются, как при обновлении.
  вынестиВкладку(id: number): void {
    const z = this.список.find((v) => v.id === id)
    if (!z || z.profileId === НЕТ_ПРОФИЛЯ) return
    const свои = this.список.filter((v) => v.profileId === z.profileId)
    // Последнюю вкладку профиля НЕ выносим в новое окно: старое осталось бы пустым, а новое — таким же.
    // Но если её отпустили над ДРУГИМ окном, это перенос, и он осмыслен: вкладка уходит туда, а здесь остаётся
    // чистая стартовая. Окно при этом не закрываем — в нём могут жить фоновые вкладки других профилей.
    const перенос = this.опции.естьОкноПодКурсором?.(z.profileId) === true
    if (свои.length < 2 && !перенос) return
    if (z.спит) { if (!this.опции.вынести?.(z.profileId, z.спит.url, { x: z.спит.x, y: z.спит.y })) return; this.закрыть(id); return }
    const wc = z.view?.webContents
    if (!wc || wc.isDestroyed()) return
    const u = wc.getURL()
    const url = этоСтарт(u) ? 'start' : /^https?:\/\//.test(u) ? u : null
    if (!url) return // служебную страницу выносить нечего: новое окно открыло бы не то, что человек видит
    void Promise.race([wc.executeJavaScript('[scrollX, scrollY]'), new Promise<null>((r) => setTimeout(() => r(null), 400))])
      .catch(() => null)
      .then((п) => {
        const [x, y] = Array.isArray(п) ? п.map((n) => Math.round(Number(n) || 0)) : [0, 0]
        if (this.опции.вынести?.(z.profileId, url, { x, y })) this.закрыть(id)
      })
  }

  // --- страница ошибки ---
  private ошибкиВкладок = new Map<number, { url: string; можноИсключение?: boolean }>() // вкладка → исходный адрес, пока на ней стоит страница ошибки
  private приОшибкеЗагрузки(id: number, wc: Electron.WebContents, profileId: number, код: number, описание: string, url: string, главный: boolean): void {
    if (!главный || код === -3 || wc.isDestroyed() || url.startsWith('file:')) return
    const проксиПрофиля = !!this.профили.найти(profileId)?.proxy && this.профили.найти(profileId)?.proxy?.tip !== 'net'
    const п = ПРОКСИ_ОШИБКИ.has(описание) ? 'ошибка' : проксиПрофиля && ПОХОЖЕ_НА_ПРОКСИ.has(описание) ? 'возможно' : ''
    const серт = код <= -200 && код >= -299 ? сертификаты.get(wc.id) : undefined
    // Исключение предлагаем только для https и только если сертификат не отозван: отозванный — это не «чужой вайфай», а прямой отказ издателя
    const можно = код <= -200 && код >= -299 && описание !== 'ERR_CERT_REVOKED' && !!хостДляИсключения(url) && !!this.опции.исключения
    const q = new URLSearchParams({ c: String(код), d: описание, u: url, p: п, n: this.профили.найти(profileId)?.name ?? '', ...(серт ? { i: JSON.stringify(серт) } : {}), ...(можно ? { x: '1' } : {}) })
    this.ошибкиВкладок.set(id, { url, можноИсключение: можно })
    void wc.loadURL(`${СТРАНИЦА_ОШИБКИ}?${q.toString()}`)
  }
  // Второе подтверждение на странице ошибки пройдено: исключение для ЭТОГО хоста в ЭТОМ профиле до перезапуска. Адрес и профиль берём
  // из того, что запомнили сами при ошибке, а не из страницы: ей мы не верим.
  разрешитьСертификат(wc: Electron.WebContents): void {
    const z = this.список.find((v) => v.view?.webContents === wc)
    const е = z && this.ошибкиВкладок.get(z.id)
    if (!z || !е?.можноИсключение || z.profileId === НЕТ_ПРОФИЛЯ) return
    const хост = хостДляИсключения(е.url)
    if (!хост) return
    this.опции.исключения?.разрешить(z.profileId, хост)
    void wc.loadURL(е.url).catch(() => {})
  }
  // Какому профилю принадлежит вкладка (для certificate-error: решение зависит от профиля)
  профильВкладки(wc: Electron.WebContents): number | undefined { return this.список.find((v) => v.view?.webContents === wc)?.profileId }
  // «Обновить» на странице ошибки грузит ИСХОДНЫЙ адрес (его мы запомнили), а не саму страницу ошибки
  обновитьПослеОшибки(wc: Electron.WebContents): void {
    const z = this.список.find((v) => v.view?.webContents === wc)
    const е = z && this.ошибкиВкладок.get(z.id)
    if (е) void wc.loadURL(е.url).catch(() => {})
  }
  // --- масштаб страницы ---
  private хостДля(url: string): string { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname : '' } catch { return '' } }
  private применитьМасштаб(wc: Electron.WebContents, profileId: number, url: string): void {
    if (wc.isDestroyed()) return
    const хост = this.хостДля(url)
    const нужный = (хост && this.профили.найти(profileId)?.масштаб?.[хост]) || 100
    if (Math.round(wc.getZoomFactor() * 100) !== нужный) wc.setZoomFactor(нужный / 100)
    this.сообщить()
  }
  private изменитьМасштаб(wc: Electron.WebContents, profileId: number, напр: 1 | -1 | 0): void {
    if (wc.isDestroyed()) return
    const хост = this.хостДля(wc.getURL())
    if (!хост) return // наши страницы не масштабируем
    const был = Math.round(wc.getZoomFactor() * 100)
    const стал = следующийМасштаб(был, напр)
    if (!допустимыйМасштаб(стал)) return
    wc.setZoomFactor(стал / 100)
    this.профили.задатьМасштаб(profileId, хост, стал)
    this.сообщить()
  }
  масштабАктивной(направление: 1 | -1 | 0): void {
    const z = this.список.find((v) => v.id === this.активная)
    if (z?.view && z.profileId !== НЕТ_ПРОФИЛЯ) this.изменитьМасштаб(z.view.webContents, z.profileId, направление)
  }

  // Контекстное меню страницы (context-menu.ts): рисуем своё, нативное выдало бы Electron
  приКонтекстном: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null
  высотаШапкиСейчас(): number { return this.высотаШапки }
  // Поиск по странице (find-bar.ts): состояние у каждой вкладки своё, поэтому нужны события вкладок
  загрузкиПереключить: (() => void) | null = null // Ctrl+J и кнопка в шапке (downloads-panel.ts)
  приЦели: ((url: string, активна: boolean) => void) | null = null // ссылка под курсором (update-target-url): плашка адреса внизу, link-plate.ts
  загрузкиНовые: ((профильId: number) => boolean) | null = null // есть загрузки, которых человек не видел: кнопка в шапке подсвечивается
  обновитьСостояние(): void { this.сообщить() }
  приНайдено: ((id: number, r: Electron.Result) => void) | null = null
  приНавигацииВкладки: ((id: number) => void) | null = null
  приЗакрытииВкладки: ((id: number) => void) | null = null
  приСменеВкладки: (() => void) | null = null
  приРазложении: (() => void) | null = null
  поискОткрыть: (() => void) | null = null
  поискЗакрыть: (() => boolean) | null = null
  активнаяВкладка(): { id: number; wc: Electron.WebContents } | null {
    const z = this.список.find((v) => v.id === this.активная)
    return z?.view && !z.view.webContents.isDestroyed() ? { id: z.id, wc: z.view.webContents } : null
  }
  // «Открыть в новой вкладке» фоном (как в Chrome): страница грузится, текущая остаётся перед глазами
  открытьФоном(url: string): void {
    const был = this.активная
    this.создать(url)
    if (был !== null && this.список.some((v) => v.id === был)) this.выбрать(был)
  }
  // Ссылка «в другом профиле»: новая вкладка В ТОМ профиле. Текущую вкладку и активный профиль не трогаем и профиль за человека не
  // переключаем (человек всегда знает, в каком он профиле). У профиля нет живых вкладок — сначала поднимаем его сохранённые в фоне,
  // иначе первая же новая затёрла бы их в памяти сессии.
  создатьВПрофиле(id: number, url: string): void {
    if (!this.профили.найти(id)) return
    if (id === this.активныйПрофиль) { this.открытьФоном(url); return }
    if (!this.список.some((v) => v.profileId === id)) this.восстановитьПрофиль(id, false)
    this.использованВ.set(id, Date.now())
    this.создать(url, id, false)
    this.приСменеПрофиля?.() // потолок живых: лишний профиль уснёт
    this.сообщить()
  }

  // Логин/пароль прокси для события app 'login': ищем профиль по вкладке, пославшей запрос. Пароль берётся из защищённого
  // хранилища (у профиля — secrets.bin, у прокси из библиотеки — proxies.json) только в момент запроса и в логи не идёт.
  учётныеПрокси(wc: Electron.WebContents | null): { user: string; pass: string } | null {
    const z = this.список.find((v) => v.view?.webContents === wc)
    const p = z && this.профили.найти(z.profileId)?.proxy
    if (!z || !p?.login) return null
    const пароль = p.bibId !== undefined ? this.библиотека.пароль(p.bibId) : this.секреты.дать(z.profileId, 'proxyParol')
    return { user: p.login, pass: пароль ?? '' }
  }

  // ВАЖНО (зафиксировано сознательно): в proxyRules профиля НЕТ и не должно быть «DIRECT» в хвосте (например «http=host:port,direct://»).
  // С ним Chromium при мёртвом прокси молча пошёл бы в сеть напрямую и засветил настоящий IP. Правило всегда одно: только прокси профиля;
  // не отвечает — страница не открывается, а наша страница ошибки говорит «открыта НЕ напрямую» (did-fail-load → приОшибкеЗагрузки).
  // «direct» допустим только когда прокси у профиля нет вообще ({ mode: 'direct' } в создать()).
  // Правило прокси профиля. SOCKS5 с логином идёт через локальный ретранслятор (пароль берётся из хранилища в момент подъёма
  // и живёт только в памяти ретранслятора); HTTP-прокси с паролем работает своим путём — через app 'login'.
  private async правилоПрокси(profileId: number, p: Профиль['proxy']): Promise<string | null> {
    if (!p || p.tip === 'net') return null
    // ВПН профиля: туннель поднимается своим процессом и отдаётся локальным SOCKS5 (main/vpn.ts). Для вкладки это
    // обычный прокси — вся остальная обвязка (fail-closed, проверка IP, пояс по стране) работает как была.
    if (p.tip === 'vpn') {
      // ОшибкаПрокси принимает только свой перечень видов, а тут беда другая — поэтому обычная ошибка с текстом:
      // выше её ловит переприменитьПрокси и показывает человеку как «прокси не поднялся»
      if (!this.опции.впн) throw new Error(слово('m.vpn.netPomoschnika'))
      return `socks5://127.0.0.1:${await this.опции.впн.портПрофиля(p.vpn ?? '', profileId)}`
    }
    if (p.tip !== 'socks5' || !p.login) return `${p.tip === 'socks5' ? 'socks5' : 'http'}://${p.host}:${p.port}`
    let пром = this.ретрансляторы.get(profileId)
    if (!пром) {
      const пароль = p.bibId !== undefined ? this.библиотека.пароль(p.bibId) : this.секреты.дать(profileId, 'proxyParol')
      пром = Ретранслятор.запустить({ host: p.host, port: p.port, login: p.login, parol: пароль ?? '' }).then((р) => {
        р.приОшибке = () => this.поставитьОшибкуПрокси(profileId, слово('m.tabs.proksiPerestalPrinimatSoedinen'))
        return р
      })
      this.ретрансляторы.set(profileId, пром)
      пром.catch(() => this.ретрансляторы.delete(profileId)) // неудачный подъём не запоминаем: следующая вкладка попробует заново
    }
    return `socks5://127.0.0.1:${(await пром).port}`
  }
  // УТЕЧКА, найденная живой проверкой (заход по утечкам). Прокси ставится на партицию при СОЗДАНИИ вкладки, а стартовую вкладку
  // сохранение профиля не пересоздаёт. Итог был такой: человек создал профиль, вписал прокси, нажал «Сохранить» и набрал адрес
  // в той же стартовой — страница открывалась НАПРЯМУЮ, с домашнего IP, при прописанном в профиле прокси. То же при смене
  // прокси: партиция жила на старом, пока не появится новая вкладка.
  // Теперь сохранение сразу переставляет прокси партиции. Порядок важен: сначала, без ожидания, правило провайдера (для SOCKS5
  // с паролем оно без авторизации трафик не пропустит) — чтобы между «Сохранить» и подъёмом ретранслятора не осталось окна со
  // старыми настройками; потом настоящее правило. Вызовы уходят в сетевой процесс по очереди, так что первый не обгонит второй.
  // closeAllConnections — потому что уже открытые соединения (keep-alive к сайту, поднятые напрямую) Chromium продолжил бы
  // переиспользовать и после смены правила.
  private async переприменитьПрокси(profileId: number): Promise<void> {
    const p = this.профили.найти(profileId)?.proxy
    const ses = session.fromPartition(партиция(profileId))
    // У ВПН «правила провайдера» нет: туннель ещё не поднят, и настоящего порта мы не знаем. Ставим заведомо
    // закрытую дверь на петле — это и есть fail-closed: пока туннель не встал, наружу не уходит ничего.
    const провайдерское = p && p.tip === 'vpn' ? 'socks5://127.0.0.1:1'
      : p && p.tip !== 'net' ? `${p.tip === 'socks5' ? 'socks5' : 'http'}://${p.host}:${p.port}` : null
    try {
      if (провайдерское) void ses.setProxy({ proxyRules: провайдерское })
      // Вкладок профиля в этом окне нет, а прокси требует ретранслятор: поднимать его некому будет закрыть (он гаснет с последней
      // вкладкой). Оставляем правило провайдера — первая же вкладка профиля поднимет ретранслятор и поставит своё.
      // «Вкладок профиля нет» — значит нет ЖИВЫХ: спящая запись вьюхи не держит, и поднимать для неё ретранслятор некому будет закрыть
      if (p && p.tip === 'socks5' && p.login && !this.список.some((v) => v.profileId === profileId && v.view)) { await ses.closeAllConnections(); return }
      const правило = await this.правилоПрокси(profileId, p)
      await ses.setProxy(правило ? { proxyRules: правило } : { mode: 'direct' })
      await ses.closeAllConnections()
    } catch (e) {
      // Не поднялся — остаёмся на правиле провайдера, а не на «direct»: закрытая дверь лучше засвеченного IP
      if (провайдерское) await ses.setProxy({ proxyRules: провайдерское }).catch(() => {})
      await ses.closeAllConnections().catch(() => {})
      this.поставитьОшибкуПрокси(profileId, e instanceof ОшибкаПрокси ? e.message : слово('m.tabs.proksiNePodnyalsya'))
    }
  }

  // Гасит ретранслятор профиля: закрылась последняя вкладка, профиль удалён или сменили прокси.
  // принудительно — смена прокси или пароля: тогда старый порт обязан умереть, даже если профиль открыт в другом окне,
  // иначе то окно продолжало бы ходить через прокси со старыми учётными данными.
  private освободитьПрокси(profileId: number, принудительно = false): void {
    if (!принудительно && this.опции.живыеВкладкиВне?.(profileId)) return // другое окно работает через этот же порт
    const пром = this.ретрансляторы.get(profileId)
    this.ретрансляторы.delete(profileId)
    void пром?.then((р) => р.закрыть()).catch(() => {})
    // Туннель ВПН — такой же ресурс профиля, как ретранслятор: живёт, пока у профиля есть живые вкладки
    this.опции.впн?.остановить(profileId)
  }
  private поставитьОшибкуПрокси(profileId: number, текст: string): void { this.ошибкиПрокси.set(profileId, текст); this.сообщить() }
  private снятьОшибкуПрокси(profileId: number): void { if (this.ошибкиПрокси.delete(profileId)) this.сообщить() }

  // Оверлеи (settings-window.ts) вешают себя сюда. Вкладок настройки больше не создают.
  показатьНастройки: ((с: СостояниеНастроек) => void) | null = null // настройки приложения
  показатьПанельПрофиля: ((с: СостояниеНастроек) => void) | null = null // панель профиля
  оверлеи: { закрыть(): void }[] = []
  наверх: (() => void)[] = [] // вернуть оверлеи поверх вкладок после смены вкладки
  // Слой не нарисовался и был снят сторожем (main/sloy.ts): окно показывает сообщение в шапке. имя — ключ словаря layer.<имя>
  приСбоеСлоя: ((имя: string) => void) | null = null
  // Панель ИИ своего окна (ai-panel.ts): подставляется окном, зовётся горячей клавишей и меню профиля
  панельИИПереключить: (() => Promise<void>) | null = null
  // Боковая панель своего окна (panel-bok.ts): зовётся меню профиля и кнопкой в разделе «Расширения»
  панельРасширенияПереключить: ((ид?: string) => Promise<void>) | null = null
  // Та же панель, но сразу на закладке «Чат» (Pro): кнопка в шапке и горячая клавиша
  чатПереключить: (() => Promise<void>) | null = null
  /** Чат для шапки: undefined — Pro нет, кнопки чата в шапке тоже нет. Подставляет окно (лицензия одна на приложение). */
  чатДляШапки: (() => { непрочитано: number } | undefined) | null = null
  /** Включён ли кошелёк у активного профиля: от этого зависит значок кошелька в шапке. Подставляет окно. */
  кошелёкДляШапки: (() => boolean) | null = null
  /** Панель ИИ сразу на нужном сервисе (значок сервиса ИИ в шапке). Подставляет окно. */
  панельИИОткрыть: ((сервис: 'claude' | 'gpt') => Promise<void>) | null = null
  /** Список расширений активного профиля для шапки (значки и закрепления). Подставляется окном: вкладки не знают про профили и партиции. */
  расширенияШапки: ((профиль: number) => РасширениеШапки[]) | null = null
  // В закладки текущую страницу (Ctrl+D): саму закладку кладёт окно — у него есть и история, и шапка для ответа
  закладкуТекущей: (() => void) | null = null

  показатьМенеджер: ((с: СостояниеНастроек) => void) | null = null // менеджер «Все профили»
  открытьМенеджер(): void { this.показатьМенеджер?.({ профильId: null, раздел: '' }) }
  /** «Что ты отдаёшь наружу»: вкладкой в АКТИВНОМ профиле — проверять надо тот профиль, в котором сидят. */
  открытьПроверку(): void { if (this.активныйПрофиль > 0) this.создать(ПРОВЕРКА) }
  // Страница активной вкладки, если это наша стартовая (для режима расстановки блоков)
  стартоваяАктивная(): Electron.WebContents | null {
    const z = this.список.find((v) => v.id === this.активная)
    return z?.view && !z.view.webContents.isDestroyed() && этоСтарт(z.view.webContents.getURL()) ? z.view.webContents : null
  }
  открытьНастройки(раздел = 'akkaunt', элемент?: string): void { this.показатьНастройки?.({ профильId: null, раздел, ...(элемент ? { элемент } : {}) }) }
  // Явный id отдаём как есть: удалён ли профиль, решает страница (экран «Профиль не открылся»). Без id берём активный;
  // активныйПрофиль на время сохранения/удаления равен -1, поэтому тогда — первый существующий.
  открытьПанельПрофиля(id?: number, новый = false, раздел = 'akkaunt'): void {
    const хочу = id ?? (this.профили.найти(this.активныйПрофиль)?.id ?? this.профили.все()[0].id)
    this.показатьПанельПрофиля?.({ профильId: хочу, раздел, новый })
  }  // Сохранение формы профиля. Отпечаток и прокси вшиваются в вкладку при создании, поэтому у существующего
  // профиля после правки закрываем его вкладки и открываем свежую — иначе старые жили бы со старыми настройками.
  // поСохранению — запись секретов: идёт ПОСЛЕ проверки формы, но ДО перезапуска вкладок (новая вкладка сразу ходит на прокси
  // с паролем из хранилища, он уже должен быть свежим).
  сохранитьПрофиль(в: ПрофильВвод, поСохранению?: (id: number) => void): string | null {
    const р = this.профили.изФормы(в)
    if (typeof р === 'string') return р
    try { поСохранению?.(р.id) } catch (e) { return слово('m.tabs.sekretNeSohranen', { prichina: e instanceof Error ? e.message : слово('m.tabs.oshibkaHranilischa') }) }
    const новый = в.id === undefined
    if (!новый) this.перезапуститьПрофиль(р.id)
    else {
      this.активныйПрофиль = -1
      this.выбратьПрофиль(р.id)
    }
    return null
  }

  // Закрыть вкладки профиля и поднять их заново: отпечаток и прокси вшиваются в вкладку при создании, поэтому после правки
  // профиля старые вкладки жили бы со старыми настройками. Отдельным методом, потому что профиль бывает открыт в двух окнах
  // (вынесенная вкладка), и правка в панели профиля обязана дойти до обоих — иначе одно окно осталось бы со старым прокси.
  перезапуститьПрофиль(id: number): void {
    const былаАктивной = this.активная // вкладка, из которой нажали «Сохранить» (окно настроек) — к ней и вернёмся
    // Стартовую не перезапускаем: настройки профиля в неё не вшиваются. Оверлей настроек — не вкладка, остаётся открытым.
    // Спящая вкладка этого профиля тоже «уходит»: её запись хранит адрес со старыми настройками, а вернуться она должна с новыми.
    // Поэтому её просто создаём заново по тому же адресу — поднять() вшьёт свежий отпечаток и прокси.
    const внутренняя = (z: Запись) => (z.спит ? z.спит.url === 'start' : этоСтарт(z.view?.webContents.getURL() ?? ''))
    this.освободитьПрокси(id, true) // сменили прокси или пароль — старый ретранслятор не нужен нигде, новая вкладка поднимет свой
    void this.переприменитьПрокси(id)
    const уходят = this.список.filter((v) => v.profileId === id && !внутренняя(v))
    for (const z of уходят) {
      if (!z.view) continue
      if (z.id === this.активная) { try { this.окно.contentView.removeChildView(z.view) } catch { /* не была в окне */ } }
      z.view.webContents.close()
    }
    this.список = this.список.filter((v) => !уходят.includes(v))
    if (уходят.some((z) => z.id === this.активная)) this.активная = null
    if (this.активныйПрофиль === id) {
      this.активныйПрофиль = -1
      this.выбратьПрофиль(id)
      if (былаАктивной !== null && this.список.some((v) => v.id === былаАктивной && v.profileId === id)) this.выбрать(былаАктивной)
    } else this.сообщить()
  }

  выбрать(id: number): void {
    const z = this.список.find((v) => v.id === id)
    if (!z) return
    // Выбрали спящую вкладку — она возвращается. Это и есть её «нажми, чтобы вернуть»: отдельной кнопки нет, потому что
    // человек не должен думать о том, спит вкладка или нет.
    if (z.спит && !this.пробудитьВкладку(id)) return
    if (!z.view) return
    this.приВыборе?.()
    if (this.активная !== null) {
      const старая = this.список.find((v) => v.id === this.активная)
      if (старая?.view) this.окно.contentView.removeChildView(старая.view)
    }
    this.активная = id
    this.использованВ.set(z.profileId, Date.now())
    this.использованаВ.set(id, Date.now())
    this.активнаяВПрофиле.set(z.profileId, id)
    this.окно.contentView.addChildView(z.view)
    // Стартовая страница рисует список профилей один раз при загрузке; без перезагрузки на возврате
    // во вкладку она показывала бы устаревший список (новый профиль «пропадал»).
    if (этоСтарт(z.view.webContents.getURL())) void z.view.webContents.reload()
    this.разложить()
    for (const н of this.наверх) н()
    this.сообщить()
    this.приСменеВкладки?.()
  }

  // Перетаскивание вкладки в шапке. Порядок в полосе — это порядок записей ЭТОГО профиля в общем списке: чужие профили
  // стоят в нём вперемешку, поэтому переставляем только свои и возвращаем их на те же места общего списка.
  // Порядок хранит main, а не шапка: от него зависят и Ctrl+1..9, и то, что уцелеет после перезапуска (запомнить()).
  переставитьВкладку(id: number, индекс: number): void {
    const z = this.список.find((v) => v.id === id)
    if (!z) return
    const свои = this.список.filter((v) => v.profileId === z.profileId)
    if (свои.length < 2) return
    const цель = Math.max(0, Math.min(свои.length - 1, Math.trunc(индекс)))
    const без = свои.filter((v) => v !== z)
    без.splice(цель, 0, z)
    let i = 0
    this.список = this.список.map((v) => (v.profileId === z.profileId ? без[i++] : v))
    this.сообщить() // тут же и запомнить(): порядок уходит в сессию
  }

  закрыть(id: number): void {
    const i = this.список.findIndex((v) => v.id === id)
    if (i < 0) return
    // Ctrl+W на ПОСЛЕДНЕЙ вкладке профиля: остаётся пустая стартовая (окно и приложение не закрываются). Если эта вкладка уже и есть
    // стартовая — ничего не делаем, чтобы не мигать закрытием и открытием такой же.
    const последняя = this.список.filter((v) => v.profileId === this.список[i].profileId).length === 1
    const адресЗакрываемой = this.список[i].спит?.url ?? this.адресВкладки(this.список[i])
    if (последняя && (адресЗакрываемой === 'start' || этоСтарт(адресЗакрываемой))) return
    const [z] = this.список.splice(i, 1)
    this.запомнитьЗакрытую(z)
    this.приЗакрытииВкладки?.(id)
    this.использованаВ.delete(id)
    if (z.view) {
      try { this.окно.contentView.removeChildView(z.view) } catch { /* не была в окне */ }
      z.view.webContents.close()
    }
    if (this.активная === id) {
      this.активная = null
      // Сосед только из того же профиля, иначе закрытие вкладки выкинет в чужой профиль.
      const свои = this.список.filter((v) => v.profileId === this.активныйПрофиль)
      const сосед = свои[свои.length - 1]
      if (сосед) this.выбрать(сосед.id)
    }
    if (!this.список.some((v) => v.profileId === z.profileId)) this.освободитьПрокси(z.profileId) // последняя вкладка профиля — порт освобождаем
    if (!this.список.some((v) => v.profileId === this.активныйПрофиль)) this.создать()
    else this.сообщить()
  }

  /** Адрес вкладки по её id — для меню вкладки и «открыть в профиле». У спящей берём запомненный. */
  адресПоId(id: number): string {
    const z = this.список.find((v) => v.id === id)
    if (!z) return ''
    return z.спит?.url ?? this.адресВкладки(z)
  }

  /** Дубль вкладки: тот же адрес, тот же профиль. Прокрутку и историю не повторяем — это новая вкладка на том же адресе. */
  дублировать(id: number): void {
    const z = this.список.find((v) => v.id === id)
    const url = this.адресПоId(id)
    if (!z || !url) return
    this.создать(url, z.profileId)
  }

  /**
   * Закрыть остальные / закрыть справа. Границы — ПО ПРОФИЛЮ: в полосе видны вкладки активного профиля, и «остальные»
   * для человека — это то, что он видит, а не вкладки чужого профиля в другом окне.
   * Идём по копии списка: закрыть() меняет this.список на каждом шаге.
   */
  закрытьДругие(id: number): void {
    const z = this.список.find((v) => v.id === id)
    if (!z) return
    for (const д of [...this.список]) if (д.profileId === z.profileId && д.id !== id) this.закрыть(д.id)
  }
  закрытьСправа(id: number): void {
    const свои = this.список.filter((v) => v.profileId === this.список.find((x) => x.id === id)?.profileId)
    const i = свои.findIndex((v) => v.id === id)
    if (i < 0) return
    for (const д of свои.slice(i + 1)) this.закрыть(д.id)
  }
  /** Сколько вкладок правее этой в её профиле: меню показывает пункт только если закрывать есть что. */
  правее(id: number): number {
    const z = this.список.find((v) => v.id === id)
    if (!z) return 0
    const свои = this.список.filter((v) => v.profileId === z.profileId)
    return Math.max(0, свои.length - 1 - свои.findIndex((v) => v.id === id))
  }
  /** Сколько всего вкладок в профиле этой вкладки (для пункта «закрыть остальные»). */
  вПрофилеВкладок(id: number): number {
    const z = this.список.find((v) => v.id === id)
    return z ? this.список.filter((v) => v.profileId === z.profileId).length : 0
  }
  спитЛи(id: number): boolean { return !!this.список.find((v) => v.id === id)?.спит }

  // --- горячие клавиши (hotkeys.ts) ---
  private запомнитьЗакрытую(z: Запись): void {
    // Спящую вкладку тоже возвращает Ctrl+Shift+T: адрес и заголовок у нас есть, вьюхи нет — это и вся разница
    const u = z.спит ? (z.спит.url === 'start' ? СТАРТ : z.спит.url) : z.view?.webContents.getURL() ?? ''
    if (!u || u === 'about:blank' || z.profileId === НЕТ_ПРОФИЛЯ) return
    const стопка = this.закрытые.get(z.profileId) ?? []
    стопка.push({ url: u, title: z.спит?.title ?? z.view?.webContents.getTitle() ?? '' })
    if (стопка.length > 10) стопка.shift()
    this.закрытые.set(z.profileId, стопка)
  }
  private действия: ДействияКлавиш = {
    новая: () => { this.создать(); this.действия.фокусАдреса() }, // в профиле, который активен сейчас: создать() берёт this.активныйПрофиль
    закрытьТекущую: () => { if (this.активная !== null) this.закрыть(this.активная) },
    вернутьЗакрытую: () => {
      const з = this.закрытые.get(this.активныйПрофиль)?.pop()
      if (з) this.создать(з.url)
    },
    сдвиг: (на) => {
      const свои = this.список.filter((v) => v.profileId === this.активныйПрофиль)
      const i = свои.findIndex((v) => v.id === this.активная)
      if (свои.length > 1 && i >= 0) this.выбрать(свои[(i + на + свои.length) % свои.length].id)
    },
    поНомеру: (n) => {
      const свои = this.список.filter((v) => v.profileId === this.активныйПрофиль)
      const z = n === 'последняя' ? свои[свои.length - 1] : свои[n - 1]
      if (z) this.выбрать(z.id)
    },
    фокусАдреса: () => { this.шапка?.focus(); this.шапка?.send(КАНАЛ.фокусАдреса) },
    обновить: (мимоКэша) => { const wc = this.текущая(); if (wc) { if (this.активная !== null && this.ошибкиВкладок.has(this.активная)) { this.обновитьПослеОшибки(wc); return } if (мимоКэша) wc.reloadIgnoringCache(); else wc.reload() } },
    остановитьЕслиГрузится: () => { const wc = this.текущая(); if (wc?.isLoading()) { wc.stop(); return true } return false },
    масштаб: (напр) => this.масштабАктивной(напр),
    загрузки: () => this.загрузкиПереключить?.(),
    найти: () => this.поискОткрыть?.(),
    закрытьПоиск: () => this.поискЗакрыть?.() ?? false,
    панельИИ: () => { void this.панельИИПереключить?.() },
    панельРасширения: () => { void this.панельРасширенияПереключить?.() },
    // Паника: сначала забываем вкладки на диске (иначе они вернутся при следующем запуске), потом выходим БЕЗ
    // обычного закрытия — app.exit не спрашивает окна и не даёт им ничего дописать, а это и нужно: мгновенно.
    паника: () => {
      try { this.сессия.забытьВсеВкладки() } catch { /* не записалось — выходим всё равно: промедление хуже */ }
      try { this.опции.передПаникой?.() } catch { /* разовые профили не убрались — выходим всё равно */ }
      app.exit(0)
    },
    // Печать: системный диалог печати Chromium. Своего не делаем — он знает про принтеры, бумагу и PDF-принтер
    печать: () => { const wc = this.текущая(); if (!wc || wc.isDestroyed()) return false; wc.print({}, () => {}); return true },
    закладка: () => this.закладкуТекущей?.(),
    история: () => this.открытьНастройки('istoriya'),
    назад: () => { const h = this.текущая()?.navigationHistory; if (h?.canGoBack()) { h.goBack(); return true } return false },
    вперёд: () => { const h = this.текущая()?.navigationHistory; if (h?.canGoForward()) { h.goForward(); return true } return false },
  }
  private слушатьКлавиши(wc: Electron.WebContents): void {
    wc.on('before-input-event', (e, i) => { if (обработатьКлавишу(i, this.действия)) e.preventDefault() })
  }
  // Шапка тоже ловит клавиши: фокус может стоять в адресной строке, и Ctrl+T/W/Tab должны работать и оттуда
  подключитьШапку(wc: Electron.WebContents): void { this.шапка = wc; this.слушатьКлавиши(wc) }

  активныйПрофильId(): number { return this.активныйПрофиль }

  /** Живые страницы профиля: кошелёк шлёт им события провайдера (сменился счёт или сеть), как это делает Chrome. */
  страницыПрофиля(профиль: number): Electron.WebContents[] {
    return this.список
      .filter((v) => v.profileId === профиль && v.view && !v.view.webContents.isDestroyed())
      .map((v) => v.view!.webContents)
  }

  /** Боковая панель на закладке «Кошелёк». Подставляет окно (panel-bok.ts). */
  кошелёкПереключить: ((открыть?: boolean) => Promise<void>) | null = null
  /**
   * Вкладка, перенесённая мышью ИЗ ДРУГОГО ОКНА (okna.ts → вынестиВОкно, когда её отпустили над этим окном).
   * Отдельный вход, потому что адрес приходит в том же виде, что и в память сессии: 'start' означает нашу стартовую,
   * а не сайт с таким именем.
   */
  создатьИзПереноса(url: string, профильId: number, прокрутка: { x: number; y: number }): number {
    return this.создать(url === 'start' ? СТАРТ : url, профильId, профильId === this.активныйПрофиль, прокрутка)
  }

  /** Активная страница ТОГО ЖЕ окна — для панели ИИ: ей нужно отдать в чат адрес и выделение того, что человек читает. */
  текущаяДляПанели(): Electron.WebContents | null {
    const wc = this.текущая()
    return wc && !wc.isDestroyed() ? wc : null
  }
  /** Адрес и заголовок вкладки — для закладок (у спящей берём запомненные: живого WebContents у неё нет). */
  адресАктивной(): string { return this.активная === null ? '' : this.адресПоId(this.активная) }
  активнаяId(): number | null { return this.активная }
  заголовокАктивной(): string { return this.активная === null ? '' : this.заголовокВкладки(this.активная) }
  заголовокВкладки(id: number): string {
    const z = this.список.find((v) => v.id === id)
    return z?.спит?.title ?? (z?.view && !z.view.webContents.isDestroyed() ? z.view.webContents.getTitle() : '')
  }
  профильПоId(id: number): number { return this.список.find((v) => v.id === id)?.profileId ?? 0 }
  // Профили, вкладки которых живут в этом окне (активный и фоновые); окно закрывается — освобождаем всё разом
  профилиОкна(): number[] { return [...new Set(this.список.map((v) => v.profileId))].filter((id) => id !== НЕТ_ПРОФИЛЯ) }
  владеет(wc: Electron.WebContents): boolean { return this.список.some((v) => v.view?.webContents === wc) }
  // Окно закрывают: закрыть все WebContents и ретрансляторы прокси (BaseWindow сам вьюхи не гасит — вкладки остались бы жить без окна)
  уничтожить(): void {
    // Сначала замолкаем, потом гасим: иначе события закрывающихся вьюх успеют дойти до сообщить() и шапки, которой нет.
    this.уничтожено = true
    if (this.таймерСчёта) { clearTimeout(this.таймерСчёта); this.таймерСчёта = undefined }
    this.отписатьсяОтБлокировок?.(); this.отписатьсяОтБлокировок = null
    for (const z of this.список) { try { z.view?.webContents.close() } catch { /* уже закрыта */ } }
    for (const id of this.профилиОкна()) this.освободитьПрокси(id)
    this.список = []; this.активная = null
  }
  числоВкладок(profileId: number): number { return this.список.filter((v) => v.profileId === profileId).length }
  сфокусировать(): void { this.текущая()?.focus() }
  // Стартовая в новой вкладке активного профиля; хеш говорит ей, что открыть (редактор профиля, настройки Silas).
  открытьСтарт(хеш: string): void { this.создать(СТАРТ + хеш) }

  выбратьПрофиль(id: number, принудительно = false): void {
    if (!this.профили.найти(id) || id === this.активныйПрофиль) return
    if (this.опции.доступ && !this.опции.доступ()) return // номер Silas не введён: ни один профиль (а с ним партиция и прокси) не поднимается
    if (!принудительно && this.опции.занятВДругом?.(id)) return // профиль открыт в другом окне — туда и переходим, а не плодим второй экземпляр
    if (this.активная !== null) {
      const старая = this.список.find((v) => v.id === this.активная)
      if (старая?.view) this.окно.contentView.removeChildView(старая.view)
      this.активная = null
    }
    // Вошли в профиль из состояния «без профиля»: нейтральная стартовая больше не нужна — закрываем (иначе утечка WebContents)
    for (const z of this.список.filter((v) => v.profileId === НЕТ_ПРОФИЛЯ)) { if (!z.view) continue; try { this.окно.contentView.removeChildView(z.view) } catch { /* не была в окне */ } z.view.webContents.close() }
    this.список = this.список.filter((v) => v.profileId !== НЕТ_ПРОФИЛЯ)
    this.активныйПрофиль = id
    this.использованВ.set(id, Date.now())
    this.профили.отметитьВход(id)
    // Ротация прокси: меняем на следующий из библиотеки ТОЛЬКО когда профиль по-настоящему стартует — живых вкладок у
    // него нет. Иначе уже открытые вкладки остались бы на прошлом адресе, а новые пошли бы с нового: тот самый
    // «один человек с двух адресов», от которого ротация и защищает.
    // Спящие вкладки ротации не мешают: они поднимутся уже на новом адресе, а живые — остались бы на прошлом.
    if (this.профили.найти(id)?.proxyRotaciya && !this.список.some((v) => v.profileId === id && v.view)) {
      const з = this.профили.следующийПрокси(id, this.библиотека.все(() => 0))
      if (з) console.log('[прокси] ротация профиля', id, слово('m.tabs.zapis'), з.id)
    }
    const своя = this.список.find((v) => v.profileId === id)
    if (своя) this.выбрать(своя.id)
    else this.восстановитьПрофиль(id)
    this.приСменеПрофиля?.() // потолок живых: лишний, самый давний, уснёт
  }

  // Вкладки профиля из прошлого запуска. Профили, которые не открывали, не поднимаем заранее (RAM: живая вкладка стоит дорого) —
  // их вкладки возвращаются, когда в профиль зашли. Нет сохранённого — одна стартовая.
  private восстанавливается = false
  private активнаяВПрофиле = new Map<number, number>() // какая вкладка была активной в каждом профиле (у неактивных поле «активная» чужое)
  private использованВ = new Map<number, number>() // когда профилем последний раз пользовались (для сна по бездействию и потолка)
  сон: Сон | null = null
  приСменеПрофиля: (() => void) | null = null
  восстановитьПрофиль(id: number, показывать = true): void {
    // Профиль спал в этом запуске — вернуть вкладки по адресам с позицией прокрутки; иначе из памяти прошлого запуска
    const сон = this.сон?.забрать(id)
    if (сон && сон.вкладки.length) {
      this.восстанавливается = true
      try {
        // Прокрутку передаём прямо в создать(): её возвращает поднять() — тот же код, что и при возврате одной вкладки из сна
        const ids = сон.вкладки.map((в) => this.создать(в.url === 'start' ? СТАРТ : в.url, id, false, { x: в.x, y: в.y }))
        if (показывать) this.выбрать(ids[Math.min(Math.max(сон.активная, 0), ids.length - 1)])
      } finally { this.восстанавливается = false }
      this.сообщить()
      return
    }
    const с = this.сессия.вкладкиПрофиля(id)
    if (!с || !с.urls.length) { if (показывать) this.создать(СТАРТ, id); return } // нечего возвращать: в фоне пустую стартовую не плодим
    this.восстанавливается = true
    try {
      // Вкладки, сохранённые при закрытии окна/выходе, несут и прокрутку: возвращаем так же, как из сна
      const ids = с.urls.map((u, i) => {
        const п = с.сон?.[i]
        return this.создать(u === 'start' ? СТАРТ : u, id, false, п ? { x: п.x, y: п.y } : undefined)
      })
      if (показывать) this.выбрать(ids[Math.min(Math.max(с.активная, 0), ids.length - 1)])
    } finally { this.восстанавливается = false }
    this.сообщить()
  }

  // Что запомнить: вкладки каждого профиля, у которого они сейчас живы (остальных сохранённое не трогаем).
  // Писать на диск отсюда НЕЛЬЗЯ: память сессии ключуется профилем, а профиль может быть открыт в двух окнах (вынесенная
  // вкладка), и окно, записавшее только свои вкладки, затёрло бы вкладки другого окна. Поэтому окно отдаёт снимок, а
  // складывает их Окна (okna.ts) и пишет один раз.
  снимокВкладок(): Record<number, { urls: string[]; активная: number; сон?: { title: string; x: number; y: number }[] }> {
    if (this.восстанавливается || this.активныйПрофиль <= 0) return {}
    const профили: Record<number, { urls: string[]; активная: number; сон?: { title: string; x: number; y: number }[] }> = {}
    for (const p of this.профили.все()) {
      const свои = this.список.filter((v) => v.profileId === p.id)
      if (!свои.length) continue
      // Стартовая — маркером, остальное только http(s): служебные и ошибочные страницы в память не берём.
      // У спящей вкладки адрес берём из записи сна: он уже проверен и приведён к тому же виду.
      const урлы = свои.map((v) => {
        if (v.спит) return v.спит.url
        const u = this.адресВкладки(v) // безопасно: вьюха могла закрыться между событием и снимком
        return этоСтарт(u) ? 'start' : /^https?:\/\//.test(u) ? u : null
      })
      const годные = свои.map((v, i) => ({ v, u: урлы[i] })).filter((x) => x.u !== null)
      if (!годные.length) continue
      const акт = Math.max(0, годные.findIndex((x) => x.v.id === this.активнаяВПрофиле.get(p.id)))
      профили[p.id] = { urls: годные.map((x) => x.u as string), активная: акт }
    }
    // Активный профиль в session.json больше не пишем: браузер всегда стартует без профиля, вкладки возвращаются, когда человек вошёл сам
    return профили
  }

  // --- для усыпления (sleep.ts) ---
  живые(): number[] { return [...new Set(this.список.map((v) => v.profileId))].filter((id) => id !== НЕТ_ПРОФИЛЯ) }
  использован(id: number): number { return this.использованВ.get(id) ?? 0 }
  числоВкладок2(id: number): number { return this.список.filter((v) => v.profileId === id).length }

  // Закрывает ВСЕ вкладки профиля, запомнив адрес, заголовок и прокрутку каждой. Активный профиль не трогаем никогда.
  // принудительно — закрытие окна: тогда снимаем и активный профиль (для сна по бездействию он по-прежнему неприкосновенен)
  async снятьВкладки(id: number, принудительно = false): Promise<ВкладкиСна | null> {
    if (id === this.активныйПрофиль && !принудительно) return null // активный профиль окна не усыпляем никогда
    const свои = this.список.filter((v) => v.profileId === id)
    if (!свои.length) return null
    const вкладки: ВкладкаСна[] = []
    let активная = 0
    for (const z of свои) {
      // Вкладка уже спит сама: её запись и есть то, что нужно профилю для сна — ещё раз читать с неё нечего
      if (z.спит || !z.view) {
        if (z.спит) { if (z.id === this.активнаяВПрофиле.get(id)) активная = вкладки.length; вкладки.push({ ...z.спит }) }
        continue
      }
      const wc = z.view.webContents, u = wc.getURL()
      const url = этоСтарт(u) ? 'start' : /^https?:\/\//.test(u) ? u : null
      if (!url) continue
      let x = 0, y = 0
      try {
        const п = await Promise.race([wc.executeJavaScript('[scrollX, scrollY]'), new Promise<null>((r) => setTimeout(() => r(null), 400))])
        if (Array.isArray(п)) [x, y] = п.map((n) => Math.round(Number(n) || 0))
      } catch { /* страница не отвечает — без прокрутки */ }
      if (z.id === this.активнаяВПрофиле.get(id)) активная = вкладки.length
      вкладки.push({ url, title: wc.getTitle(), x, y })
    }
    for (const z of свои) {
      this.использованаВ.delete(z.id)
      if (!z.view) continue
      try { this.окно.contentView.removeChildView(z.view) } catch { /* не была в окне */ }
      z.view.webContents.close()
    }
    this.список = this.список.filter((v) => v.profileId !== id)
    this.освободитьПрокси(id); this.ошибкиПрокси.delete(id); this.активнаяВПрофиле.delete(id)
    this.сообщить()
    return { вкладки, активная, уснулВ: Date.now() }
  }

  // Правило «какой сайт в каком профиле» (site-rules.ts): закреплённый домен в чужом профиле не открывается молча и профиль за человека не переключается —
  // задаётся вопрос плашкой. Восстановление сессии правилом не прерываем: это не действие человека.
  private разово = new Set<string>() // «открыть здесь всё равно»: профиль|хост, до закрытия окна
  private нарушает(profileId: number, url: string): boolean {
    const п = this.опции.правила; if (!п || this.восстанавливается || profileId === НЕТ_ПРОФИЛЯ) return false
    const х = хостИз(url); if (!х) return false
    const р = п.профильДля(х)
    if (!р || р.профильId === profileId || !this.профили.найти(р.профильId) || this.разово.has(`${profileId}|${х}`)) return false
    this.опции.спроситьПравило?.(url, р.профильId, р.домен)
    return true
  }
  разрешитьЗдесь(url: string): void { const х = хостИз(url); if (!х || this.активныйПрофиль === НЕТ_ПРОФИЛЯ) return; this.разово.add(`${this.активныйПрофиль}|${х}`); this.создать(url) }

  // «Выйти»: окно возвращается в состояние «без профиля» (одна нейтральная стартовая без сети) — после того как профили сняты
  кНейтральной(): void {
    this.активная = null; this.активныйПрофиль = НЕТ_ПРОФИЛЯ
    if (!this.список.some((v) => v.profileId === НЕТ_ПРОФИЛЯ)) this.создатьНейтральную()
    this.сообщить()
  }

  // Значения берутся из общих настроек Silas в момент создания; прокси по умолчанию (если задан и ещё есть в библиотеке) копируется
  создатьПрофиль(name: string, режим?: РежимОтпечатка): number {
    const д = { ...this.настройки.получить().новыйПрофиль }
    if (режим) д.режим = режим
    const з = д.proxyBibId !== undefined ? this.библиотека.найти(д.proxyBibId) : undefined
    const прокси = з ? { proxy: { tip: з.tip, host: з.host, port: з.port, ...(з.login ? { login: з.login } : {}), bibId: з.id }, proxyGeo: з.geo } : undefined
    const p = this.профили.создать(name, д, прокси)
    this.выбратьПрофиль(p.id)
    return p.id
  }

  /**
   * Разовый профиль: один заход, после которого не остаётся ничего. Создаём обычный профиль с пометкой razovyj —
   * при выходе из приложения он удаляется целиком (профиль, партиция, секреты, история), как будто его и не было.
   * Имя даём с временем: в менеджере среди сорока профилей «Разовый» без времени не отличить от прошлого разового.
   */
  создатьРазовый(): number {
    const имя = слово('m.tabs.razovyyProfil', { vremya: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) })
    const id = this.создатьПрофиль(имя)
    if (id) this.профили.пометитьРазовым(id)
    return id
  }

  // Удаление стирает и данные партиции — иначе куки «удалённого» аккаунта остались бы на диске.
  async удалитьПрофиль(id: number): Promise<void> {
    if (!this.профили.удалить(id)) return
    try { this.секреты.убратьВсе(id) } catch { console.error('[секреты] не удалось стереть секреты удалённого профиля') }
    // Пароли сайтов удалённого профиля — туда же: оставить их значило бы держать чужие пароли от аккаунтов, которых у нас больше нет
    try { this.опции.пароли?.убратьПрофиль(id) } catch { console.error('[пароли] не удалось стереть пароли удалённого профиля') }
    // История и закладки — тоже свойство профиля: остаться после его удаления они не имеют права
    try { this.опции.история?.убратьПрофиль(id) } catch { console.error('[история] не удалось стереть историю удалённого профиля') }
    this.опции.загрузки?.забытьПрофиль(id)
    this.опции.исключения?.забытьПрофиль(id); this.опции.разрешения?.забытьПрофиль(id); this.опции.правила?.убратьПрофиль(id)
    this.сессия.забытьПрофиль(id)
    await session.fromPartition(партиция(id)).clearStorageData()
    this.убратьВкладкиПрофиля(id)
  }

  // Убрать вкладки удалённого профиля из ЭТОГО окна. Отдельно от удаления, потому что профиль мог быть открыт в двух окнах
  // (вынесенная вкладка): сам профиль удаляется один раз, а вкладки надо закрыть в каждом окне, иначе во втором остались бы
  // живые вкладки профиля, которого больше нет (и его партиция, уже стёртая, начала бы заполняться заново).
  убратьВкладкиПрофиля(id: number): void {
    for (const z of this.список.filter((v) => v.profileId === id)) {
      this.использованаВ.delete(z.id)
      if (!z.view) continue
      try { this.окно.contentView.removeChildView(z.view) } catch { /* не была в окне */ }
      z.view.webContents.close()
    }
    this.список = this.список.filter((v) => v.profileId !== id)
    this.освободитьПрокси(id, true); this.ошибкиПрокси.delete(id)
    if (this.активныйПрофиль === id) {
      this.активная = null
      // свободный профиль: не открытый в другом окне (иначе он оказался бы открыт в двух окнах сразу)
      const все = this.профили.все()
      const следующий = (все.find((p) => !this.опции.занят?.(p.id)) ?? все[0]).id
      this.активныйПрофиль = -1
      this.выбратьПрофиль(следующий)
    } else this.сообщить()
  }

  перейти(url: string): void {
    const wc = this.текущая()
    if (!wc) return
    if (this.активныйПрофиль === НЕТ_ПРОФИЛЯ) return // без профиля идти некуда: ни одна страница не открывается, пока человек сам не вошёл в профиль
    // Без схемы — считаем адресом, если похоже на домен, иначе поиск.
    const похожеНаДомен = /^[^\s]+\.[^\s]{2,}$/.test(url)
    const полный = /^[a-z]+:\/\//i.test(url) ? url : похожеНаДомен ? `https://${url}` : `${ПОИСКОВИКИ[this.настройки.получить().поисковик].url}${encodeURIComponent(url)}`
    if (this.нарушает(this.активныйПрофиль, полный)) return // закреплён за другим профилем: плашка вместо перехода
    void wc.loadURL(полный)
  }

  назад(): void { this.текущая()?.navigationHistory.goBack() }
  вперёд(): void { this.текущая()?.navigationHistory.goForward() }
  обновить(): void { const wc = this.текущая(); if (wc && this.активная !== null && this.ошибкиВкладок.has(this.активная)) this.обновитьПослеОшибки(wc); else wc?.reload() }

  // Высота шапки меняется (раскрытая лента профилей), поэтому приходит параметром; последнюю помним,
  // чтобы новые вкладки и переключения раскладывались под актуальную шапку, а не под базовую.
  // Панель ИИ занимает полосу справа: вкладки должны не уходить под неё, а сужаться. Это не косметика — иначе правый край
  // страницы (а там живут кнопки «отправить», корзины, боковые меню сайтов) оказывается закрыт панелью.
  private отступСправа = 0
  задатьОтступСправа(px: number): void { this.отступСправа = Math.max(0, Math.round(px)); this.разложить() }

  /** Страница ушла в полный экран (плеер): шапки и панели нет, вьюха занимает всё окно. */
  полныйЭкран = false
  приПолномЭкране: ((вкл: boolean) => void) | null = null

  разложить(высотаШапки = this.высотаШапки): void {
    this.высотаШапки = высотаШапки
    this.приРазложении?.()
    const { width, height } = this.окно.getContentBounds()
    // В полном экране ни шапка, ни боковая панель места не занимают: иначе «во весь экран» у плеера означало бы
    // «во весь прямоугольник под шапкой», а это не полный экран, а издевательство.
    const верх = this.полныйЭкран ? 0 : высотаШапки
    const w = this.полныйЭкран ? width : Math.max(200, width - this.отступСправа) // панель не имеет права съесть страницу целиком
    for (const z of this.список) {
      z.view?.setBounds({ x: 0, y: верх, width: w, height: Math.max(0, height - верх) })
    }
  }

  /**
   * View для панели ИИ: та же партиция профиля (значит, те же куки и тот же вход на сайте), тот же отпечаток и тот же
   * прокси, что у вкладок. Иначе сайт ИИ видел бы другой браузер и другой IP, чем остальные страницы профиля, —
   * и это в лучшем случае лишний повод для проверки входа, а в худшем засвеченный домашний адрес.
   */
  async viewДляПанели(url: string): Promise<WebContentsView | null> {
    const profileId = this.активныйПрофиль
    if (profileId === НЕТ_ПРОФИЛЯ || !this.профили.найти(profileId)) return null
    if (this.опции.доступ && !this.опции.доступ()) return null
    const ses = session.fromPartition(партиция(profileId))
    включитьБлокировку(ses)
    this.опции.расширения?.подключить(ses, profileId)
    const профиль = this.профили.найти(profileId)!
    const отпечаток = отпечатокДляПрофиля(профиль, process.versions.chrome)
    ses.setUserAgent(отпечаток.userAgent, отпечаток.languages.join(','))
    // Прокси на партиции мог остаться на мёртвом порту ретранслятора (все вкладки профиля спят). Поднимаем заново,
    // и если не поднялся — панель просто не откроет страницу. Фейл-клоуз тот же, что у вкладок: лучше пусто, чем мимо прокси.
    if (профиль.proxy && профиль.proxy.tip !== 'net') await this.переприменитьПрокси(profileId)
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: join(__dirname, '../preload/page.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegrationInSubFrames: true,
        additionalArguments: [`--silas-fp=${encodeURIComponent(JSON.stringify(отпечаток))}`],
      },
    })
    const wc = view.webContents
    wc.setMaxListeners(40)
    if (профиль.skrytWebrtc) wc.setWebRTCIPHandlingPolicy('default_public_interface_only')
    this.слушатьКлавиши(wc)
    wc.on('context-menu', (_e, p) => this.приКонтекстном?.(wc, p))
    // Ссылки из панели («открыть в новой вкладке» у Клода) уходят ВКЛАДКОЙ этого же профиля, а не вторым окном панели
    wc.setWindowOpenHandler(({ url: u }) => { this.создать(u, profileId, true); return { action: 'deny' } })
    await wc.loadURL(url).catch(() => {}) // сетевая ошибка — забота панели, не причина падать
    return view
  }
  /** Профиль, под который панель поднимала свой view: сменился — панель пересоздаёт его (партицию у view не поменять). */
  профильДляПанели(): number { return this.активныйПрофиль }
  private текущая() {
    const wc = this.список.find((v) => v.id === this.активная)?.view?.webContents
    return wc && !wc.isDestroyed() ? wc : undefined
  }

  private сайтАктивной() {
    const wc = this.текущая()
    const д = wc && домен(wc.getURL())
    return wc && д ? { host: д, blocked: блокировок(wc.id), exempt: сайтОтключён(д) } : null
  }

  /** Адрес вкладки, безопасно: у закрытого или рухнувшего WebContents обращение к getURL() бросает. */
  private адресВкладки(z: Запись): string {
    if (z.спит) return z.спит.url
    try { return z.view && !z.view.webContents.isDestroyed() ? z.view.webContents.getURL() : '' } catch { return '' }
  }

  private сообщить(): void {
    if (this.уничтожено) return // окно закрыто: отправлять некуда, а попытка роняет процесс
    // ПАМЯТЬ СЕССИИ НЕ ИМЕЕТ ПРАВА ЛОМАТЬ ИНТЕРФЕЙС. Было так: снимок вкладок считался ПЕРЕД отправкой состояния в шапку,
    // и любая осечка в нём (а там читаются адреса вьюх, которые могли уже закрыться) обрывала сообщить() до отправки.
    // Снаружи это выглядело дико: вкладка в main закрыта, а в полосе висит, и дальше полоса не обновлялась вовсе.
    // Поймано стендом сна вкладок 20.11.2026: закрытие спящей вкладки срабатывало «через раз».
    // Запоминают все окна разом (okna.ts): иначе окно с вынесенной вкладкой затирало бы вкладки окна-владельца профиля.
    try {
      if (this.опции.запомнитьВсе) this.опции.запомнитьВсе()
      else this.сессия.запомнитьВкладки(this.снимокВкладок())
    } catch (e) {
      console.error('[вкладки] снимок для сессии не собрался:', e instanceof Error ? e.message : e)
    }
    this.приУзменении({
      activeId: this.активная,
      profiles: this.профили.все(),
      activeProfileId: this.активныйПрофиль,
      site: this.сайтАктивной(),
      proxyError: this.ошибкиПрокси.get(this.активныйПрофиль) ?? null,
      // Список лёгкий: имена и значки расширений кэшируются в extensions.ts, файл с диска читается один раз на расширение
      расширения: this.активныйПрофиль > 0 ? (this.расширенияШапки?.(this.активныйПрофиль) ?? []) : [],
      чат: this.чатДляШапки?.() ?? undefined,
      кошелёк: this.кошелёкДляШапки?.() ?? false,
      live: this.живые().length,
      downloads: this.опции.загрузки ? { ...this.опции.загрузки.сводка(this.активныйПрофиль), новые: this.загрузкиНовые?.(this.активныйПрофиль) ?? false } : undefined,
      zoom: (() => { const wc = this.текущая(); return wc && !wc.isDestroyed() && this.хостДля(wc.getURL()) ? Math.round(wc.getZoomFactor() * 100) : 100 })(),
      ceiling: this.настройки.получить().сон.потолок,
      avatarsUrl: this.профили.avatarsUrl(),
      // Спящая вкладка остаётся в полосе на своём месте: адрес и заголовок берём из записи сна, а шапка рисует её тусклой.
      // Прятать её нельзя — человек должен видеть, что вкладка никуда не делась, а не искать её в закрытых.
      tabs: this.список.filter((z) => z.profileId === this.активныйПрофиль).map((z) => ({
        id: z.id,
        url: z.спит ? дляАдреса(z.спит.url === 'start' ? СТАРТ : z.спит.url) : this.ошибкиВкладок.get(z.id)?.url ?? дляАдреса(z.view?.webContents.getURL() ?? ''), // на странице ошибки — исходный адрес, не путь к нашему файлу
        title: (z.спит ? z.спит.title : z.view?.webContents.getTitle()) || слово('tab.new'),
        loading: !z.спит && !!z.view?.webContents.isLoading(),
        ...(z.спит ? { sleeping: true as const } : {}),
      })),
    })
  }
}
