// Усыпление профилей. В Electron нет «discard» вкладки, поэтому сон = закрыть WebContents профиля, запомнив адрес, заголовок
// и позицию прокрутки каждой вкладки; при возврате вкладки создаются заново и грузятся по адресу. Партиция лежит на диске и
// не трогается, поэтому куки, хранилище и вход в аккаунты переживают сон.
// ЧЕСТНАЯ ГРАНИЦА: незаконченная форма на странице, непроигранное видео и состояние, которое страница держала только в
// памяти, при усыплении теряются. Поэтому автосон по умолчанию длинный (30 минут), а не агрессивный.
// Лимита кэша на партицию Electron не даёт (есть только глобальный --disk-cache-size при запуске), поэтому вместо
// обещания лимита — автоочистка кэша у профиля, который спит дольше суток.
import { session } from 'electron'
import type { НастройкиСна } from '../shared/ipc'
import type { ВкладкиСна } from './tabs'
import type { Окна } from './okna'
import type { Профили } from './profiles'
import type { Место } from './disk'

const ШАГ_МС = 10_000 // как часто смотрим на бездействие и сутки
const СУТКИ_МС = 24 * 3600_000
const ЛИМИТ_КЭША = 300 * 1048576 // байт; выше этого кэш спящего профиля чистится сразу

export class Сон {
  private спящие = new Map<number, ВкладкиСна>()
  private чищено = new Set<number>() // кэш уже чистили за этот период сна
  private таймер: ReturnType<typeof setInterval> | undefined

  constructor(private вкладки: Окна, private профили: Профили, private место: Место, private настройки: () => НастройкиСна) {
    вкладки.сон = this
    вкладки.приСменеПрофиля = () => void this.ограничитьЖивых()
    this.таймер = setInterval(() => void this.обойти(), ШАГ_МС)
    this.таймер.unref?.()
  }

  // Окно закрыли: его профили ложатся «спать» так же, как при усыплении — со всей прокруткой
  положить(id: number, с: ВкладкиСна): void { this.спящие.set(id, с); this.чищено.delete(id); this.место.забыть(id) }
  // Данные сна забирает вкладка при пробуждении профиля (повторно не нужны)
  забрать(id: number): ВкладкиСна | undefined {
    const с = this.спящие.get(id)
    this.спящие.delete(id); this.чищено.delete(id)
    return с
  }
  спит(id: number): boolean { return this.спящие.has(id) || !this.вкладки.живые().includes(id) }

  // Усыпить профиль. Активный не усыпляем никогда
  async уснуть(id: number): Promise<boolean> {
    if (this.вкладки.активныеПрофили().includes(id) || !this.вкладки.живые().includes(id)) return false // активный профиль ЛЮБОГО окна не усыпляем
    const с = await this.вкладки.снятьВкладки(id)
    if (!с) return false
    this.спящие.set(id, с); this.чищено.delete(id)
    this.место.забыть(id)
    // Лимита кэша на партицию Electron не даёт, поэтому «лимит» — проверка в момент сна: разросшийся кэш уснувшего профиля чистим сразу, не ждём суток
    void this.место.кэшПрофиля(id).then((б) => { if (б > ЛИМИТ_КЭША) return this.очиститьКэш(id) })
    return true
  }
  async уснутьВсех(): Promise<number> {
    let n = 0
    for (const id of this.вкладки.живые()) if (await this.уснуть(id)) n++
    return n
  }

  // Потолок живых: при превышении засыпает тот, кем дольше всего не пользовались (кроме активного)
  async ограничитьЖивых(): Promise<void> {
    const потолок = Math.max(1, this.настройки().потолок)
    for (;;) {
      const живые = this.вкладки.живые()
      if (живые.length <= потолок) return
      const активные = this.вкладки.активныеПрофили()
      const кандидат = живые.filter((id) => !активные.includes(id)).sort((a, b) => this.вкладки.использован(a) - this.вкладки.использован(b))[0]
      if (кандидат === undefined || !(await this.уснуть(кандидат))) return
    }
  }

  // Автосон по бездействию и автоочистка кэша у давно спящих
  private async обойти(): Promise<void> {
    const н = this.настройки(), сейчас = Date.now()
    // Сон ОТДЕЛЬНЫХ вкладок идёт первым и независимо от сна профилей: профиль может быть активным и нужным, а его десять
    // фоновых вкладок — нет. Это и есть главный выигрыш по памяти: закрытая страница освобождает процесс рендерера целиком.
    if (н.вкладкиМинут > 0) await this.вкладки.усыпитьДавниеВкладки(н.вкладкиМинут)
    if (н.минут > 0) {
      for (const id of this.вкладки.живые()) {
        if (!this.вкладки.активныеПрофили().includes(id) && сейчас - this.вкладки.использован(id) > н.минут * 60_000) await this.уснуть(id)
      }
    }
    if (!н.чисткаКэша) return
    const живые = new Set(this.вкладки.живые())
    for (const p of this.профили.все()) {
      if (живые.has(p.id) || this.чищено.has(p.id)) continue
      const с = this.спящие.get(p.id)?.уснулВ ?? p.poslednijVhod ?? 0
      if (с && сейчас - с > СУТКИ_МС) { await this.очиститьКэш(p.id); this.чищено.add(p.id) }
    }
  }

  async очиститьКэш(id: number): Promise<void> {
    try { const s = session.fromPartition(`persist:profile-${id}`); await s.clearCache(); await s.clearCodeCaches({}) } catch { console.error('[кэш] не очистился') }
    this.место.забыть(id)
  }
  async очиститьКэшСпящих(): Promise<number> {
    const живые = new Set(this.вкладки.живые())
    let n = 0
    for (const p of this.профили.все()) if (!живые.has(p.id)) { await this.очиститьКэш(p.id); n++ }
    return n
  }
}
