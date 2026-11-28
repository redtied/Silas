// Панель Клода и ГПТ справа от страницы. Главное решение, и оно Васино: НИКАКИХ API-ключей. Человек заходит на claude.ai
// или chatgpt.com точно так же, как в хроме, — своим логином, в партиции СВОЕГО профиля. Поэтому:
//   • токены мы не фронтим и не платим за них (на этом бюджете иначе и нельзя);
//   • у каждого профиля свой вход в ИИ, как и всё остальное в профиле;
//   • никакого нашего сервера в середине: браузер говорит с сайтом напрямую, через прокси профиля.
//
// Панель — это ДВА view в одной полосе: наша тонкая шапка (startpage/ai.html) и под ней сам сайт. Сайт нельзя положить
// в iframe на нашу страницу: и claude.ai, и chatgpt.com запрещают это заголовками, да и отпечаток у фрейма был бы наш.
// Поэтому шапка и сайт — соседи, а не вложены друг в друга.
//
// Ширина — три предустановки, а не перетаскивание края. Перетаскивать границу панели нечем: как только курсор уходит с
// нашей шапки на страницу сайта, события достаются сайту, а не нам. Честные кнопки лучше ручки, которая срывается.
import { WebContentsView, ipcMain, clipboard, type BaseWindow, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { вJS } from '../shared/vjs'
import { КАНАЛ, type СервисИИ, type СостояниеПанелиИИ } from '../shared/ipc'
import type { Вкладки } from './tabs'
import type { Настройки } from './settings'

const ПАПКА_СТРАНИЦ = pathToFileURL(join(__dirname, '../startpage')).href + '/'
export const АДРЕС_ИИ: Record<СервисИИ, string> = { claude: 'https://claude.ai/new', gpt: 'https://chatgpt.com/' }
const ШИРИНЫ = [360, 460, 580] as const
const ВЫСОТА_ШАПКИ_ПАНЕЛИ = 38
const МАКС_ШАПКА_ПАНЕЛИ = 220 // выше — это уже не шапка, а второй экран поверх сайта

/**
 * Вставить текст в поле ввода чата. Выполняется В СТРАНИЦЕ САЙТА (executeJavaScript), поэтому функция обязана быть
 * самодостаточной: никаких внешних переменных, только аргумент. Порядок попыток — от честного к грубому:
 *   1) поле, которое сайт сам считает вводом (contenteditable или textarea в форме);
 *   2) первая видимая textarea;
 * и в каждом случае шлём input-события, иначе React и Vue не замечают, что в поле что-то появилось.
 * Отправку НЕ делаем: человек должен видеть, что уходит, и дописать свой вопрос.
 */
function вставитьВЧат(текст: string): boolean {
  const видимо = (э: Element): boolean => {
    const r = (э as HTMLElement).getBoundingClientRect()
    return r.width > 40 && r.height > 10
  }
  const поля = [...document.querySelectorAll('[contenteditable="true"], textarea')].filter(видимо) as HTMLElement[]
  const поле = поля[поля.length - 1] // поле ввода у чатов внизу страницы
  if (!поле) return false
  поле.focus()
  if (поле instanceof HTMLTextAreaElement) {
    const с = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    const было = поле.value
    const стало = было ? было + '\n' + текст : текст
    if (с) с.call(поле, стало); else поле.value = стало
  } else {
    // contenteditable: вставляем как ввод, а не через innerHTML — редактор чата сам построит свою разметку
    const ок = document.execCommand('insertText', false, (поле.textContent ? '\n' : '') + текст)
    if (!ок) поле.append(document.createTextNode(текст))
  }
  поле.dispatchEvent(new Event('input', { bubbles: true }))
  поле.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

/** Собрать http(s)-ссылки со страницы чата: и настоящие ссылки, и адреса, написанные текстом. Тоже самодостаточна. */
function собратьСоСтраницы(): string[] {
  const вых: string[] = []
  const добавить = (с: string) => { const т = с.replace(/[),.;'"»]+$/, ''); if (/^https?:\/\/[^\s]+$/i.test(т) && !вых.includes(т)) вых.push(т) }
  for (const a of document.querySelectorAll('a[href]')) добавить((a as HTMLAnchorElement).href)
  const текст = document.body ? document.body.innerText.slice(-20000) : ''
  for (const м of текст.match(/https?:\/\/[^\s<>"']+/gi) ?? []) добавить(м)
  return вых.slice(0, 12)
}

export class ПанельИИ {
  private шапка: WebContentsView | null = null
  private сайт: WebContentsView | null = null
  private профильСайта = -1 // под какой профиль поднят сайт: партицию у готового view не поменять
  private открыта = false
  private сервис: СервисИИ
  private ширина: number
  private готовится = false // пока сайт поднимается, второе нажатие не должно поднимать второй
  private таймерВыгрузки: NodeJS.Timeout | null = null // закрытая панель отпускает сайт не сразу, а по сроку
  private ссылки: string[] = [] // найденные в ответе ссылки: показываются кнопками, открываются только по щелчку человека
  private высотаШапки = ВЫСОТА_ШАПКИ_ПАНЕЛИ // растёт под вторую строку, см. КАНАЛ.нИИВысота

  constructor(private окно: BaseWindow, private вкладки: Вкладки, private настройки: Настройки) {
    const п = настройки.получить().панельИИ
    this.сервис = п?.сервис === 'gpt' ? 'gpt' : 'claude'
    this.ширина = ШИРИНЫ.includes((п?.ширина ?? 0) as (typeof ШИРИНЫ)[number]) ? (п!.ширина as number) : ШИРИНЫ[1]

    // Каналы общие на все окна, поэтому берём только вызовы от шапки СВОЕЙ панели
    const своя = (e: IpcMainEvent) => !!this.шапка && e.sender === this.шапка.webContents
    ipcMain.on(КАНАЛ.нИИЗакрыть, (e) => { if (своя(e)) this.закрыть() })
    // Шапка панели раздвигается под вторую строку (ссылки из ответа). Высоту считает сама страница: только она знает,
    // сколько строк получилось. Без этого вьюха оставалась 38 px, и ссылки обрезались, налезая обрывками на сайт.
    ipcMain.on(КАНАЛ.нИИВысота, (e, px: unknown) => {
      if (!своя(e) || typeof px !== 'number' || !Number.isFinite(px)) return
      const н = Math.max(ВЫСОТА_ШАПКИ_ПАНЕЛИ, Math.min(МАКС_ШАПКА_ПАНЕЛИ, Math.round(px)))
      if (н === this.высотаШапки) return
      this.высотаШапки = н
      console.log('[панель ИИ] шапка стала', н, 'px (вторая строка со ссылками)')
      this.разложить()
    })
    ipcMain.on(КАНАЛ.нИИСервис, (e, с: unknown) => { if (своя(e) && (с === 'claude' || с === 'gpt')) void this.задатьСервис(с) })
    ipcMain.on(КАНАЛ.нИИОбновить, (e) => { if (своя(e)) this.сайт?.webContents.reload() })
    ipcMain.on(КАНАЛ.нИИШире, (e) => { if (своя(e)) this.следующаяШирина() })
    ipcMain.on(КАНАЛ.нИИВВкладку, (e) => {
      if (!своя(e)) return
      const url = this.сайт?.webContents.getURL()
      if (url && /^https?:/.test(url)) this.вкладки.создать(url)
      this.закрыть()
      // Содержимое уехало во вкладку — держать его ещё и в панели значило бы два процесса на одну и ту же страницу
      this.снятьСайт()
    })
    // --- связь панели с браузером (пункт 9 плана) ---
    //
    // ПОЧЕМУ НЕ «ИИ САМ УПРАВЛЯЕТ БРАУЗЕРОМ». У нас нет API-ключа и нет структурированного ответа: в панели открыт
    // обычный сайт, и всё, что мы можем прочитать, — это его DOM. Разбирать текст ответа и выполнять его как команды
    // значило бы дать чужой странице право открывать что угодно в профиле человека. Поэтому связь двусторонняя, но
    // РЕШАЕТ ВСЕГДА ЧЕЛОВЕК: мы отдаём в чат то, что он просит отдать, и открываем только ссылки, по которым он
    // щёлкнул сам. Сайт ничего не инициирует.
    ipcMain.on(КАНАЛ.нИИСоСтраницы, (e) => { if (своя(e)) void this.взятьСоСтраницы() })
    ipcMain.on(КАНАЛ.нИИСсылки, (e) => { if (своя(e)) void this.собратьСсылки() })
    ipcMain.on(КАНАЛ.нИИОткрыть, (e, url: unknown) => {
      if (!своя(e) || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
      // Открываем во вкладке ТОГО ЖЕ профиля: панель живёт в его партиции, и ссылка из чата не должна утащить
      // человека в другой профиль
      this.вкладки.создать(url)
    })
    // Смена вкладки возвращает оверлеи наверх; панель тоже должна остаться поверх (она сосед страницы, но вьюхи
    // складываются порядком добавления)
    вкладки.наверх.push(() => { if (this.открыта) this.наверх() })
  }

  /**
   * «Со страницы»: отдать в чат адрес, заголовок и выделенный текст активной вкладки.
   * Вставляем в поле ввода сайта сами — у claude.ai и chatgpt.com это contenteditable или textarea. Если поле не
   * нашлось (сайт переделали), текст уходит в буфер обмена, и человек вставляет его руками: молча потерять его
   * нельзя, а угадывать разметку чужого сайта вечно не получится.
   */
  private async взятьСоСтраницы(): Promise<void> {
    const wc = this.вкладки.текущаяДляПанели()
    if (!wc || !this.сайт) { this.сказать('ai.noPage'); return }
    const url = wc.getURL()
    if (!/^https?:/i.test(url)) { this.сказать('ai.noPage'); return }
    let выделено = ''
    try { выделено = String(await wc.executeJavaScript('String(getSelection ? getSelection() : "").slice(0, 4000)', true) ?? '') } catch { /* страница не ответила — обойдёмся адресом */ }
    const текст = [wc.getTitle(), url, выделено.trim()].filter(Boolean).join('\n')
    let вставлено = false
    try {
      вставлено = Boolean(await this.сайт.webContents.executeJavaScript(`(${вставитьВЧат.toString()})(${вJS(текст)})`, true))
    } catch { вставлено = false }
    if (вставлено) { this.сказать('ai.sent'); return }
    clipboard.writeText(текст)
    this.сказать('ai.copied')
  }

  /**
   * «Ссылки из ответа»: собрать http(s)-ссылки со страницы чата и показать их в шапке кнопками.
   * Берём и явные ссылки, и адреса из текста (ИИ часто пишет их словами, без разметки). Ничего не открываем сами:
   * это чужая страница, и решение «открыть» принимает человек.
   */
  private async собратьСсылки(): Promise<void> {
    if (!this.сайт) { this.сказать('ai.noLinks'); return }
    let ссылки: string[] = []
    try {
      const р = await this.сайт.webContents.executeJavaScript(`(${собратьСоСтраницы.toString()})()`, true)
      if (Array.isArray(р)) ссылки = р.filter((x): x is string => typeof x === 'string' && /^https?:\/\//i.test(x)).slice(0, 12)
    } catch { ссылки = [] }
    this.ссылки = ссылки
    this.слатьСостояние()
    if (!ссылки.length) this.сказать('ai.noLinks')
  }

  private сказать(ключ: string): void {
    if (this.шапка && !this.шапка.webContents.isDestroyed()) this.шапка.webContents.send(КАНАЛ.нИИСказать, ключ)
  }

  естьЛи(): boolean { return this.открыта }

  async переключить(): Promise<void> { if (this.открыта) this.закрыть(); else await this.открыть() }

  async открыть(сервис?: СервисИИ): Promise<void> {
    if (this.готовится) return
    this.отменитьВыгрузку() // панель снова нужна — срок на выгрузку сбрасываем
    if (сервис && сервис !== this.сервис) { this.сервис = сервис; this.запомнить(); if (this.сайт) { this.снятьСайт() } }
    // Профиль сменился с прошлого раза — сайт поднимаем заново: партиция (а значит, вход и куки) у view неизменна
    if (this.сайт && this.профильСайта !== this.вкладки.профильДляПанели()) this.снятьСайт()
    this.готовится = true
    try {
      this.шапка ??= this.создатьШапку()
      if (!this.сайт) {
        const v = await this.вкладки.viewДляПанели(АДРЕС_ИИ[this.сервис])
        if (!v) return // без профиля и без входа по номеру панель не поднимаем: это была бы сеть от имени непонятно кого
        this.сайт = v
        this.профильСайта = this.вкладки.профильДляПанели()
      }
      this.открыта = true
      this.наверх()
      this.разложить()
      this.вкладки.задатьОтступСправа(this.ширина)
      this.слатьСостояние()
      this.сайт.webContents.focus()
    } finally { this.готовится = false }
  }

  закрыть(): void {
    if (!this.открыта) return
    this.открыта = false
    for (const v of [this.шапка, this.сайт]) if (v) { try { this.окно.contentView.removeChildView(v) } catch { /* не была в окне */ } }
    // Сам сайт сразу НЕ уничтожаем: человек закрыл панель на минуту, а разговор с ИИ перезагружать — потерять его.
    // Но и держать его вечно нельзя: закрытая панель — это фоновая страница, которая ест столько же памяти, сколько
    // вкладка, а памяти у нас в обрез. Поэтому выгружаем по тому же сроку, что и вкладки (0 — человек сон отключил).
    this.завестиВыгрузку()
    this.вкладки.задатьОтступСправа(0)
    this.вкладки.сфокусировать()
  }

  /** Сколько закрытая панель держит сайт в памяти: берём срок усыпления вкладок — закрытая панель это та же фоновая страница. */
  private завестиВыгрузку(): void {
    this.отменитьВыгрузку()
    const мин = this.настройки.получить().сон?.вкладкиМинут ?? 0
    if (мин <= 0) return
    this.таймерВыгрузки = setTimeout(() => { this.таймерВыгрузки = null; if (!this.открыта) this.снятьСайт() }, мин * 60_000)
  }
  private отменитьВыгрузку(): void { if (this.таймерВыгрузки) { clearTimeout(this.таймерВыгрузки); this.таймерВыгрузки = null } }

  /** Окно закрывается: гасим оба view, иначе они останутся жить без окна. */
  уничтожить(): void {
    this.отменитьВыгрузку()
    this.открыта = false
    for (const v of [this.шапка, this.сайт]) { try { v?.webContents.close() } catch { /* уже */ } }
    this.шапка = null; this.сайт = null; this.профильСайта = -1
  }

  private снятьСайт(): void {
    if (!this.сайт) return
    try { this.окно.contentView.removeChildView(this.сайт) } catch { /* не была в окне */ }
    try { this.сайт.webContents.close() } catch { /* уже */ }
    this.сайт = null
    this.профильСайта = -1
  }

  private async задатьСервис(с: СервисИИ): Promise<void> {
    if (с === this.сервис) return
    this.сервис = с
    this.запомнить()
    this.снятьСайт()
    await this.открыть()
  }

  private следующаяШирина(): void {
    const i = ШИРИНЫ.indexOf(this.ширина as (typeof ШИРИНЫ)[number])
    this.ширина = ШИРИНЫ[(i + 1) % ШИРИНЫ.length]
    this.запомнить()
    if (!this.открыта) return
    this.разложить()
    this.вкладки.задатьОтступСправа(this.ширина)
    this.слатьСостояние()
  }

  private запомнить(): void { this.настройки.задать({ панельИИ: { сервис: this.сервис, ширина: this.ширина } }) }

  private создатьШапку(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    // Шапка панели — одна наша страница и никуда не ходит (сам сайт живёт соседним view, с партицией профиля)
    v.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault() })
    v.webContents.on('did-finish-load', () => this.слатьСостояние())
    v.webContents.on('context-menu', (_e, p) => this.приКонтекстном?.(v.webContents, p))
    v.webContents.loadFile(join(__dirname, '../startpage/ai.html')).catch(() => {})
    return v
  }
  приКонтекстном: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null

  private наверх(): void {
    for (const v of [this.шапка, this.сайт]) if (v) this.окно.contentView.addChildView(v)
  }

  разложить(): void {
    if (!this.открыта || !this.шапка || !this.сайт) return
    const { width, height } = this.окно.getContentBounds()
    const верх = this.вкладки.высотаШапкиСейчас()
    const w = Math.min(this.ширина, Math.max(260, width - 240)) // на узком окне панель уступает странице
    const x = width - w
    this.шапка.setBounds({ x, y: верх, width: w, height: this.высотаШапки })
    this.сайт.setBounds({ x, y: верх + this.высотаШапки, width: w, height: Math.max(0, height - верх - this.высотаШапки) })
  }

  private слатьСостояние(): void {
    const с: СостояниеПанелиИИ = { сервис: this.сервис, ширина: this.ширина, адрес: this.сайт?.webContents.getURL() ?? '', ссылки: this.ссылки }
    if (this.шапка && !this.шапка.webContents.isDestroyed()) this.шапка.webContents.send(КАНАЛ.нИИСостояние, с)
  }
}

/** Проверка источника для каналов панели (на случай, если канал позовут не из нашей страницы). */
export const изНашейСтраницы = (e: IpcMainEvent): boolean => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА_СТРАНИЦ)
