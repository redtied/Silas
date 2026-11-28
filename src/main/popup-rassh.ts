// Всплывающее окошко расширения под его значком в шапке — как в Chrome.
//
// ЗАЧЕМ, ЕСЛИ ЕСТЬ ПАНЕЛЬ. Нажатие на значок кошелька раньше открывало боковую панель на всю высоту окна и сужало
// страницу. Для «нажал, подтвердил, закрыл» это неверно: человек теряет из вида сайт, ради которого и нажал.
// В Chrome это окошко у кнопки, оно закрывается кликом мимо и ничего не сдвигает. Теперь так же: значок — попап,
// панель (panel-bok.ts, закладка «Расширения») — для случая «пусть висит рядом с сайтом».
//
// ПОЧЕМУ ОТДЕЛЬНОЕ ОКНО, А НЕ ВЬЮХА В ОКНЕ. Попап обязан закрываться по клику МИМО себя. Вьюха (WebContentsView)
// о клике в соседнюю вьюху не узнает: события достаются той вьюхе, в которую попали, и перехватить их у страницы
// сайта нечем. Отдельное окно получает честный blur от системы — это и есть «кликнули мимо».
//
// РОДИТЕЛЯ НЕ СТАВИМ. parent у BrowserWindow принимает только BrowserWindow, а наши окна — BaseWindow (вкладки у нас
// вьюхами). Поэтому попап живёт сам по себе: без рамки, мимо панели задач и мимо alt-tab, и гаснет по blur, по
// любому движению окна и по смене профиля. Висеть забытым ему негде.
import { BrowserWindow, screen, session, type BaseWindow } from 'electron'
import { словоПреграды } from './rassh-beda'
import type { Вкладки } from './tabs'
import type { Расширения } from './extensions'

// Размеры попапа у расширений свои (кошелёк — узкий и высокий). Берём то, что страница намерила сама, но держим в
// рамках: 800 px высоты у окошка под кнопкой — это уже не попап, а окно без рамки посреди экрана.
const Ш_МИН = 240, Ш_МАКС = 480, В_МИН = 120, В_МАКС = 640
const Ш_ПО_УМОЛЧАНИЮ = 360, В_ПО_УМОЛЧАНИЮ = 480

export interface МестоЗначка { x: number; y: number; w: number; h: number }

export class ПопапРасширения {
  private окошко: BrowserWindow | null = null
  private ид = ''
  /** Сказать человеку плашкой в шапке окна. Подставляет окно. */
  сказать: (текст: string) => void = () => {}

  constructor(private окно: BaseWindow, private вкладки: Вкладки, private расширения: Расширения) {
    // Окно двинулось или изменилось — попап остался бы висеть не у своего значка. Закрываем, а не пересчитываем:
    // пересчёт во время перетаскивания окна дёргал бы его за мышью, и это выглядит как поломка.
    for (const ev of ['move', 'resize', 'minimize', 'hide'] as const) this.окно.on(ev as 'move', () => this.закрыть())
  }

  естьЛи(): boolean { return !!this.окошко && !this.окошко.isDestroyed() }

  /** Нажали значок: закрыть, если это тот же (второе нажатие = «убрать»), иначе показать под значком. */
  async переключить(ид: string, место: МестоЗначка): Promise<void> {
    const тот = this.ид === ид && this.естьЛи()
    this.закрыть()
    if (тот) return
    await this.показать(ид, место)
  }

  private async показать(ид: string, место: МестоЗначка): Promise<void> {
    const профиль = this.вкладки.профильДляПанели()
    if (профиль <= 0) return
    const ses = session.fromPartition(`persist:profile-${профиль}`)
    const р = this.расширения.страницы(ses).find((x) => x.ид === ид)
    if (!р || !р.адрес) return // своей страницы у расширения нет — показывать нечего, и панель скажет это словами
    // Движок не поднимет его служебный воркер — попап будет пустым прямоугольником (проверено на Phantom).
    // Лучше плашка с причиной, чем серое окно у кнопки.
    if (р.преграда.startsWith('ext.beda.swModule')) { this.сказать(словоПреграды(р.преграда, р.имя)); return }

    const точка = this.наЭкране(место, Ш_ПО_УМОЛЧАНИЮ, В_ПО_УМОЛЧАНИЮ)
    const w = new BrowserWindow({
      ...точка, width: Ш_ПО_УМОЛЧАНИЮ, height: В_ПО_УМОЛЧАНИЮ,
      show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, backgroundColor: '#0b0b11', title: 'Silas',
      // Никакого НАШЕГО preload: это чужая страница расширения, и моста к нашему IPC у неё быть не должно.
      // Своё окружение (chrome.*) ей даёт сама сессия, в которую расширение загружено.
      webPreferences: { session: ses, sandbox: true, contextIsolation: true },
    })
    this.окошко = w
    this.ид = ид
    // Клик мимо попапа — это и есть «закрыть». Никакого «нажми крестик»: в Chrome его нет, и ждать его никто не будет
    w.on('blur', () => { if (this.окошко === w) this.закрыть() })
    w.on('closed', () => { if (this.окошко === w) { this.окошко = null; this.ид = '' } })
    // Ссылки из попапа (у кошелька «посмотреть в обозревателе») уходят ВКЛАДКОЙ профиля, а не вторым безрамочным окном
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) { this.вкладки.создать(url); this.закрыть() } return { action: 'deny' } })
    try { await w.loadURL(р.адрес) } catch { this.закрыть(); return }
    if (w.isDestroyed()) return
    await this.подогнать(w, место)
    if (w.isDestroyed()) return
    w.show()
    w.focus()
  }

  /**
   * Подогнать окошко под то, что страница расширения намерила сама. Popup в Chrome именно так и живёт: своей ширины
   * у окна нет, её задаёт содержимое. Спрашиваем у страницы её размер и ставим его, с рамками здравого смысла.
   */
  private async подогнать(w: BrowserWindow, место: МестоЗначка): Promise<void> {
    let ш = Ш_ПО_УМОЛЧАНИЮ, в = В_ПО_УМОЛЧАНИЮ
    try {
      const р = await w.webContents.executeJavaScript(
        '(() => { const d = document.documentElement, b = document.body; return { ш: Math.max(d.scrollWidth, b ? b.scrollWidth : 0), в: Math.max(d.scrollHeight, b ? b.scrollHeight : 0) } })()', true,
      ) as { ш?: number; в?: number } | null
      if (р) {
        if (Number.isFinite(р.ш) && (р.ш as number) > 0) ш = Math.round(р.ш as number)
        if (Number.isFinite(р.в) && (р.в as number) > 0) в = Math.round(р.в as number)
      }
    } catch { /* страница не ответила — остаются размеры по умолчанию */ }
    ш = Math.min(Ш_МАКС, Math.max(Ш_МИН, ш))
    в = Math.min(В_МАКС, Math.max(В_МИН, в))
    if (w.isDestroyed()) return
    w.setBounds({ ...this.наЭкране(место, ш, в), width: ш, height: в })
  }

  /** Место попапа в экранных координатах: под значком, правым краем по значку, и обязательно в пределах экрана. */
  private наЭкране(место: МестоЗначка, ш: number, в: number): { x: number; y: number } {
    const о = this.окно.getContentBounds()
    // Значок шапка присылает в своих координатах (CSS-пиксели её вьюхи), а она лежит в левом верхнем углу содержимого окна
    const подЗначком = { x: Math.round(о.x + место.x), y: Math.round(о.y + место.y + место.h + 4) }
    const д = screen.getDisplayNearestPoint(подЗначком).workArea
    // Правым краем по значку, если влево места больше: у правого края окна попап иначе уезжал бы за экран
    let x = подЗначком.x
    if (x + ш > д.x + д.width) x = Math.round(о.x + место.x + место.w - ш)
    x = Math.max(д.x, Math.min(x, д.x + д.width - ш))
    let y = подЗначком.y
    if (y + в > д.y + д.height) y = Math.max(д.y, Math.round(о.y + место.y - в - 4)) // не влезло снизу — показываем над значком
    y = Math.max(д.y, Math.min(y, д.y + д.height - в))
    return { x, y }
  }

  закрыть(): void {
    const w = this.окошко
    this.окошко = null
    this.ид = ''
    if (w && !w.isDestroyed()) { try { w.close() } catch { /* уже */ } }
  }

  уничтожить(): void { this.закрыть() }
}
