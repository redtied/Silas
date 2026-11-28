// Плашка адреса ссылки внизу слева: наводишь на ссылку — видно, куда она ведёт. Адрес берём из update-target-url (событие webContents),
// рисуем НАШИМ слоем поверх вкладки, а не в DOM сайта: инъекция в чужую страницу ломает вёрстку и сама выдаёт браузер.
//
// Это защита, а не косметика. Домен показываем ЦЕЛИКОМ и ПЕРВЫМ, обрезаем только путь (иначе из «банк.ру/…» получится «…/вход» и
// человек не увидит, что сайт чужой). Хост берём из разобранного URL: он уже в punycode (xn--…) для нелатиницы, и мы нарочно показываем его
// именно так — подмена одной буквы на похожую это самый дешёвый фишинг. «банк.ру@чужой.рф» разбирается по-настоящему: хостом будет то,
// что после @, а логин помечается отдельно.
//
// Слой — маленький WebContentsView, который прозрачным кликов не перехватывает только пока он убран: поэтому он добавляется, лишь пока
// ссылка под курсором, и убирается (removeChildView) сразу после; размер подгоняется ровно под текст. Если курсор оказался там, где
// плашка, она уходит в правый угол (как в Chrome), чтобы не закрывать ссылку, на которую человек целится.
import { WebContentsView, ipcMain, screen, type BaseWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { КАНАЛ, type ТекстПлашки } from '../shared/ipc'
import type { Вкладки } from './tabs'
import { уходСлоя, отменитьУход, Сторож, снятьСлой } from './sloy'

const ВЫСОТА_ПРЕДВАРИТЕЛЬНО = 34

export function разобратьАдрес(адрес: string): ТекстПлашки {
  try {
    const u = new URL(адрес)
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return { схема: u.protocol === 'https:' ? '' : 'http://', хост: u.host, путь: u.pathname + u.search + u.hash, логин: !!u.username, сырой: '' }
    }
  } catch { /* не адрес — покажем как есть */ }
  return { схема: '', хост: '', путь: '', логин: false, сырой: адрес.slice(0, 300) }
}

export class ПлашкаАдреса {
  private view: WebContentsView | null = null
  private готов = false
  private показана = false
  private сторож: Сторож | null = null
  private ждётРазмер = false
  private последний: ТекстПлашки | null = null

  constructor(private окно: BaseWindow, private вкладки: Вкладки) {
    вкладки.приЦели = (url, активна) => this.цель(url, активна)
    const было = вкладки.приВыборе
    вкладки.приВыборе = () => { было?.(); this.убрать() }
    окно.on('blur', () => this.убрать())
    ipcMain.on(КАНАЛ.плашкаРазмер, (e, w: unknown, h: unknown) => { if (this.свой(e.sender) && Number.isFinite(w) && Number.isFinite(h)) this.размер(Math.ceil(w as number), Math.ceil(h as number)) })
  }
  private свой(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private создать(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/plate.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('did-finish-load', () => { this.готов = true; if (this.последний && this.показана) v.webContents.send(КАНАЛ.плашкаТекст, { ...this.последний, макс: Math.round(this.окно.getContentBounds().width * 0.7) }) })
    // Сторож (main/sloy.ts): плашка не нарисовалась — слой снимается. Сообщения в шапке нет намеренно: плашку человек не открывал сам,
    // она возникает при наведении, и тост на каждую ссылку был бы хуже самой поломки. Причина пишется в лог.
    this.сторож = new Сторож(v.webContents, 'plate', (уничтожить) => {
      if (!this.view) return
      this.показана = false; this.ждётРазмер = false
      снятьСлой(this.окно, this.view, уничтожить)
      if (уничтожить) { this.view = null; this.готов = false; this.сторож = null }
    })
    v.webContents.loadFile(join(__dirname, '../renderer/plate.html')).catch(() => {})
    return v
  }

  private цель(url: string, активна: boolean): void {
    if (!url || !активна) { this.убрать(); return }
    this.последний = разобратьАдрес(url)
    this.view ??= this.создать()
    const { width, height } = this.окно.getContentBounds()
    отменитьУход(this.view)
    if (!this.показана) {
      this.показана = true
      this.окно.contentView.addChildView(this.view) // последним = поверх вкладки
    }
    // Пока страница не сообщила размер текста, слой занимает полосу максимальной ширины; потом ужимается ровно под плашку
    this.ждётРазмер = true
    this.сторож?.ждать()
    this.view.setBounds({ x: 0, y: height - ВЫСОТА_ПРЕДВАРИТЕЛЬНО, width: Math.round(width * 0.7), height: ВЫСОТА_ПРЕДВАРИТЕЛЬНО })
    if (this.готов) this.view.webContents.send(КАНАЛ.плашкаТекст, { ...this.последний, макс: Math.round(width * 0.7) })
  }

  private размер(w: number, h: number): void {
    if (!this.view || !this.показана || !this.ждётРазмер) return
    this.ждётРазмер = false
    const { width, height } = this.окно.getContentBounds()
    const ширина = Math.min(w, width), высота = Math.min(h, ВЫСОТА_ПРЕДВАРИТЕЛЬНО * 2)
    // Курсор у левого нижнего угла (на плашке или рядом) — уходим вправо
    let x = 0
    try {
      const к = screen.getCursorScreenPoint(), о = this.окно.getContentBounds()
      const внутри = к.x - о.x < ширина + 16 && к.y - о.y > height - высота - 16
      if (внутри) x = width - ширина
    } catch { /* без курсора — слева */ }
    this.view.setBounds({ x, y: height - высота, width: ширина, height: высота })
  }

  убрать(): void {
    this.последний = null
    if (!this.показана || !this.view) return
    this.показана = false; this.ждётРазмер = false
    this.сторож?.снять()
    уходСлоя(this.окно, this.view) // выход играет страница, снимает main (sloy.ts): не прячем css-ом, спрятанный слой крал бы клики
  }
}
