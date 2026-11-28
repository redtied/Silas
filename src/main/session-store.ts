// Память браузера между запусками: какие вкладки открыты в КАЖДОМ профиле, какой профиль и какая вкладка были активны,
// размер, место и «развёрнуто» у окна. Один JSON в userData (session.json), пишется с задержкой, чтобы не молотить диск на
// каждый загрузившийся кадр, и принудительно — при закрытии окна. Куки и логины и так лежат в партициях профилей.
// Профили, которые в этом запуске ещё не открывали, сохраняют прошлый список вкладок: он не затирается пустым.
import { app, screen, type BaseWindow } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { очередьЗаписи } from './seif'

export interface ВкладкиПрофиля { urls: string[]; активная: number; сон?: { title: string; x: number; y: number }[] } // сон[i] — заголовок и прокрутка вкладки urls[i] // 'start' — стартовая страница Silas
export interface СостояниеОкна { x: number; y: number; width: number; height: number; maximized: boolean }
// окна — какие окна и с какими профилями были открыты. Пока только запоминаем: восстановление будет ЯВНОЙ кнопкой, а не само собой.
export interface ЗаписьОкна { профильId: number; x: number; y: number; width: number; height: number; maximized: boolean }
interface Файл { окно?: СостояниеОкна; окна?: ЗаписьОкна[]; профили?: Record<string, ВкладкиПрофиля> }

export class Сессия {
  private файл = join(app.getPath('userData'), 'session.json')
  private д: Файл = {}
  private таймер: ReturnType<typeof setTimeout> | undefined

  constructor() {
    try { if (existsSync(this.файл)) this.д = JSON.parse(readFileSync(this.файл, 'utf8')) } catch { this.д = {} }
    delete (this.д as { активныйПрофиль?: unknown }).активныйПрофиль // старое поле: активный профиль больше не восстанавливается и не хранится
  }

  окнаПрошлогоРаза(): ЗаписьОкна[] { return Array.isArray(this.д.окна) ? this.д.окна : [] }
  запомнитьОкна(список: ЗаписьОкна[]): void { this.д.окна = список; this.отложить() }
  вкладкиПрофиля(id: number): ВкладкиПрофиля | undefined {
    const в = this.д.профили?.[String(id)]
    return в && Array.isArray(в.urls) ? в : undefined
  }

  // Параметры окна для создания. Сохранённое место отбрасываем, если монитор отключили и окно оказалось бы за экраном
  окноПриСтарте(): { x?: number; y?: number; width: number; height: number; maximized: boolean } {
    const о = this.д.окно
    if (!о || !(o_ok(о.width) && o_ok(о.height))) return { width: 1280, height: 800, maximized: false }
    // Окно не должно торчать за экран: размер ужимаем до рабочей области монитора, где окно в основном находится, и сдвигаем внутрь.
    // Иначе сохранённое окно шире экрана (смена монитора, масштаб) уезжало вправо, и центрированное содержимое стартовой
    // выглядело сдвинутым влево на сотню пикселей.
    const дисплей = screen.getDisplayMatching({ x: о.x, y: о.y, width: о.width, height: о.height })
    const a = дисплей.workArea
    const пересекает = о.x + о.width > a.x + 100 && о.x < a.x + a.width - 100 && о.y + 100 > a.y && о.y < a.y + a.height - 100
    if (!пересекает) return { width: Math.min(о.width, a.width), height: Math.min(о.height, a.height), maximized: !!о.maximized }
    const width = Math.min(о.width, a.width), height = Math.min(о.height, a.height)
    const x = Math.min(Math.max(о.x, a.x), a.x + a.width - width), y = Math.min(Math.max(о.y, a.y), a.y + a.height - height)
    return { x, y, width, height, maximized: !!о.maximized }
  }
  запомнитьОкно(окно: BaseWindow): void {
    if (окно.isDestroyed()) return
    const б = окно.getNormalBounds() // обычные размеры, даже когда окно развёрнуто: после «свернуть из развёрнутого» вернётся нормальный размер
    this.д.окно = { x: б.x, y: б.y, width: б.width, height: б.height, maximized: окно.isMaximized() }
    this.отложить()
  }
  запомнитьВкладки(профили: Record<number, ВкладкиПрофиля>): void {
    this.д.профили = { ...(this.д.профили ?? {}) }
    for (const [id, в] of Object.entries(профили)) {
      // Прокрутка, снятая при закрытии, живёт, пока список адресов тот же; изменился — устарела и отбрасывается
      const был = this.д.профили[id]
      this.д.профили[id] = был?.сон && JSON.stringify(был.urls) === JSON.stringify(в.urls) ? { ...в, сон: был.сон } : в
    }
    this.отложить()
  }
  // Окно закрыли: сохраняем то же, что при усыплении (адрес, заголовок, прокрутка каждой вкладки) — и на диск, чтобы пережило перезапуск
  запомнитьПрофильПоЗакрытию(id: number, вкладки: { url: string; title: string; x: number; y: number }[], активная: number): void {
    if (!вкладки.length) return
    this.д.профили = { ...(this.д.профили ?? {}), [String(id)]: { urls: вкладки.map((в) => в.url), активная, сон: вкладки.map((в) => ({ title: в.title, x: в.x, y: в.y })) } }
    this.отложить()
  }
  забытьПрофиль(id: number): void { if (this.д.профили) delete this.д.профили[String(id)]; this.отложить() }

  /**
   * ПАНИКА: забыть вкладки всех профилей и записать это на диск СЕЙЧАС, а не отложенно. Отложенная запись после
   * app.exit никогда бы не случилась, и при следующем запуске вкладки вернулись бы — ровно то, чего человек не хотел.
   * Размер и место окна оставляем: это не след чьей-то работы.
   */
  забытьВсеВкладки(): void {
    delete this.д.профили
    this.д.окна = []
    clearTimeout(this.таймер)
    this.записатьСейчас()
  }

  private отложить(): void {
    clearTimeout(this.таймер)
    this.таймер = setTimeout(() => { void this.очередь(() => this.записатьФайл()) }, 800)
  }
  // Записи строго друг за другом, как в seif.ts: два окна сохраняются почти одновременно, и без очереди
  // более старая запись могла лечь на диск позже новой. Содержимое берём в момент записи, а не постановки в очередь,
  // поэтому поздняя запись всегда пишет самое свежее состояние.
  private очередь = очередьЗаписи('session')
  private async записатьФайл(): Promise<void> {
    await writeFile(this.файл, JSON.stringify(this.д, null, 2))
  }
  // Синхронная запись нужна там, где после неё сразу выходим (паника, закрытие главного окна): асинхронная не успела бы
  записатьСейчас(): void {
    clearTimeout(this.таймер)
    try { writeFileSync(this.файл, JSON.stringify(this.д, null, 2)) } catch { console.error('[сессия] не записалась') }
  }
}
const o_ok = (n: unknown) => typeof n === 'number' && n >= 300 && n < 20000
