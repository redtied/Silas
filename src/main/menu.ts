// Меню профиля. НЕЛЬЗЯ держать внутри шапки: вкладка — WebContentsView поверх окна, начинается сразу под
// шапкой и срежет любую выпадашку; поднимать высоту шапки ради меню тоже не годится — дёргается вся раскладка.
// Поэтому меню — отдельный прозрачный WebContentsView, который по клику на чип добавляется В САМЫЙ ВЕРХ
// contentView на всю область окна (подложка ловит клик мимо меню и закрывает его), а при закрытии
// УБИРАЕТСЯ через removeChildView, а не прячется css-ом: спрятанный view продолжил бы перехватывать клики по странице.
import { WebContentsView, ipcMain, type BaseWindow } from 'electron'
import { join } from 'node:path'
import { КАНАЛ, type ДействиеМеню } from '../shared/ipc'
import { уходСлоя, отменитьУход, Сторож, снятьСлой } from './sloy'
import type { Профили } from './profiles'
import type { Вкладки } from './tabs'

export class Меню {
  private view: WebContentsView | null = null
  private готов = false
  private открыто = false
  private сторож: Сторож | null = null
  приКонтекстном: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null // правый клик в поиске меню → наше меню

  // Окон несколько, а обработчики IPC общие: открываем меню только по клику из шапки СВОЕГО окна, иначе оно открылось бы во всех
  constructor(private окно: BaseWindow, private профили: Профили, private вкладки: Вкладки, private ui: Electron.WebContents,
    private внешнее: { занятыеДругими(): number[]; новоеОкно(id: number): void }) {
    ipcMain.on(КАНАЛ.менюОткрыть, (e) => { if (e.sender === this.ui) this.открыть() })
    ipcMain.on(КАНАЛ.менюЗакрыть, (e) => { if (this.свой(e.sender)) this.закрыть() })
    ipcMain.on(КАНАЛ.менюДействие, (e, a: ДействиеМеню) => { if (this.свой(e.sender)) this.действие(a) })
    // Переключение вкладки или профиля закрывает меню
    вкладки.приВыборе = () => this.закрыть()
  }

  private свой(wc: Electron.WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private создатьView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/menu.js'), sandbox: true, contextIsolation: true } })
    // Без прозрачного фона view зальёт страницу под собой чёрным.
    v.setBackgroundColor('#00000000')
    v.webContents.on('context-menu', (_e, p) => this.приКонтекстном?.(v.webContents, p))
    v.webContents.on('did-finish-load', () => { this.готов = true; if (this.открыто) this.слатьСостояние() })
    // Esc, пока фокус в меню (страница меню тоже слушает, но так надёжнее при ещё не загруженной странице)
    v.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.закрыть() } })
    this.сторож = new Сторож(v.webContents, 'menu', (уничтожить) => this.сбойСлоя(уничтожить))
    v.webContents.loadFile(join(__dirname, '../renderer/menu.html')).catch(() => {}) // о сбое загрузки сообщит did-fail-load сторожу
    return v
  }

  // Страница меню не нарисовалась (main/sloy.ts): слой на всё окно снимаем сразу, иначе он невидимо ест мышь и клавиатуру
  private сбойСлоя(уничтожить: boolean): void {
    if (!this.view) return
    const был = this.открыто
    this.открыто = false
    снятьСлой(this.окно, this.view, уничтожить)
    if (уничтожить) { this.view = null; this.готов = false; this.сторож = null }
    if (был) { this.вкладки.сфокусировать(); this.вкладки.приСбоеСлоя?.('menu') }
  }

  открыть(): void {
    if (this.открыто) { this.закрыть(); return }
    this.view ??= this.создатьView()
    this.открыто = true
    отменитьУход(this.view)
    this.окно.contentView.addChildView(this.view) // последним = поверх вкладки
    this.разложить()
    this.сторож?.ждать()
    if (this.готов) this.слатьСостояние()
    this.view.webContents.focus()
  }

  закрыть(): void {
    if (!this.открыто || !this.view) return
    this.открыто = false
    this.сторож?.снять()
    уходСлоя(this.окно, this.view, () => this.вкладки.сфокусировать())
  }

  // На всю область окна, а не только под меню: тогда клик мимо ловит подложка.
  разложить(): void {
    if (!this.открыто || !this.view) return
    const { width, height } = this.окно.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  private слатьСостояние(): void {
    const tabs: Record<number, number> = {}
    for (const p of this.профили.все()) tabs[p.id] = this.вкладки.числоВкладок(p.id)
    this.view?.webContents.send(КАНАЛ.менюСостояние, {
      profiles: this.профили.все(), activeId: this.вкладки.активныйПрофильId(), avatarsUrl: this.профили.avatarsUrl(), tabs, elsewhere: this.внешнее.занятыеДругими(),
    })
  }

  // Действие приходит из страницы меню — проверяем форму, а не верим ей.
  private действие(a: ДействиеМеню): void {
    if (!a || typeof a !== 'object') return
    switch (a.type) {
      case 'switch':
        if (Number.isInteger(a.id)) this.вкладки.выбратьПрофиль(a.id) // закроет меню через приВыборе
        else this.закрыть()
        return
      // «Настройки профиля» и «Настройки Silas» — одно окно, разные разделы; новый профиль создаётся сразу и открывается в нём
      case 'new-window': if (Number.isInteger(a.id)) { this.закрыть(); this.внешнее.новоеОкно(a.id) } return
      case 'profile-settings': this.закрыть(); this.вкладки.открытьПанельПрофиля(); return
      // Разовый профиль: один заход и ничего после него. Удаление — при выходе из приложения (index.ts)
      case 'one-off': this.закрыть(); this.вкладки.создатьРазовый(); return
      case 'new-profile': { this.закрыть(); const id = this.вкладки.создатьПрофиль(''); this.вкладки.открытьПанельПрофиля(id, true); return }
      case 'all-profiles': this.закрыть(); this.вкладки.открытьМенеджер(); return
      case 'silas-settings': this.закрыть(); this.вкладки.открытьНастройки(); return
      case 'ai-panel': this.закрыть(); void this.вкладки.панельИИПереключить?.(); return
    }
  }
}