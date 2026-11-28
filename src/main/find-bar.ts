// Поиск по странице (Ctrl+F). Плашка — свой прозрачный слой поверх вкладки (то же правило, что меню и настройки: setBackgroundColor
// '#00000000', addChildView последним, removeChildView при закрытии), справа сверху под шапкой. Слой занимает ТОЛЬКО место плашки, а не
// всё окно: страницу под ним не закрываем, она остаётся живой, пока ищешь.
// Состояние поиска — СВОЁ у каждой вкладки (текст, «3 / 17»): плашка рисует состояние активной, переключил вкладку и вернулся — у каждой свой.
// Подсветку найденного рисует Chromium: цвет задаёт он, мы его не перекрашиваем. Свою подсветку в DOM сайта не вставляем.
import { WebContentsView, ipcMain, type BaseWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { уходСлоя, отменитьУход, Сторож, снятьСлой } from './sloy'
import { КАНАЛ, type СобытиеПоиска, type СостояниеПоиска } from '../shared/ipc'
import type { Вкладки } from './tabs'

const ШИРИНА = 372, ВЫСОТА = 46, ПОЛЕ = 10 // плашка + поле под тень; ПОЛЕ — запас вокруг, чтобы тень не обрезалась границей view

// шаг — последний «дальше/назад»: нужен, чтобы заметить оборот списка. У findInPage на обороте (последнее → первое и обратно) Chromium
// один раз отвечает тем же номером, что был; тогда повторяем шаг (один раз), и человеку не приходится жать Enter дважды.
interface Состояние { текст: string; всего: number; номер: number; шаг?: { из: number; вперёд: boolean; повтор: boolean } }

export class ПоискНаСтранице {
  private view: WebContentsView | null = null
  private готов = false
  private показан = false
  private сторож: Сторож | null = null
  private фокусПослеЗагрузки = false // первое открытие: страница плашки ещё грузится, фокус в поле отдадим, когда загрузится
  private состояния = new Map<number, Состояние>() // вкладка → состояние; запись есть = у вкладки открыт поиск

  constructor(private окно: BaseWindow, private вкладки: Вкладки) {
    ipcMain.on(КАНАЛ.findСобытие, (e, ev: СобытиеПоиска) => { if (this.свой(e.sender)) this.событие(ev) })
    вкладки.поискОткрыть = () => void this.открыть()
    вкладки.поискЗакрыть = () => this.закрытьЕсли()
    вкладки.приНайдено = (id, r) => {
      const с = this.состояния.get(id)
      if (!с) return
      // Chromium шлёт серию событий; берём последние значения. Совпадений нет — activeMatchOrdinal 0, matches 0.
      с.всего = r.matches ?? с.всего; с.номер = r.activeMatchOrdinal ?? с.номер
      // Оборот: после «дальше» номер не изменился, хотя совпадений больше одного — повторяем шаг один раз
      const ш = с.шаг
      if (ш && r.finalUpdate) {
        if (!ш.повтор && r.matches > 1 && r.activeMatchOrdinal === ш.из) {
          ш.повтор = true
          const а = this.вкладки.активнаяВкладка()
          if (а && а.id === id && !а.wc.isDestroyed()) { а.wc.findInPage(с.текст, { findNext: true, forward: ш.вперёд }); return }
        }
        с.шаг = undefined
      }
      if (id === this.вкладки.активнаяВкладка()?.id) this.слать(false)
    }
    // Новая страница в этой вкладке или вкладка закрыта — поиск сбрасывается (иначе счётчик относился бы к чужому документу)
    вкладки.приНавигацииВкладки = (id) => this.сбросить(id, false)
    вкладки.приЗакрытииВкладки = (id) => { this.состояния.delete(id); if (!this.активноеСостояние()) this.спрятать() }
    вкладки.приСменеВкладки = () => this.согласовать()
    вкладки.приРазложении = () => this.разложить()
    // Вкладка, выбранная после плашки, лежала бы НАД ней — возвращаем плашку наверх
    вкладки.наверх.push(() => { if (this.показан && this.view) this.окно.contentView.addChildView(this.view) })
    окно.on('resize', () => this.разложить())
  }

  private свой(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }
  private активноеСостояние(): Состояние | undefined { const а = this.вкладки.активнаяВкладка(); return а ? this.состояния.get(а.id) : undefined }

  private создатьView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/find.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000') // иначе view зальёт страницу под собой чёрным
    v.webContents.on('did-finish-load', () => { this.готов = true; if (this.показан) this.слать(this.фокусПослеЗагрузки); this.фокусПослеЗагрузки = false })
    this.сторож = new Сторож(v.webContents, 'find', (уничтожить) => this.сбойСлоя(уничтожить))
    v.webContents.loadFile(join(__dirname, '../renderer/find.html')).catch(() => {}) // о сбое загрузки сообщит did-fail-load сторожу
    return v
  }

  // Страница плашки не нарисовалась (main/sloy.ts). Слой маленький, но фокус клавиатуры забирает целиком: человек жмёт Ctrl+F, печатает —
  // и буквы уходят в невидимое поле. Снимаем слой, поиск у всех вкладок считаем закрытым (иначе Esc «закрывал» бы то, чего не видно).
  private сбойСлоя(уничтожить: boolean): void {
    if (!this.view) return
    const был = this.показан
    this.показан = false; this.фокусПослеЗагрузки = false
    снятьСлой(this.окно, this.view, уничтожить)
    if (уничтожить) { this.view = null; this.готов = false; this.сторож = null }
    this.состояния.clear()
    const а = this.вкладки.активнаяВкладка()
    try { if (а && !а.wc.isDestroyed()) { а.wc.stopFindInPage('clearSelection'); if (был) а.wc.focus() } } catch { /* вкладка закрыта */ }
    if (был) this.вкладки.приСбоеСлоя?.('find')
  }

  // Ctrl+F: открыть поиск у активной вкладки. Выделенный на странице текст подставляется в поле (как в Chrome).
  async открыть(предзаполнить?: string): Promise<void> {
    const а = this.вкладки.активнаяВкладка()
    if (!а) return
    let текст = предзаполнить ?? this.состояния.get(а.id)?.текст ?? ''
    if (предзаполнить === undefined) {
      try {
        const в = await Promise.race([а.wc.executeJavaScript('String(getSelection())'), new Promise<string>((r) => setTimeout(() => r(''), 250))])
        const первая = String(в).split('\n')[0].trim().slice(0, 200)
        if (первая) текст = первая
      } catch { /* страница не отвечает — без подстановки */ }
    }
    const с = this.состояния.get(а.id) ?? { текст: '', всего: 0, номер: 0 }
    с.текст = текст
    this.состояния.set(а.id, с)
    this.view ??= this.создатьView()
    отменитьУход(this.view)
    if (!this.показан) { this.показан = true; this.окно.contentView.addChildView(this.view) }
    this.разложить()
    this.сторож?.ждать()
    if (текст) this.искать(а.wc, текст) // первый вызов — без findNext
    if (this.готов) this.слать(true); else this.фокусПослеЗагрузки = true
    this.view.webContents.focus()
  }

  // Esc со страницы (hotkeys): закрыть, если у активной вкладки поиск открыт. true — клавиша обработана.
  private закрытьЕсли(): boolean {
    const а = this.вкладки.активнаяВкладка()
    if (!а || !this.состояния.has(а.id)) return false
    this.закрыть(а.id)
    return true
  }
  // Закрытие обязательно снимает подсветку (stopFindInPage('clearSelection')), иначе она останется на странице
  private закрыть(id: number): void {
    const а = this.вкладки.активнаяВкладка()
    this.сбросить(id, true)
    if (а && а.id === id && !а.wc.isDestroyed()) а.wc.focus()
  }
  private сбросить(id: number, вернутьФокус: boolean): void {
    const было = this.состояния.delete(id)
    if (!было) return
    const а = this.вкладки.активнаяВкладка()
    const wc = а && а.id === id ? а.wc : null
    // поиск относится к вкладке id; wc найдём и для неактивной через её запись — но Вкладки отдаёт только активную, поэтому для фоновых
    // (навигация или закрытие в фоне) подсветка уйдёт вместе со сменой документа/закрытием
    try { wc?.stopFindInPage('clearSelection') } catch { /* вкладка закрыта */ }
    if (!this.активноеСостояние()) this.спрятать()
    void вернутьФокус
  }

  private искать(wc: WebContents, текст: string, дальше?: { вперёд: boolean }): void {
    if (wc.isDestroyed()) return
    if (!текст) { try { wc.stopFindInPage('clearSelection') } catch { /* нечего снимать */ } return }
    // Первый вызов с этим текстом — без findNext (иначе поиск прыгал бы с начала); дальше — с findNext и тем же текстом
    if (дальше) wc.findInPage(текст, { findNext: true, forward: дальше.вперёд })
    else wc.findInPage(текст)
  }

  private событие(ev: СобытиеПоиска): void {
    const а = this.вкладки.активнаяВкладка()
    if (!а || !ev || typeof ev !== 'object') return
    const с = this.состояния.get(а.id)
    if (!с) return
    if (ev.тип === 'закрыть') { this.закрыть(а.id); return }
    if (ev.тип === 'ввод' && typeof ev.текст === 'string') {
      с.текст = ev.текст.slice(0, 500)
      if (!с.текст) { с.всего = 0; с.номер = 0; this.искать(а.wc, ''); this.слать(false); return }
      this.искать(а.wc, с.текст)
      return
    }
    if (ev.тип === 'дальше' && с.текст) {
      с.шаг = { из: с.номер, вперёд: ev.вперёд !== false, повтор: false }
      this.искать(а.wc, с.текст, { вперёд: ev.вперёд !== false })
    }
  }

  // Переключили вкладку: плашка показывает состояние НОВОЙ активной вкладки или прячется, если у неё поиск не открыт
  private согласовать(): void {
    const с = this.активноеСостояние()
    if (!с) { this.спрятать(); return }
    this.view ??= this.создатьView()
    отменитьУход(this.view)
    if (!this.показан) { this.показан = true; this.окно.contentView.addChildView(this.view); this.сторож?.ждать() }
    this.разложить()
    if (this.готов) this.слать(false)
  }

  private спрятать(): void {
    if (!this.показан || !this.view) return
    this.показан = false
    this.сторож?.снять()
    уходСлоя(this.окно, this.view)
  }

  private разложить(): void {
    if (!this.показан || !this.view) return
    const { width } = this.окно.getContentBounds()
    this.view.setBounds({ x: Math.max(0, width - ШИРИНА - ПОЛЕ * 2 - 6), y: this.вкладки.высотаШапкиСейчас() + 2, width: ШИРИНА + ПОЛЕ * 2, height: ВЫСОТА + ПОЛЕ * 2 })
  }

  private слать(фокус: boolean): void {
    const с = this.активноеСостояние()
    if (!с || !this.view || this.view.webContents.isDestroyed()) return
    const s: СостояниеПоиска = { текст: с.текст, всего: с.всего, номер: с.номер, фокус }
    this.view.webContents.send(КАНАЛ.findСостояние, s)
  }
}
