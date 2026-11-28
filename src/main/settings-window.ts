// Окно настроек — прозрачный оверлей поверх вкладки, устроен как меню профиля (menu.ts): отдельный WebContentsView
// на всю область окна, подложка ловит клик мимо панели; при закрытии view УБИРАЕТСЯ (removeChildView), а не прячется
// css-ом — спрятанный view продолжил бы красть клики у страницы. Раздел и профиль приходят состоянием по IPC, а не
// хешем в адресе: разбор хеша был источником бага с тихим откатом в общие настройки.
// Класс называется ОкноНастроек, а не Настройки: имя Настройки уже занято хранилищем settings.json (settings.ts).
import { WebContentsView, ipcMain, type BaseWindow, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ, type СостояниеНастроек } from '../shared/ipc'
import type { Вкладки } from './tabs'
import { Сторож, снятьСлой } from './sloy'

const ПАПКА_СТРАНИЦ = pathToFileURL(join(__dirname, '../startpage')).href + '/'

// Два экземпляра: настройки приложения (settings.html, большое окно) и панель профиля (profile.html, компактная).
// Это разные сущности и разные страницы; одновременно открыт только один из них.
export type Страница = 'settings.html' | 'profile.html' | 'welcome.html' | 'manager.html' | 'choose.html' // welcome — экран первого запуска с номером Silas

export class ОкноНастроек {
  private view: WebContentsView | null = null
  private готов = false
  private открыто = false
  private состояние: СостояниеНастроек = { профильId: null, раздел: 'akkaunt' }
  приКонтекстном: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null // правый клик в нашем поле → наше меню (context-menu.ts)
  можноЗакрыть: () => boolean = () => true // экран входа: просьба страницы «закрой меня» исполняется, только когда main принял номер
  послеСбоя: (() => void) | null = null // слой снят сторожем — что делать дальше (экран входа пробует открыться ещё раз)
  private сторож: Сторож | null = null

  constructor(private окно: BaseWindow, private вкладки: Вкладки, private страница: Страница) {
    // Окон несколько: открывающие каналы общие, поэтому берём вызов только от страницы СВОЕГО окна (иначе открылись бы оверлеи во всех)
    const изНашей = (e: IpcMainEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА_СТРАНИЦ) && this.окно.contentView.children.some((c) => (c as WebContentsView).webContents === e.sender)
    // Открывающие каналы регистрирует только свой экземпляр, иначе один клик открыл бы оба оверлея
    if (страница === 'profile.html') ipcMain.on(КАНАЛ.нОткрытьПрофиль, (e, id: unknown) => { if (изНашей(e) && Number.isInteger(id)) this.вкладки.открытьПанельПрофиля(id as number) })
    // Раздел параметром: из панели профиля зовут «добавить конфиг ВПН» и человек должен попасть сразу в Pro,
    // а не в начало настроек, где ему потом искать нужное самому
    else if (страница === 'settings.html') ipcMain.on(КАНАЛ.нОткрытьПриложение, (e, раздел: unknown) => {
      if (изНашей(e)) this.вкладки.открытьНастройки(typeof раздел === 'string' && /^[a-z]{2,20}$/.test(раздел) ? раздел : undefined)
    })
    ipcMain.on(КАНАЛ.нЗакрыть, (e) => { if (this.свой(e.sender) && this.можноЗакрыть()) this.закрыть() })
    ipcMain.on(КАНАЛ.нСтартовая, (e) => { if (this.свой(e.sender) && this.можноЗакрыть()) { this.закрыть(); this.вкладки.открытьСтарт('') } })
    if (страница === 'profile.html') вкладки.показатьПанельПрофиля = (с) => this.открыть(с)
    else if (страница === 'settings.html') вкладки.показатьНастройки = (с) => this.открыть(с)
    else if (страница === 'manager.html') вкладки.показатьМенеджер = (с) => this.открыть(с)
    if (страница !== 'welcome.html') вкладки.оверлеи.push(this) // приветствие закрывается только своей кнопкой
    // Вкладка, добавленная после оверлея (сохранение профиля перезапускает вкладки), оказалась бы НАД ним — возвращаем наверх
    вкладки.наверх.push(() => { if (this.открыто && this.view) this.окно.contentView.addChildView(this.view) })
  }

  private свой(wc: Electron.WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private создатьView(): WebContentsView {
    // Тот же preload, что у стартовой: он отдаёт мост window.silasStart страницам каталога startpage (отпечатка тут нет)
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000') // иначе view зальёт страницу под собой чёрным
    // Оверлей никуда не ходит: он показывает ОДНУ свою страницу. Любая попытка навигации мимо неё (подменённая страница,
    // чужая ссылка, опечатка в коде) — это оверлей, в котором вместо настроек оказался сайт, да ещё с нашим прелоадом.
    v.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault() })
    v.webContents.on('context-menu', (_e, p) => this.приКонтекстном?.(v.webContents, p))
    v.webContents.on('did-finish-load', () => { this.готов = true; if (this.открыто) this.слатьСостояние() })
    // Esc решает страница: при несохранённом черновике молча закрывать нельзя. Страница не загружена — закрываем сами.
    v.webContents.on('before-input-event', (e, i) => {
      if (i.type === 'keyDown' && i.key === 'Escape') {
        e.preventDefault()
        if (this.готов) v.webContents.send(КАНАЛ.нЗапросЗакрыть); else this.закрыть()
      }
    })
    this.сторож = new Сторож(v.webContents, this.страница, (уничтожить) => this.сбойСлоя(уничтожить))
    // loadFile отклоняется, если файла нет или загрузку прервали: об этом уже сказал did-fail-load, здесь только не роняем процесс
    v.webContents.loadFile(join(__dirname, '../startpage/' + this.страница)).catch(() => {})
    return v
  }

  // Страница слоя не нарисовалась (main/sloy.ts): слой снимаем СРАЗУ и без анимации, фокус возвращаем вкладке, в шапке — сообщение.
  private сбойСлоя(уничтожить: boolean): void {
    if (!this.view) return
    const был = this.открыто
    this.открыто = false
    снятьСлой(this.окно, this.view, уничтожить)
    if (уничтожить) { this.view = null; this.готов = false; this.сторож = null }
    if (!был) return
    this.вкладки.сфокусировать()
    this.вкладки.приСбоеСлоя?.(this.страница.replace('.html', ''))
    this.послеСбоя?.()
  }

  открыть(с: СостояниеНастроек): void {
    for (const о of this.вкладки.оверлеи) if (о !== this) о.закрыть() // настройки приложения и панель профиля не висят вместе
    this.состояние = с
    this.view ??= this.создатьView()
    if (!this.открыто) {
      this.открыто = true
      this.окно.contentView.addChildView(this.view) // последним = поверх вкладки
      this.разложить()
    }
    this.сторож?.ждать() // каждое открытие: страница должна доложить, что нарисовала это состояние
    if (this.готов) this.слатьСостояние()
    this.view.webContents.focus()
  }

  закрыть(): void {
    if (!this.открыто || !this.view) return
    this.открыто = false
    this.сторож?.снять()
    this.окно.contentView.removeChildView(this.view)
    this.вкладки.сфокусировать()
  }

  // На всю область окна, а не только под панель: тогда клик мимо ловит подложка.
  разложить(): void {
    if (!this.открыто || !this.view) return
    const { width, height } = this.окно.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  private слатьСостояние(): void { this.view?.webContents.send(КАНАЛ.нСостояние, this.состояние) }
}
