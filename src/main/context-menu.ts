// Контекстное меню страницы — СВОЁ. Нативное Menu выглядит как чужая программа и выдаёт, что мы Electron. Устроено как меню профиля
// (menu.ts) и окно настроек: отдельный прозрачный WebContentsView поверх вкладки, setBackgroundColor('#00000000'), addChildView последним и
// removeChildView при закрытии (css-ом не прячем — спрятанный view продолжил бы перехватывать клики по странице).
// Закрывается: клик вне, Esc, колесо, смена вкладки/профиля, уход фокуса окна, изменение размера. Состав пунктов — по params события
// context-menu: показываем то, что относится к месту клика, а не всё подряд. Действия выполняет main над тем WebContents, где кликнули.
import { WebContentsView, ipcMain, clipboard, dialog, type BaseWindow, type WebContents, type ContextMenuParams } from 'electron'
import { join } from 'node:path'
import { слово } from '../shared/i18n'
import { уходСлоя, отменитьУход, Сторож, снятьСлой } from './sloy'
import { КАНАЛ, type ПунктКонтекста, type СостояниеКонтекста } from '../shared/ipc'
import { ПОИСКОВИКИ } from '../shared/search'
import type { Вкладки } from './tabs'
import type { Профили } from './profiles'
import type { Настройки } from './settings'

const мп0 = (id: string, текст: string, включён = true): ПунктКонтекста => ({ id, текст, включён })
const ЕСТЬ_СХЕМА = /^https?:\/\//i // открывать ссылки из страницы можно только http(s): javascript:, file:, data: — нет

export interface ВнешнееКонтекста {
  профилиДругихОкон(): number[]
  открытьВПрофиле(id: number, url: string): void
  найтиНаСтранице(текст: string): void
  /** Шапка ЭТОГО окна: только от неё принимаем просьбу открыть меню вкладки (каналы общие на все окна). */
  шапка(): WebContents | null
  /** В закладки / из закладок для вкладки с этим id. Возвращает, в закладках ли она теперь. */
  закладка(ид: number): boolean
  вЗакладках(ид: number): boolean
}

export class КонтекстноеМеню {
  private view: WebContentsView | null = null
  private готов = false
  private открыто = false
  private сторож: Сторож | null = null
  private состояние: СостояниеКонтекста | null = null
  private цель: { wc: WebContents; p: ContextMenuParams } | null = null
  private цельВкладка: number | null = null // меню открыто по правому клику на вкладке: её id

  constructor(private окно: BaseWindow, private вкладки: Вкладки, private профили: Профили, private настройки: Настройки, private внешнее: ВнешнееКонтекста) {
    ipcMain.on(КАНАЛ.ctxДействие, (e, a: { id?: unknown; профиль?: unknown }) => { if (this.свой(e.sender) && a && typeof a.id === 'string') this.действие(a.id, typeof a.профиль === 'number' ? a.профиль : undefined) })
    ipcMain.on(КАНАЛ.ctxЗакрыть, (e) => { if (this.свой(e.sender)) this.закрыть() })
    // Правый клик по вкладке в полосе: зовёт шапка ЭТОГО окна (её webContents знает только оно само)
    ipcMain.on(КАНАЛ.нМенюВкладки, (e, ид: unknown, x: unknown, y: unknown) => {
      if (e.sender !== this.внешнее.шапка() || !Number.isInteger(ид)) return
      this.показатьДляВкладки(ид as number, Math.max(0, Math.round(Number(x) || 0)), Math.max(0, Math.round(Number(y) || 0)))
    })
    вкладки.приКонтекстном = (wc, p) => this.показать(wc, p)
    // Выбор вкладки закрывает меню: слот приВыборе один (там уже меню профиля), поэтому дополняем цепочкой
    const было = вкладки.приВыборе
    вкладки.приВыборе = () => { было?.(); this.закрыть(false) }
    окно.on('blur', () => this.закрыть())
    окно.on('resize', () => this.закрыть())
  }

  private свой(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private создатьView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/ctx.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000') // иначе view зальёт страницу под собой чёрным
    v.webContents.on('did-finish-load', () => { this.готов = true; if (this.открыто) this.слать() })
    v.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.закрыть() } })
    this.сторож = new Сторож(v.webContents, 'ctx', (уничтожить) => this.сбойСлоя(уничтожить))
    v.webContents.loadFile(join(__dirname, '../renderer/ctx.html')).catch(() => {}) // о сбое загрузки сообщит did-fail-load сторожу
    return v
  }

  // Страница меню не нарисовалась (main/sloy.ts): слой на всё окно снимаем сразу, иначе он невидимо ест мышь и клавиатуру
  private сбойСлоя(уничтожить: boolean): void {
    if (!this.view) return
    const был = this.открыто, ц = this.цель
    this.открыто = false; this.цель = null
    снятьСлой(this.окно, this.view, уничтожить)
    if (уничтожить) { this.view = null; this.готов = false; this.сторож = null }
    if (!был) return
    if (ц && !ц.wc.isDestroyed()) ц.wc.focus(); else this.вкладки.сфокусировать()
    this.вкладки.приСбоеСлоя?.('ctx')
  }

  // Показывается и для НАШИХ страниц (шапка, стартовая, настройки, панель профиля, менеджер, меню профиля): там чужих контролов нет,
  // поэтому правый клик в нашем поле должен давать наше меню, а не ничего и не системное. В наших страницах — только пункты правки.
  показать(wc: WebContents, p: ContextMenuParams): void {
    const наша = wc.getURL().startsWith('file:')
    if (наша && !p.isEditable) return // у наших страниц вне полей ввода контекстного меню нет
    this.цель = { wc, p }
    const { x, y } = this.вОкне(wc, p)
    this.состояние = { x, y, пункты: наша ? this.пунктыПравки(p) : this.пункты(wc, p), профили: наша ? [] : this.другиеПрофили() }
    this.view ??= this.создатьView()
    отменитьУход(this.view)
    if (!this.открыто) { this.открыто = true; this.окно.contentView.addChildView(this.view) } // последним = поверх вкладки
    this.разложить()
    this.сторож?.ждать()
    if (this.готов) this.слать()
    this.view.webContents.focus()
  }

  // Фокус возвращаем в ТОТ WebContents, откуда открывали (поле настроек, адресная строка), а не в вкладку: иначе набор текста пропал бы
  закрыть(вернутьФокус = true): void {
    if (!this.открыто || !this.view) return
    this.открыто = false
    this.сторож?.снять()
    уходСлоя(this.окно, this.view)
    const ц = this.цель
    this.цель = null
    this.цельВкладка = null
    if (вернутьФокус && ц && !ц.wc.isDestroyed()) ц.wc.focus(); else this.вкладки.сфокусировать()
  }

  // Слой на всю область окна: клик мимо ловит подложка, а меню может выйти поверх шапки
  private разложить(): void {
    if (!this.открыто || !this.view) return
    const { width, height } = this.окно.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }
  // Координаты params — внутри того view, где кликнули. Вкладка лежит под шапкой, поэтому её y сдвигаем на высоту шапки;
  // шапка и оверлеи занимают окно с нуля
  private вОкне(wc: WebContents, p: ContextMenuParams): { x: number; y: number } { return { x: p.x, y: p.y + (this.вкладки.владеет(wc) ? this.вкладки.высотаШапкиСейчас() : 0) } }
  private слать(): void { if (this.состояние) this.view?.webContents.send(КАНАЛ.ctxСостояние, this.состояние) }

  private другиеПрофили() {
    const занятые = new Set(this.внешнее.профилиДругихОкон())
    const текущий = this.вкладки.активныйПрофильId()
    return this.профили.все().filter((p) => p.id !== текущий).map((p) => ({ id: p.id, name: p.name, metka: p.metka, вДругомОкне: занятые.has(p.id) }))
  }

  /**
   * Меню самой ВКЛАДКИ (правый клик по вкладке в полосе). Отдельный вход, а не часть показать(): правый клик по нашей
   * шапке даёт только пункты правки, а здесь нужен не клик по странице, а конкретная вкладка под курсором.
   * Координаты приходят из шапки — она занимает окно с нуля, пересчитывать не надо.
   */
  показатьДляВкладки(ид: number, x: number, y: number): void {
    const url = this.вкладки.адресПоId(ид)
    if (!url) return // вкладку уже закрыли
    this.цель = null
    this.цельВкладка = ид
    const всего = this.вкладки.вПрофилеВкладок(ид)
    const справа = this.вкладки.правее(ид)
    const спит = this.вкладки.спитЛи(ид)
    const мп = (id: string, текст: string, включён = true, подменю = false): ПунктКонтекста => ({ id, текст, включён, ...(подменю ? { подменю: true } : {}) })
    const пункты: ПунктКонтекста[] = [
      мп('tab-reload', слово('ctx.reload')),
      мп('tab-dup', слово('ctx.tabDup')),
      // Звёздочки в шапке у нас нет (её раскладку настраивает человек), поэтому закладка живёт здесь и на Ctrl+D
      мп('tab-bookmark', слово(this.внешнее.вЗакладках(ид) ? 'ctx.tabUnbookmark' : 'ctx.tabBookmark'), ЕСТЬ_СХЕМА.test(url)),
      // Усыпить вручную: смысл в том, чтобы отдать память сейчас, не дожидаясь срока. Уже спящую не усыпляем.
      мп('tab-sleep', слово('ctx.tabSleep'), !спит),
      { id: 'sep', текст: '', включён: false, разделитель: true },
      мп('tab-out', слово('ctx.tabOut'), всего > 1), // последнюю выносить некуда: окно останется пустым
      мп('tab-other-profile', слово('ctx.otherProfile'), this.другиеПрофили().length > 0 && ЕСТЬ_СХЕМА.test(url), true),
      { id: 'sep', текст: '', включён: false, разделитель: true },
      мп('tab-close', слово('ctx.tabClose')),
      мп('tab-close-right', слово('ctx.tabCloseRight', { n: String(справа) }), справа > 0),
      мп('tab-close-others', слово('ctx.tabCloseOthers'), всего > 1),
    ]
    this.состояние = { x, y, пункты, профили: this.другиеПрофили() }
    this.view ??= this.создатьView()
    отменитьУход(this.view)
    if (!this.открыто) { this.открыто = true; this.окно.contentView.addChildView(this.view) }
    this.разложить()
    this.сторож?.ждать()
    if (this.готов) this.слать()
    this.view.webContents.focus()
  }

  // Действия меню вкладки. Вкладку могли закрыть, пока меню висело: все методы вкладок сами проверяют, что она есть.
  private действиеВкладки(id: string, ид: number, профиль?: number): void {
    switch (id) {
      case 'tab-reload': this.вкладки.выбрать(ид); this.вкладки.обновить(); return
      case 'tab-dup': this.вкладки.дублировать(ид); return
      case 'tab-bookmark': this.внешнее.закладка(ид); return
      case 'tab-sleep': void this.вкладки.усыпитьВкладку(ид); return
      case 'tab-out': this.вкладки.вынестиВкладку(ид); return
      case 'tab-close': this.вкладки.закрыть(ид); return
      case 'tab-close-right': this.вкладки.закрытьСправа(ид); return
      case 'tab-close-others': this.вкладки.закрытьДругие(ид); return
      // «Открыть в другом профиле»: новая вкладка в ТОМ профиле, эту не трогаем — человек просил открыть, а не перенести
      case 'open-in-profile': { const url = this.вкладки.адресПоId(ид); if (профиль !== undefined && ЕСТЬ_СХЕМА.test(url)) this.внешнее.открытьВПрофиле(профиль, url); return }
      default: return
    }
  }

  private пунктыПравки(p: ContextMenuParams): ПунктКонтекста[] {
    const ф = p.editFlags
    return [мп0('edit-cut', слово('ctx.cut'), ф.canCut), мп0('edit-copy', слово('ctx.copy'), ф.canCopy), мп0('edit-paste', слово('ctx.paste'), ф.canPaste), мп0('edit-paste-text', слово('ctx.pasteText'), ф.canPaste), мп0('edit-select-all', слово('ctx.selectAll'), ф.canSelectAll)]
  }
  // Состав по месту клика. Группы разделяются чертой; «всегда» — внизу.
  private пункты(wc: WebContents, p: ContextMenuParams): ПунктКонтекста[] {
    const п: ПунктКонтекста[] = []
    const группа = (г: ПунктКонтекста[]) => { if (!г.length) return; if (п.length) п.push({ id: 'sep', текст: '', включён: false, разделитель: true }); п.push(...г) }
    const ф = p.editFlags
    const выделено = p.selectionText.trim()
    if (p.linkURL && ЕСТЬ_СХЕМА.test(p.linkURL)) {
      группа([мп('link-new-tab', слово('ctx.newTab')), мп('link-other-profile', слово('ctx.otherProfile'), this.другиеПрофили().length > 0, true), мп('link-copy', слово('ctx.copyLink'))])
    }
    if (p.mediaType === 'image' && p.srcURL) группа([мп('img-copy', слово('ctx.copyImage')), мп('img-copy-url', слово('ctx.copyImageUrl')), мп('img-save', слово('ctx.saveImage'))])
    if (p.isEditable) {
      группа([мп('edit-cut', слово('ctx.cut'), ф.canCut), мп('edit-copy', слово('ctx.copy'), ф.canCopy), мп('edit-paste', слово('ctx.paste'), ф.canPaste), мп('edit-paste-text', слово('ctx.pasteText'), ф.canPaste), мп('edit-select-all', слово('ctx.selectAll'), ф.canSelectAll)])
    } else if (выделено) группа([мп('sel-copy', слово('ctx.copy'), ф.canCopy)])
    if (выделено) группа([мп('sel-find', слово('ctx.find')), мп('sel-search', слово('ctx.search', { q: выделено.length > 26 ? выделено.slice(0, 26) + '…' : выделено }))])
    const h = wc.navigationHistory
    группа([мп('back', слово('ctx.back'), h.canGoBack()), мп('forward', слово('ctx.forward'), h.canGoForward()), мп('reload', слово('ctx.reload')), мп('print', слово('ctx.print')), мп('save-as', слово('ctx.saveAs')), мп('inspect', слово('ctx.inspect')), мп('view-source', слово('ctx.viewSource'), ЕСТЬ_СХЕМА.test(p.pageURL))])
    return п

    function мп(id: string, текст: string, включён = true, подменю = false): ПунктКонтекста { return { id, текст, включён, ...(подменю ? { подменю: true } : {}) } }
  }

  // Действие над страницей, где кликнули. Цель могла закрыться, пока меню было открыто — тогда ничего не делаем.
  private действие(id: string, профиль?: number): void {
    const ц = this.цель
    if (this.цельВкладка !== null) { const в = this.цельВкладка; this.закрыть(); this.действиеВкладки(id, в, профиль); return }
    this.закрыть()
    if (!ц || ц.wc.isDestroyed()) return
    const { wc, p } = ц
    switch (id) {
      case 'back': wc.navigationHistory.goBack(); return
      case 'forward': wc.navigationHistory.goForward(); return
      case 'reload': wc.reload(); return
      // «Посмотреть код» = инструменты разработчика на элементе под курсором. Отдельным окном (detach): внутри вкладки они сдвинули бы нашу раскладку
      case 'inspect': wc.openDevTools({ mode: 'detach' }); wc.inspectElement(p.x, p.y); return
      case 'view-source': if (ЕСТЬ_СХЕМА.test(p.pageURL)) this.вкладки.создать('view-source:' + p.pageURL); return
      case 'save-as': void this.сохранитьСтраницу(wc); return
      // Печать — системным диалогом Chromium: он знает про принтеры и про «печать в PDF», своего рисовать нечего
      case 'print': wc.print({}, () => {}); return
      case 'link-new-tab': if (ЕСТЬ_СХЕМА.test(p.linkURL)) this.вкладки.открытьФоном(p.linkURL); return
      case 'link-copy': clipboard.writeText(p.linkURL); return
      // «Открыть в другом профиле»: новая вкладка В ТОМ профиле; текущую и активный профиль не трогаем (tabs.ts → создатьВПрофиле)
      case 'open-in-profile': if (профиль !== undefined && ЕСТЬ_СХЕМА.test(p.linkURL)) this.внешнее.открытьВПрофиле(профиль, p.linkURL); return
      case 'img-copy': wc.copyImageAt(p.x, p.y); return
      case 'img-copy-url': clipboard.writeText(p.srcURL); return
      case 'img-save': wc.downloadURL(p.srcURL); return
      case 'edit-cut': wc.cut(); return
      case 'edit-copy': case 'sel-copy': wc.copy(); return
      case 'edit-paste': wc.paste(); return
      case 'edit-paste-text': wc.pasteAndMatchStyle(); return
      case 'edit-select-all': wc.selectAll(); return
      case 'sel-find': this.внешнее.найтиНаСтранице(p.selectionText.trim().split('\n')[0].slice(0, 200)); return
      case 'sel-search': { const q = p.selectionText.trim().slice(0, 500); if (q) this.вкладки.создать(`${ПОИСКОВИКИ[this.настройки.получить().поисковик].url}${encodeURIComponent(q)}`); return }
    }
  }

  private async сохранитьСтраницу(wc: WebContents): Promise<void> {
    const имя = (wc.getTitle() || слово('m.context-menu.stranitsa')).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
    const р = await dialog.showSaveDialog(this.окно, { defaultPath: `${имя}.html`, filters: [{ name: слово('ctx.webpage'), extensions: ['html'] }] })
    if (р.canceled || !р.filePath || wc.isDestroyed()) return
    try { await wc.savePage(р.filePath, 'HTMLComplete') } catch { console.error('[сохранить как] не удалось сохранить страницу') }
  }
}
