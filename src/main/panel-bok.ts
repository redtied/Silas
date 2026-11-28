// Боковая панель справа от страницы: закладка «Чат» (Pro) и закладка «Расширения».
//
// ПОЧЕМУ ОДНА ПАНЕЛЬ НА ДВА ДЕЛА. Полоса справа одна: две панели, каждая со своей шириной и своим крестиком, воевали
// бы за одно место, и человек получал бы «открыл чат — пропал кошелёк». Поэтому панель одна, а сверху закладки, как
// в боковой панели Chrome. Панель ИИ (ai-panel.ts) осталась отдельной сущностью: там в полосе живёт ЧУЖОЙ САЙТ в
// партиции профиля, у него своя шапка с сервисами и своя логика «отдать страницу в чат», и мешать это с нашими
// закладками значило бы переписать обе.
//
// ЗАЧЕМ ЗАКЛАДКА РАСШИРЕНИЙ. Расширение в Chrome показывает свой интерфейс во всплывающем окошке у кнопки. Это
// теперь есть (popup-rassh.ts), но попап живёт ровно до клика мимо — а у кошелька в его странице бывает наполовину
// введённый пароль от сейфа и список ожидающих подтверждений, которые нужно держать открытыми рядом со сайтом.
// Поэтому страница расширения доступна и панелью: попап — для «нажал и закрыл», панель — для «пусть висит».
//
// ЗАКЛАДКА ЧАТА ЕСТЬ ТОЛЬКО ПРИ ЖИВОМ Pro. Не «есть, но с замком»: замок на месте работающей кнопки — это и есть то
// самое враньё покупателю, за которое уже прилетало (замок на «Шаблоне страны» при купленном Pro). Нет Pro — нет
// полосы закладок вовсе, панель выглядит как прежняя панель расширения.
//
// Устройство: два соседних view — наша шапка (startpage/ext.html) и содержимое. Содержимое для чата — наша же
// страница (startpage/chat.html, обычная партиция: переписка принадлежит аккаунту, а не профилю), для расширения —
// chrome-extension://… в партиции профиля.
import { WebContentsView, ipcMain, session, type BaseWindow, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import { КАНАЛ, type ЗакладкаПанели, type СостояниеПанелиРасширения } from '../shared/ipc'
import { словоПреграды } from './rassh-beda'
import type { Вкладки } from './tabs'
import type { Настройки } from './settings'
import type { Расширения, СтраницаРасширения } from './extensions'

const ШИРИНЫ = [360, 460, 580] as const
const ВЫСОТА_ШАПКИ_ПАНЕЛИ = 38

export class БоковаяПанель {
  private шапка: WebContentsView | null = null
  private страница: WebContentsView | null = null // содержимое закладки «Расширения»
  private чатView: WebContentsView | null = null // содержимое закладки «Чат» — наша страница
  private кошView: WebContentsView | null = null // содержимое закладки «Кошелёк» — наша страница
  private профильСтраницы = -1
  private ид = '' // какое расширение показано
  private закладка: ЗакладкаПанели = 'ext'
  private открыта = false
  private ширина: number
  private готовится = false
  private таймерВыгрузки: NodeJS.Timeout | null = null // закрытая панель отпускает страницу расширения не сразу, а по сроку
  приКонтекстном: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null
  /** Закреплённые в шапке расширения текущего профиля: панель показывает булавку нажатой. Подставляет окно. */
  закреплённые: () => string[] = () => []
  /** Живой ли Pro: от этого зависит, есть ли закладка чата вообще. Подставляет окно (лицензия живёт одна на приложение). */
  проЕсть: () => boolean = () => false
  /** Непрочитанные в чате — кружок на закладке. Подставляет окно. */
  непрочитано: () => number = () => 0
  /** Сказать человеку плашкой в шапке окна (почему расширение здесь не заработает). Подставляет окно. */
  сказать: (текст: string) => void = () => {}

  constructor(private окно: BaseWindow, private вкладки: Вкладки, private настройки: Настройки, private расширения: Расширения) {
    const п = настройки.получить().панельРасширения
    this.ширина = ШИРИНЫ.includes((п?.ширина ?? 0) as (typeof ШИРИНЫ)[number]) ? (п!.ширина as number) : ШИРИНЫ[0]

    const своя = (e: IpcMainEvent) => !!this.шапка && e.sender === this.шапка.webContents
    ipcMain.on(КАНАЛ.нРасшПанельЗакрыть, (e) => { if (своя(e)) this.закрыть() })
    ipcMain.on(КАНАЛ.нРасшПанельВыбрать, (e, ид: unknown) => { if (своя(e) && typeof ид === 'string') void this.открыть(ид) })
    ipcMain.on(КАНАЛ.нРасшПанельОбновить, (e) => { if (своя(e)) this.содержимое()?.webContents.reload() })
    ipcMain.on(КАНАЛ.нРасшПанельШире, (e) => { if (своя(e)) this.следующаяШирина() })
    ipcMain.on(КАНАЛ.нРасшПанельЗакладка, (e, з: unknown) => { if (своя(e) && (з === 'chat' || з === 'ext')) void this.открытьЗакладку(з) })
    вкладки.наверх.push(() => { if (this.открыта) this.наверх() })
  }

  естьЛи(): boolean { return this.открыта }
  async переключить(): Promise<void> { if (this.открыта) this.закрыть(); else await this.открыть() }

  /** Кнопка чата в шапке: открыть панель сразу на чате, а если чат уже показан — закрыть (одна кнопка на оба жеста). */
  async переключитьЧат(): Promise<void> {
    if (!this.проЕсть()) return
    if (this.открыта && this.закладка === 'chat') { this.закрыть(); return }
    await this.открытьЗакладку('chat')
  }

  /** Включён ли кошелёк у текущего профиля: от этого зависит, есть ли его закладка. Подставляет окно. */
  кошелёкЕсть: () => boolean = () => false

  /** Кнопка кошелька и запрос сайта «дай счёт»: панель открывается сразу на кошельке. */
  async переключитьКошелёк(открыть?: boolean): Promise<void> {
    if (!this.кошелёкЕсть()) return
    if (!открыть && this.открыта && this.закладка === 'wallet') { this.закрыть(); return }
    await this.открытьЗакладку('wallet')
  }

  private содержимое(): WebContentsView | null {
    return this.закладка === 'chat' ? this.чатView : this.закладка === 'wallet' ? this.кошView : this.страница
  }

  /** Расширения, которые реально загружены в партицию ТЕКУЩЕГО профиля, вместе с их страницами. */
  private доступные(): СтраницаРасширения[] {
    const профиль = this.вкладки.профильДляПанели()
    if (профиль <= 0) return []
    return this.расширения.страницы(session.fromPartition(`persist:profile-${профиль}`))
  }

  async открытьЗакладку(з: ЗакладкаПанели): Promise<void> {
    if (з === 'chat' && !this.проЕсть()) return
    if (з === 'wallet' && !this.кошелёкЕсть()) return
    if (з !== this.закладка) {
      // Содержимое прошлой закладки убираем из окна, но не выгружаем: вернуться на неё человек может через секунду,
      // а поднимать заново — потерять введённое в поле (и в чате, и в кошельке).
      const прошлое = this.содержимое()
      if (прошлое) { try { this.окно.contentView.removeChildView(прошлое) } catch { /* не была в окне */ } }
      this.закладка = з
    }
    await this.открыть()
  }

  async открыть(ид?: string): Promise<void> {
    if (this.готовится) return
    this.отменитьВыгрузку() // панель снова нужна — срок на выгрузку сбрасываем
    if (ид !== undefined) this.закладка = 'ext' // пришли за конкретным расширением — значит, за закладкой расширений
    if (this.закладка === 'chat' && !this.проЕсть()) this.закладка = 'ext'
    if (this.закладка === 'wallet' && !this.кошелёкЕсть()) this.закладка = 'ext'
    this.готовится = true
    try {
      this.шапка ??= this.создатьШапку()
      if (this.закладка === 'chat') {
        this.чатView ??= this.создатьЧат()
      } else if (this.закладка === 'wallet') {
        this.кошView ??= this.нашаСтраница('koshelek.html')
      } else if (!(await this.поднятьРасширение(ид))) return
      this.открыта = true
      this.наверх()
      this.разложить()
      this.вкладки.задатьОтступСправа(this.ширина)
      this.слатьСостояние()
      this.содержимое()?.webContents.focus()
    } finally { this.готовится = false }
  }

  /** Поднять страницу выбранного расширения. false — поднимать нечего и панель открывать незачем. */
  private async поднятьРасширение(ид?: string): Promise<boolean> {
    const список = this.доступные()
    if (!список.length) return false // расширений в профиле нет — показывать нечего
    const хочу = список.find((р) => р.ид === ид) ?? список.find((р) => р.ид === this.ид) ?? список[0]
    // Расширение, которое этот движок не поднимет (модульный служебный воркер), не открываем вовсе: его страница
    // загрузится и покажет пустой прямоугольник, и человек будет думать, что сломались мы. Говорим прямо.
    if (хочу.преграда.startsWith('ext.beda.swModule')) { this.сказать(словоПреграды(хочу.преграда, хочу.имя)); return false }
    // Сменилось расширение или профиль — поднимаем страницу заново: партицию и адрес у готового view не поменять
    if (this.страница && (хочу.ид !== this.ид || this.профильСтраницы !== this.вкладки.профильДляПанели())) this.снятьСтраницу()
    this.ид = хочу.ид
    if (this.страница) return true
    if (!хочу.адрес) return true // у расширения нет своей страницы: шапка скажет это словами, панель всё равно открываем
    const v = await this.вкладки.viewДляПанели(хочу.адрес)
    if (!v) return false
    this.страница = v
    this.профильСтраницы = this.вкладки.профильДляПанели()
    return true
  }

  закрыть(): void {
    if (!this.открыта) return
    this.открыта = false
    for (const v of [this.шапка, this.страница, this.чатView, this.кошView]) if (v) { try { this.окно.contentView.removeChildView(v) } catch { /* не была в окне */ } }
    // Страницу расширения сразу НЕ выгружаем: у кошелька в ней может быть наполовину введённый пароль от сейфа,
    // а закрытие панели — это «убрать с глаз», а не «выйти». Но и вечно держать нельзя: это фоновая страница,
    // которая ест память как вкладка. Отпускаем по тому же сроку, что и вкладки (0 — человек сон отключил).
    this.завестиВыгрузку()
    this.вкладки.задатьОтступСправа(0)
    this.вкладки.сфокусировать()
  }

  private завестиВыгрузку(): void {
    this.отменитьВыгрузку()
    const мин = this.настройки.получить().сон?.вкладкиМинут ?? 0
    if (мин <= 0) return
    this.таймерВыгрузки = setTimeout(() => { this.таймерВыгрузки = null; if (!this.открыта) { this.снятьСтраницу(); this.снятьЧат() } }, мин * 60_000)
  }
  private отменитьВыгрузку(): void { if (this.таймерВыгрузки) { clearTimeout(this.таймерВыгрузки); this.таймерВыгрузки = null } }

  уничтожить(): void {
    this.отменитьВыгрузку()
    this.открыта = false
    for (const v of [this.шапка, this.страница, this.чатView, this.кошView]) { try { v?.webContents.close() } catch { /* уже */ } }
    this.шапка = null; this.страница = null; this.чатView = null; this.кошView = null; this.профильСтраницы = -1
  }

  private снятьСтраницу(): void {
    if (!this.страница) return
    try { this.окно.contentView.removeChildView(this.страница) } catch { /* не была в окне */ }
    try { this.страница.webContents.close() } catch { /* уже */ }
    this.страница = null
    this.профильСтраницы = -1
  }

  private снятьЧат(): void {
    if (!this.чатView) return
    try { this.окно.contentView.removeChildView(this.чатView) } catch { /* не была в окне */ }
    try { this.чатView.webContents.close() } catch { /* уже */ }
    this.чатView = null
  }

  private следующаяШирина(): void {
    const i = ШИРИНЫ.indexOf(this.ширина as (typeof ШИРИНЫ)[number])
    this.ширина = ШИРИНЫ[(i + 1) % ШИРИНЫ.length]
    this.настройки.задать({ панельРасширения: { ширина: this.ширина } })
    if (!this.открыта) return
    this.разложить()
    this.вкладки.задатьОтступСправа(this.ширина)
    this.слатьСостояние()
  }

  private создатьШапку(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault() })
    v.webContents.on('did-finish-load', () => this.слатьСостояние())
    v.webContents.on('context-menu', (_e, p) => this.приКонтекстном?.(v.webContents, p))
    v.webContents.loadFile(join(__dirname, '../startpage/ext.html')).catch(() => {})
    return v
  }

  /**
   * Страница чата. Партиция обычная (не профиля) и это осознанно: переписка и ключ Nostr принадлежат аккаунту
   * браузера, а не отдельному профилю, — иначе переключение профиля меняло бы человеку собеседников.
   * Ссылки из сообщений открываются вкладкой активного профиля: сам чат никуда не ходит.
   */
  private создатьЧат(): WebContentsView { return this.нашаСтраница('chat.html') }

  /** Наша страница содержимым панели (чат, кошелёк): обычная партиция, наружу не ходит, ссылки — вкладкой профиля. */
  private нашаСтраница(файл: string): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault() })
    v.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) this.вкладки.создать(url); return { action: 'deny' } })
    v.webContents.on('context-menu', (_e, p) => this.приКонтекстном?.(v.webContents, p))
    v.webContents.loadFile(join(__dirname, '../startpage/' + файл)).catch(() => {})
    return v
  }

  private наверх(): void {
    const с = this.содержимое()
    for (const v of [this.шапка, с]) if (v) this.окно.contentView.addChildView(v)
  }

  разложить(): void {
    if (!this.открыта || !this.шапка) return
    const { width, height } = this.окно.getContentBounds()
    const верх = this.вкладки.высотаШапкиСейчас()
    const w = Math.min(this.ширина, Math.max(260, width - 240))
    const x = width - w
    this.шапка.setBounds({ x, y: верх, width: w, height: ВЫСОТА_ШАПКИ_ПАНЕЛИ })
    this.содержимое()?.setBounds({ x, y: верх + ВЫСОТА_ШАПКИ_ПАНЕЛИ, width: w, height: Math.max(0, height - верх - ВЫСОТА_ШАПКИ_ПАНЕЛИ) })
  }

  /** Новое сообщение: кружок на закладке должен появиться, даже когда панель открыта на расширениях. */
  обновитьЧат(): void { if (this.открыта) this.слатьСостояние() }

  private слатьСостояние(): void {
    const с: СостояниеПанелиРасширения = {
      ид: this.ид,
      ширина: this.ширина,
      закладка: this.закладка,
      чат: this.проЕсть(),
      кошелёк: this.кошелёкЕсть(),
      непрочитано: this.непрочитано(),
      расширения: this.доступные().map((р) => ({ ид: р.ид, имя: р.имя, естьСтраница: !!р.адрес, закреп: this.закреплённые().includes(р.ид) })),
    }
    if (this.шапка && !this.шапка.webContents.isDestroyed()) this.шапка.webContents.send(КАНАЛ.нРасшПанельСостояние, с)
  }
}
