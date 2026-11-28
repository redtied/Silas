// Загрузки. session.on('will-download') вешается на партицию КАЖДОГО профиля (не на default), поэтому файл всегда знает, чей он.
// Правила важнее интерфейса:
//  • Папка загрузок — СВОЯ НА ПРОФИЛЬ (по умолчанию «Загрузки/Silas/<имя профиля>»). Общая папка на все профили смешала бы то, что мы разделяем.
//  • «Всегда спрашивать, куда сохранять» — выключатель в профиле, по умолчанию выключен (тогда системный диалог выбора файла).
//  • Программы (.exe .msi .bat .cmd .scr .ps1 .lnk .jar .vbs) — отдельное предупреждение ПЕРЕД сохранением: до подтверждения файл лежит в карантине
//    (userData/profile-data/<id>/quarantine, чистится при старте), а не в папке человека. Не запрещаем, но и не делаем вид, что это картинка.
//  • Мы НИКОГДА не открываем скачанный файл сами и не даём кнопку «открыть» рядом с «готово». Только «показать в папке».
//  • Честно: Electron не умеет возобновлять загрузку после перезапуска приложения. Прерванную показываем прерванной и предлагаем скачать заново.
//    Пауза/продолжить внутри одного запуска работают.
import { app, dialog, shell, type DownloadItem, type Session } from 'electron'
import { join, extname, dirname, isAbsolute } from 'node:path'
import { existsSync, mkdirSync, renameSync, copyFileSync, unlinkSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import type { Загрузка, ДействиеЗагрузки, СостояниеЗагрузки } from '../shared/ipc'
import type { Профили } from './profiles'
import { корень, папкаДанныхПрофиля } from './profile-data'
import { слово } from '../shared/i18n'

const СОСТОЯНИЯ: СостояниеЗагрузки[] = ['idet', 'pauza', 'podtverdit', 'gotovo', 'otmenena', 'prervana']
interface ФайлЗагрузок { ochistka?: boolean; spisok: Загрузка[] }
const ПРОГРАММЫ = /\.(exe|msi|bat|cmd|scr|ps1|lnk|jar|vbs)$/i
const МАКС_В_СПИСКЕ = 50

const чистоеИмя = (с: string, запас: string): string => {
  const р = с.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 120)
  return р || запас
}
// Свободное имя в папке: «файл.pdf», «файл (1).pdf», …
function свободныйПуть(папка: string, имя: string): string {
  const р = extname(имя), основа = р ? имя.slice(0, -р.length) : имя
  let путь = join(папка, имя), n = 1
  while (existsSync(путь)) путь = join(папка, `${основа} (${n++})${р}`)
  return путь
}
function переложить(из: string, в: string): void {
  try { renameSync(из, в) } catch { copyFileSync(из, в); try { unlinkSync(из) } catch { /* временный файл остался — подчистит запуск */ } } // renameSync не ходит между дисками
}

export class Загрузки {
  private списки = new Map<number, Загрузка[]>() // профиль → его загрузки (новые первыми)
  private items = new Map<number, DownloadItem>()
  private сессии = new Map<number, Session>()
  private подключены = new Set<number>()
  private счётчик = 0
  private таймер: ReturnType<typeof setTimeout> | undefined
  private последний = new Map<number, { t: number; байт: number }>()
  приИзменении: ((профильId: number, новая: boolean) => void) | null = null
  // Список загрузок хранится В ДАННЫХ ПРОФИЛЯ (profile-data/<id>/downloads.json): человек должен найти вчерашний файл, а общий список
  // на все профили смешал бы то, что мы разделяем. Карантин программ — там же, не в системной временной папке.
  доступ: () => boolean = () => true // пока номер не введён, докачка и «скачать заново» не работают (они ходят в сеть из партиции профиля)
  private очищать = new Map<number, boolean>() // «очищать список при выходе» — по профилю
  private грязные = new Set<number>()
  private таймерЗаписи: ReturnType<typeof setTimeout> | undefined

  constructor(private профили: Профили) {
    this.убратьКарантины()
  }

  private карантин = (id: number) => join(папкаДанныхПрофиля(id), 'quarantine')
  private файлСписка = (id: number) => join(папкаДанныхПрофиля(id), 'downloads.json')

  // Карантин чистится при СТАРТЕ приложения: упали посреди загрузки — чужой исполняемый файл не должен остаться лежать у человека на диске.
  // Заодно убираем старое место (userData/downloads-pending), где карантин лежал раньше.
  private убратьКарантины(): void {
    try { rmSync(join(app.getPath('userData'), 'downloads-pending'), { recursive: true, force: true }) } catch { /* нет такой папки */ }
    try { for (const п of readdirSync(корень())) rmSync(join(корень(), п, 'quarantine'), { recursive: true, force: true }) } catch { /* profile-data ещё нет */ }
  }

  private читатьФайл(id: number): ФайлЗагрузок {
    try {
      const j = JSON.parse(readFileSync(this.файлСписка(id), 'utf8')) as Partial<ФайлЗагрузок>
      const спис = Array.isArray(j.spisok) ? j.spisok : []
      const чистый: Загрузка[] = []
      for (const x of спис.slice(0, МАКС_В_СПИСКЕ)) {
        // Файл лежит на диске и мог быть правлен руками: берём только известные поля известных типов
        if (!x || typeof x !== 'object' || !Number.isInteger(x.id) || typeof x.имя !== 'string' || !СОСТОЯНИЯ.includes(x.состояние)) continue
        const идёт = x.состояние === 'idet' || x.состояние === 'pauza' || x.состояние === 'podtverdit'
        чистый.push({ id: x.id, profileId: id, имя: x.имя.slice(0, 200), url: String(x.url ?? '').slice(0, 2000), путь: идёт ? '' : String(x.путь ?? '').slice(0, 520), размер: Number(x.размер) || 0, получено: Number(x.получено) || 0, скорость: 0,
          // Прерванное перезапуском докачать нельзя (Electron не умеет): показываем прерванным и предлагаем скачать заново
          состояние: идёт ? 'prervana' : x.состояние, программа: x.программа === true, завершена: идёт ? false : x.завершена === true })
      }
      return { ochistka: j.ochistka === true, spisok: чистый }
    } catch { return { spisok: [] } }
  }
  // Лениво: профилей сотни, читаем список того, к кому реально обратились
  private загрузить(id: number): Загрузка[] {
    let с = this.списки.get(id)
    if (с) return с
    const ф = this.читатьФайл(id)
    this.очищать.set(id, ф.ochistka === true)
    // Галочка стояла, а выхода «по-хорошему» не было (падение): список до сих пор на диске — на этом запуске он уже не нужен
    с = ф.ochistka ? [] : ф.spisok
    this.списки.set(id, с)
    // Номера новых загрузок не должны совпасть с номерами восстановленных
    for (const д of с) this.счётчик = Math.max(this.счётчик, д.id)
    if (ф.ochistka && ф.spisok.length) this.отметитьГрязным(id)
    return с
  }
  private отметитьГрязным(id: number): void {
    this.грязные.add(id)
    if (!this.таймерЗаписи) this.таймерЗаписи = setTimeout(() => this.записатьГрязные(), 400)
  }
  private записатьГрязные(): void {
    clearTimeout(this.таймерЗаписи); this.таймерЗаписи = undefined
    for (const id of this.грязные) {
      const ф: ФайлЗагрузок = { spisok: this.списки.get(id) ?? [], ...(this.очищать.get(id) ? { ochistka: true } : {}) }
      try { mkdirSync(папкаДанныхПрофиля(id), { recursive: true }); writeFileSync(this.файлСписка(id), JSON.stringify(ф)) } catch { console.error('[загрузки] список профиля не записан') }
    }
    this.грязные.clear()
  }
  очищатьПриВыходе(id: number): boolean { this.загрузить(id); return this.очищать.get(id) === true }
  задатьОчищатьПриВыходе(id: number, v: boolean): void { this.загрузить(id); this.очищать.set(id, v); this.отметитьГрязным(id) }

  // Выход из приложения: сбросить недописанное, стереть списки с галочкой (у всех профилей, а не только открытых в этот запуск) и карантины
  приВыходе(): void {
    this.записатьГрязные()
    try {
      for (const п of readdirSync(корень())) {
        const id = Number(п); if (!Number.isInteger(id)) continue
        const ф = this.читатьФайл(id)
        if (ф.ochistka && ф.spisok.length) writeFileSync(this.файлСписка(id), JSON.stringify({ ochistka: true, spisok: [] }))
      }
    } catch { /* profile-data ещё нет */ }
    this.убратьКарантины()
  }

  // Папка профиля: своя, если задана; иначе подпапка с его именем (при совпадении имён — с номером, чтобы папки не смешались)
  папкаПрофиля(id: number): string {
    const p = this.профили.найти(id)
    if (p?.skachPapka && isAbsolute(p.skachPapka)) return p.skachPapka
    const база = join(app.getPath('downloads'), 'Silas')
    const имя = чистоеИмя(p?.name ?? слово('m.downloads.profilIm'), слово('m.downloads.profil', { id: String(id) }))
    const одноимённые = this.профили.все().filter((x) => чистоеИмя(x.name, '') === имя && !x.skachPapka)
    return join(база, одноимённые.length > 1 ? `${имя} #${id}` : имя)
  }

  список(id: number): Загрузка[] { return this.загрузить(id) }
  сводка(id: number): { всего: number; идут: number; ждут: number } {
    const с = this.список(id)
    return { всего: с.length, идут: с.filter((x) => x.состояние === 'idet' || x.состояние === 'pauza').length, ждут: с.filter((x) => x.состояние === 'podtverdit').length }
  }

  // Партицию профиля подключаем один раз (создать() вызывается на каждую вкладку)
  подключить(ses: Session, profileId: number): void {
    this.сессии.set(profileId, ses)
    if (this.подключены.has(profileId)) return
    this.подключены.add(profileId)
    ses.on('will-download', (_e, item) => this.принять(profileId, item))
  }

  private принять(profileId: number, item: DownloadItem): void {
    this.загрузить(profileId) // до выдачи номера: восстановленные записи поднимают счётчик, иначе номера совпали бы
    const p = this.профили.найти(profileId)
    const имя = чистоеИмя(item.getFilename(), слово('m.downloads.fayl'))
    const программа = ПРОГРАММЫ.test(имя)
    const id = ++this.счётчик
    const d: Загрузка = { id, profileId, имя, url: item.getURL(), путь: '', размер: item.getTotalBytes(), получено: 0, скорость: 0, состояние: программа ? 'podtverdit' : 'idet', программа, завершена: false }
    this.items.set(id, item)
    const список = [d, ...this.список(profileId)]
    this.списки.set(profileId, список.slice(0, МАКС_В_СПИСКЕ))
    const папка = this.папкаПрофиля(profileId)
    try {
      if (программа) {
        // Карантин: качаем вне папки человека; в неё файл попадёт только после явного «Сохранить»
        const к = join(this.карантин(profileId), String(id)); mkdirSync(к, { recursive: true })
        d.путь = join(к, имя); item.setSavePath(d.путь)
      } else if (p?.skachSprashivat) {
        item.setSaveDialogOptions({ defaultPath: join(папка, имя) }) // системный диалог выбора файла; путь узнаем после выбора
      } else {
        mkdirSync(папка, { recursive: true })
        d.путь = свободныйПуть(папка, имя); item.setSavePath(d.путь)
      }
    } catch { d.состояние = 'prervana'; item.cancel() }
    item.on('updated', (_e, состояние) => {
      d.получено = item.getReceivedBytes(); d.размер = item.getTotalBytes()
      const путь = item.getSavePath(); if (путь && !программа) d.путь = путь // после диалога «спрашивать» путь появляется здесь
      if (состояние === 'interrupted') d.состояние = 'prervana'
      else if (d.состояние !== 'podtverdit') d.состояние = item.isPaused() ? 'pauza' : 'idet'
      this.скорость(d)
      this.уведомить(profileId, false)
    })
    item.once('done', (_e, итог) => {
      d.получено = item.getReceivedBytes(); d.скорость = 0
      const путь = item.getSavePath(); if (путь && !программа) d.путь = путь
      if (итог === 'completed') { d.завершена = true; if (d.состояние !== 'podtverdit') d.состояние = 'gotovo' }
      else if (итог === 'cancelled') { d.состояние = 'otmenena'; if (программа) this.убратьКарантин(d) }
      else d.состояние = 'prervana'
      this.items.delete(id)
      this.уведомить(profileId, false, true)
    })
    this.уведомить(profileId, true)
  }

  private скорость(d: Загрузка): void {
    const сейчас = Date.now(), п = this.последний.get(d.id)
    if (п && сейчас - п.t >= 400) { const v = ((d.получено - п.байт) / (сейчас - п.t)) * 1000; d.скорость = d.скорость ? d.скорость * 0.6 + v * 0.4 : v; this.последний.set(d.id, { t: сейчас, байт: d.получено }) }
    else if (!п) this.последний.set(d.id, { t: сейчас, байт: d.получено })
  }
  // Событий updated десятки в секунду — панели шлём не чаще ~5 раз в секунду (сразу — при появлении, завершении и смене состояния)
  private уведомить(профильId: number, новая: boolean, сразу = false): void {
    if (новая || сразу) { clearTimeout(this.таймер); this.таймер = undefined; this.отметитьГрязным(профильId); this.приИзменении?.(профильId, новая); return }
    if (this.таймер) return
    this.таймер = setTimeout(() => { this.таймер = undefined; this.приИзменении?.(профильId, false) }, 200)
  }
  private убратьКарантин(d: Загрузка): void { try { rmSync(dirname(d.путь), { recursive: true, force: true }) } catch { /* уже нет */ } }

  // «Выйти»: всё, что качается, встаёт на паузу (продолжить можно после входа); ничего не отменяем — человек не теряет начатое
  приостановитьВсе(): void {
    for (const [id, item] of this.items) {
      try { if (!item.isPaused() && item.getState() === 'progressing') item.pause() } catch { /* уже закончена */ }
      for (const список of this.списки.values()) { const d = список.find((x) => x.id === id); if (d && d.состояние === 'idet') d.состояние = 'pauza' }
    }
    for (const п of this.списки.keys()) this.приИзменении?.(п, false)
  }

  // Действие над загрузкой профиля (панель проверяет, что id принадлежит активному профилю её окна)
  async действие(профильId: number, a: ДействиеЗагрузки, окно?: Electron.BaseWindow): Promise<void> {
    if (a.тип === 'zakryt') return
    if (a.тип === 'ochistkaPriVyhode') { this.задатьОчищатьПриВыходе(профильId, a.znachenie === true); this.уведомить(профильId, false, true); return }
    const список = this.список(профильId)
    // «Очистить список» относится КО ВСЕМУ СПИСКУ, а не к одной загрузке: страница шлёт его с id 0. Раньше этот
    // случай не доживал до switch — ниже стоял поиск загрузки по id и выход, если её нет. Кнопка молча не работала
    // (жалоба хозяина 27.11.2026). Идущие, поставленные на паузу и ждущие подтверждения не трогаем: «очистить список»
    // — это убрать записи, а не отменить скачивание.
    if (a.тип === 'ochistit') {
      this.списки.set(профильId, список.filter((x) => x.состояние === 'idet' || x.состояние === 'pauza' || x.состояние === 'podtverdit'))
      this.уведомить(профильId, false, true)
      return
    }
    const d = список.find((x) => x.id === a.id)
    if (!d) return
    const item = this.items.get(d.id)
    if (!this.доступ() && (a.тип === 'prodolzhit' || a.тип === 'zanovo')) return
    switch (a.тип) {
      case 'pauza': if (item && d.состояние === 'idet') { item.pause(); d.состояние = 'pauza' } break
      case 'prodolzhit': if (item && item.canResume()) { item.resume(); d.состояние = 'idet' } break
      case 'otmena': if (item) item.cancel(); else if (d.состояние === 'podtverdit') { d.состояние = 'otmenena'; this.убратьКарантин(d) } break
      // «Показать в папке» — единственное, что делаем с готовым файлом. Не открываем и не запускаем.
      case 'pokazat': if (d.путь && existsSync(d.путь)) shell.showItemInFolder(d.путь); break
      case 'zanovo': { const ses = this.сессии.get(профильId); if (ses && /^https?:\/\//i.test(d.url)) { this.списки.set(профильId, список.filter((x) => x.id !== d.id)); ses.downloadURL(d.url) } break }
      case 'podtverdit': await this.подтвердить(профильId, d, item, окно); break
    }
    this.уведомить(профильId, false, true)
  }

  // Человек прочитал предупреждение и согласился: переносим из карантина в папку профиля (или туда, куда укажет диалог при «спрашивать»)
  private async подтвердить(профильId: number, d: Загрузка, item: DownloadItem | undefined, окно?: Electron.BaseWindow): Promise<void> {
    if (d.состояние !== 'podtverdit') return
    if (!d.завершена) { d.состояние = 'idet'; this.дождатьсяИПереложить(профильId, d, item); return } // докачается — тогда и переложим
    await this.переложитьСейчас(профильId, d, окно)
  }
  private дождатьсяИПереложить(профильId: number, d: Загрузка, item: DownloadItem | undefined): void {
    item?.once('done', () => {
      // докачалось: пока файл не лежит в папке профиля, он «ждёт подтверждения» (передумал в диалоге — предупреждение остаётся)
      if (d.завершена) { d.состояние = 'podtverdit'; void this.переложитьСейчас(профильId, d).then(() => this.уведомить(профильId, false, true)) }
    })
  }
  private async переложитьСейчас(профильId: number, d: Загрузка, окно?: Electron.BaseWindow): Promise<void> {
    const p = this.профили.найти(профильId)
    let цель: string | undefined
    try {
      if (p?.skachSprashivat) {
        const опц = { defaultPath: join(this.папкаПрофиля(профильId), d.имя) }
        const р = окно ? await dialog.showSaveDialog(окно, опц) : await dialog.showSaveDialog(опц)
        if (р.canceled || !р.filePath) return // передумал: файл остаётся в карантине, предупреждение остаётся в списке
        цель = р.filePath
      } else { const папка = this.папкаПрофиля(профильId); mkdirSync(папка, { recursive: true }); цель = свободныйПуть(папка, d.имя) }
      mkdirSync(dirname(цель), { recursive: true })
      переложить(d.путь, цель)
      this.убратьКарантин({ ...d, путь: d.путь })
      d.путь = цель; d.состояние = 'gotovo'; d.завершена = true
    } catch (e) {
      // Нет места на диске или путь недоступен: файл остаётся в карантине, а в списке НЕ «готово», а «прервана» —
      // человек видит провал и может скачать заново. В списке отдельного поля с текстом причины нет, поэтому причина идёт в лог.
      console.error('[загрузки] из карантина не перенеслось:', e instanceof Error ? e.message : e)
      d.состояние = 'prervana'; d.завершена = false
    }
  }

  // Профиль удалили — его список и карантин не нужны
  забытьПрофиль(id: number): void {
    for (const d of this.списки.get(id) ?? []) { const it = this.items.get(d.id); try { it?.cancel() } catch { /* уже закончена */ } this.items.delete(d.id) }
    this.списки.delete(id); this.подключены.delete(id); this.сессии.delete(id); this.очищать.delete(id); this.грязные.delete(id)
    try { rmSync(папкаДанныхПрофиля(id), { recursive: true, force: true }) } catch { /* данных профиля уже нет */ } // список и карантин уходят вместе с профилем
  }
}
