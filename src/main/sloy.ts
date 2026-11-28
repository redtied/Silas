// Выход слоёв-оверлеев (панель загрузок, меню профиля, контекстное меню, плашка поиска, плашка адреса) по design/animacii.md: выход играет
// СТРАНИЦА слоя (opacity + сдвиг, в полтора раза быстрее входа), а убирает слой main — по сигналу страницы «ушла» или по таймауту, если
// сигнала нет (страница могла умереть или не загрузиться). Убирается по-прежнему removeChildView, не css-ом: спрятанный слой крал бы клики.
// Пока слой уходит, он ещё в окне; повторное открытие в этот момент отменяет уход (отменитьУход) и слой остаётся.
import { ipcMain, type BaseWindow, type WebContentsView } from 'electron'
import { КАНАЛ } from '../shared/ipc'

const ТАЙМАУТ_МС = 320 // потолок выхода по animacii.md — 400; сюда попадаем, только если страница молчит
const уходят = new Map<number, { итог: () => void; таймер: ReturnType<typeof setTimeout> }>()

ipcMain.on(КАНАЛ.слойУшёл, (e) => { уходят.get(e.sender.id)?.итог() })

export function уходСлоя(окно: BaseWindow, view: WebContentsView, после?: () => void): void {
  const wc = view.webContents
  if (wc.isDestroyed()) { try { окно.contentView.removeChildView(view) } catch { /* уже убран */ } после?.(); return }
  отменитьУход(view)
  const id = wc.id
  const итог = () => {
    const з = уходят.get(id); if (!з) return
    clearTimeout(з.таймер); уходят.delete(id)
    try { окно.contentView.removeChildView(view) } catch { /* окно закрывается */ }
    после?.()
  }
  уходят.set(id, { итог, таймер: setTimeout(итог, ТАЙМАУТ_МС) })
  wc.send(КАНАЛ.слойУйти)
}

// ---- Сторож слоя. Беда 15.11.2026: в sections-profile.js пропала запятая, вкладка панели профиля упала при отрисовке, страница
// осталась прозрачной (класс появления так и не поставился), а слой на всё окно уже лежал сверху и ел мышь с клавиатурой. Снаружи это
// выглядит как «браузер повис»: карточки не подсвечиваются, в поиск не печатается, лечится перезапуском. did-finish-load при этом
// пришёл — то есть «страница загрузилась» ничего не доказывает. Поэтому правило для ВСЕХ слоёв: слой остаётся в окне, только если его
// страница САМА доложила «нарисовала» (КАНАЛ.слойГотов) не позже чем через СРОК_ГОТОВНОСТИ_МС после открытия. Не загрузилась
// (did-fail-load), умер процесс (render-process-gone), зависла (unresponsive), сама сообщила об ошибке (КАНАЛ.слойСбой) или молчит —
// слой снимается (removeChildView) и человеку показывается сообщение в шапке. Невидимый слой, который ест ввод, хуже любой ошибки.
const СРОК_ГОТОВНОСТИ_МС = 3000
const сторожа = new Map<number, Сторож>()
ipcMain.on(КАНАЛ.слойГотов, (e) => { сторожа.get(e.sender.id)?.готов() })
ipcMain.on(КАНАЛ.слойСбой, (e, текст: unknown) => { сторожа.get(e.sender.id)?.сбой('страница сообщила об ошибке: ' + String(текст).slice(0, 300), true) })

export class Сторож {
  private таймер: ReturnType<typeof setTimeout> | undefined
  // приСбое(уничтожить): владелец снимает слой; уничтожить=false — страница просто не успела загрузиться, view можно оставить догружаться
  constructor(private wc: Electron.WebContents, private имя: string, private приСбое: (уничтожить: boolean) => void) {
    const id = wc.id
    сторожа.set(id, this)
    // -3 (ERR_ABORTED) — это не поломка, а прерванная навигация; остальное значит, что страницы слоя нет
    wc.on('did-fail-load', (_e, код, описание, _url, главный) => { if (главный && код !== -3) this.сбой(`страница не загрузилась (${код} ${описание})`, true) })
    wc.on('render-process-gone', (_e, д) => this.сбой(`процесс страницы умер (${д.reason})`, true))
    wc.on('unresponsive', () => this.сбой('страница не отвечает', true))
    wc.once('destroyed', () => { clearTimeout(this.таймер); сторожа.delete(id) })
  }
  // Слой положили в окно: с этой секунды страница должна доложить о готовности
  ждать(): void {
    clearTimeout(this.таймер)
    this.таймер = setTimeout(() => this.сбой(`не доложила о готовности за ${СРОК_ГОТОВНОСТИ_МС} мс`, !this.wc.isDestroyed() && !this.wc.isLoading()), СРОК_ГОТОВНОСТИ_МС)
  }
  готов(): void { clearTimeout(this.таймер); this.таймер = undefined }
  снять(): void { this.готов() } // слой закрыли обычным путём — ждать больше нечего
  сбой(причина: string, уничтожить: boolean): void {
    this.готов()
    console.error(`[слой ${this.имя}] снят: ${причина}`)
    this.приСбое(уничтожить)
  }
}

// Снять слой немедленно, без анимации выхода (её играть некому: страница сломана). Уничтожаем WebContents, чтобы следующее открытие
// создало страницу заново, а не показало ту же сломанную.
export function снятьСлой(окно: BaseWindow, view: WebContentsView, уничтожить: boolean): void {
  const wc = view.webContents
  if (!wc.isDestroyed()) { const з = уходят.get(wc.id); if (з) { clearTimeout(з.таймер); уходят.delete(wc.id) } }
  try { окно.contentView.removeChildView(view) } catch { /* окно закрывается или слой уже снят */ }
  if (уничтожить && !wc.isDestroyed()) wc.close()
}

// Слой открывают снова, пока он уходит: гасим таймер и говорим странице вернуть вид
export function отменитьУход(view: WebContentsView): void {
  const wc = view.webContents
  const з = уходят.get(wc.id)
  if (з) { clearTimeout(з.таймер); уходят.delete(wc.id) }
  // Шлём всегда, не только при отмене: слой мог уже уйти целиком, а класс выхода на его странице остался — без сброса следующее открытие было бы невидимым
  if (!wc.isDestroyed()) wc.send(КАНАЛ.слойВход)
}
