// Панель загрузок: свой слой поверх вкладки (как меню профиля): прозрачный view на всё окно, подложка ловит клик мимо, removeChildView
// при закрытии. Показывает загрузки АКТИВНОГО профиля этого окна. Открывается кнопкой в шапке, Ctrl+J и сама при начале новой загрузки.
import { WebContentsView, ipcMain, type BaseWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { КАНАЛ, type ДействиеЗагрузки, type СостояниеЗагрузок } from '../shared/ipc'
import type { Вкладки } from './tabs'
import { уходСлоя, отменитьУход, Сторож, снятьСлой } from './sloy'
import type { Загрузки } from './downloads'

export class ПанельЗагрузок {
  private view: WebContentsView | null = null
  private готов = false
  private открыто = false
  private сторож: Сторож | null = null
  // Панель сама открывается ОДИН раз за сессию окна — на первую загрузку. Дальше только подсветка кнопки в шапке: Chrome убрал показ на
  // каждый файл, потому что панель перекрывает страницу на каждый чих. Подсветка снимается, когда человек сам открыл панель.
  private уже = false
  private новые = new Set<number>() // профили, где есть загрузки, которых человек ещё не видел

  constructor(private окно: BaseWindow, private вкладки: Вкладки, private загрузки: Загрузки) {
    ipcMain.on(КАНАЛ.загрузкиДействие, (e, a: ДействиеЗагрузки) => { if (this.свой(e.sender)) void this.действие(a) })
    вкладки.загрузкиПереключить = () => this.переключить()
    вкладки.загрузкиНовые = (id) => this.новые.has(id)
    const было = вкладки.приВыборе
    вкладки.приВыборе = () => { было?.(); this.закрыть(false) } // переключили вкладку или профиль — панель закрываем
    окно.on('blur', () => this.закрыть(false))
    окно.on('resize', () => this.разложить())
  }

  private свой(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }
  private создатьView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/dl.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000') // иначе view зальёт страницу под собой чёрным
    v.webContents.on('did-finish-load', () => { this.готов = true; if (this.открыто) this.слать() })
    v.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.закрыть(true) } })
    this.сторож = new Сторож(v.webContents, 'downloads', (уничтожить) => this.сбойСлоя(уничтожить))
    v.webContents.loadFile(join(__dirname, '../renderer/dl.html')).catch(() => {}) // о сбое загрузки сообщит did-fail-load сторожу
    return v
  }
  // Страница панели не нарисовалась (main/sloy.ts): слой на всё окно снимаем сразу, иначе он невидимо ест мышь и клавиатуру
  private сбойСлоя(уничтожить: boolean): void {
    if (!this.view) return
    const был = this.открыто
    this.открыто = false
    снятьСлой(this.окно, this.view, уничтожить)
    if (уничтожить) { this.view = null; this.готов = false; this.сторож = null }
    if (был) { this.вкладки.сфокусировать(); this.вкладки.приСбоеСлоя?.('downloads') }
  }

  переключить(): void { if (this.открыто) this.закрыть(true); else this.открыть() }
  открыть(): void {
    this.view ??= this.создатьView()
    отменитьУход(this.view)
    if (!this.открыто) { this.открыто = true; this.окно.contentView.addChildView(this.view) } // последним = поверх вкладки
    this.уже = true
    if (this.новые.delete(this.вкладки.активныйПрофильId())) this.вкладки.обновитьСостояние() // человек увидел список — подсветка не нужна
    this.разложить()
    this.сторож?.ждать()
    if (this.готов) this.слать()
    this.view.webContents.focus()
  }
  закрыть(вернутьФокус: boolean): void {
    if (!this.открыто || !this.view) return
    this.открыто = false
    this.сторож?.снять()
    уходСлоя(this.окно, this.view, () => { if (вернутьФокус) this.вкладки.сфокусировать() })
  }
  private разложить(): void {
    if (!this.открыто || !this.view) return
    const { width, height } = this.окно.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  // Загрузки профиля изменились (или началась новая). Первая за сессию в активном профиле — открываем панель; следующие — только подсветка.
  обновить(профильId: number, новая: boolean): void {
    const активный = профильId === this.вкладки.активныйПрофильId()
    if (новая && !(this.открыто && активный)) {
      if (!this.уже && активный) { this.открыть(); return }
      if (!this.новые.has(профильId)) { this.новые.add(профильId); this.вкладки.обновитьСостояние() }
    }
    if (активный && this.открыто && this.готов) this.слать()
  }
  private слать(): void {
    const id = this.вкладки.активныйПрофильId()
    const s: СостояниеЗагрузок = { список: this.загрузки.список(id), папка: this.загрузки.папкаПрофиля(id), очищать: this.загрузки.очищатьПриВыходе(id) }
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.send(КАНАЛ.загрузкиСостояние, s)
  }
  private async действие(a: ДействиеЗагрузки): Promise<void> {
    if (!a || typeof a !== 'object') return
    if (a.тип === 'zakryt') { this.закрыть(true); return }
    if (a.тип === 'ochistkaPriVyhode') { await this.загрузки.действие(this.вкладки.активныйПрофильId(), { тип: 'ochistkaPriVyhode', znachenie: a.znachenie === true }, this.окно); return }
    if (!Number.isInteger(a.id)) return
    // Действие — только над загрузкой профиля этого окна (id приходит из страницы, ей не верим)
    await this.загрузки.действие(this.вкладки.активныйПрофильId(), a, this.окно)
  }
}
