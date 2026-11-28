// Темы: встроенные (shared/theme.ts, не правятся и не удаляются) + пользовательские из userData/themes/*.json.
// Выбранная — в settings.json. Любая тема проходит проверку проверитьТему() — и импортируемая, и лежащая в папке
// (файл туда мог положить кто угодно). Своя тема правится прямо в файле: правка применяется ко всем окнам и тут же пишется на диск,
// кнопки «Сохранить» нет.
import { app, dialog, shell, webContents, type BaseWindow } from 'electron'
import { join } from 'node:path'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { РАСШИРЕНИЕ, ОшибкаФормата, проверитьСодержимое, распаковать, упаковать, type ФайлАрхива } from './silastheme'
import { ВСТРОЕННЫЕ, ФОН_ЗАВОДСКОЙ, ПОВЕРХНОСТЬ_ЗАВОДСКАЯ, ПРОЗР_ПО_ТИПУ, ЗАТЕМ_ПО_ТИПУ, проверитьТему, type Тема, type ТипПоверхности, type ЭлементПоверхности } from '../shared/theme'
import { КАНАЛ } from '../shared/ipc'
import type { ПравкиТемы } from '../shared/ipc'
import type { Настройки } from './settings'
import { ВИД_ЗАВОДСКОЙ, копияВида, проверитьВид, type Вид } from '../shared/vid'
import { слово } from '../shared/i18n'

const МАКС_РАЗМЕР = 20 * 1024 // тема — это горсть цветов; файл крупнее 20 КБ заведомо не тема
const ЗАВОДСКАЯ = ВСТРОЕННЫЕ[0]
type Ошибки = { ошибки: string[] }

export class Темы {
  private папка = join(app.getPath('userData'), 'themes')
  readonly медиаПапка = join(app.getPath('userData'), 'themes', 'media')
  private пользовательские: Array<{ тема: Тема; файл: string }> = []
  приСмене: ((т: Тема) => void) | null = null

  constructor(private настройки: Настройки, private окно: () => BaseWindow | null) {
    mkdirSync(this.папка, { recursive: true })
    this.перечитать()
    this.перенестиСтарыйВид()
  }

  // Раскладка (шапка + стартовая) — часть темы. Читаем её из текущей; нет своей — заводская.
  вид(): Вид { const р = this.текущая().raskladka; return копияВида(р ?? ВИД_ЗАВОДСКОЙ) }

  // Миграция: раньше раскладка лежала в settings.json (поле «вид»). Читаем, переносим в тему, поле удаляем — человек, настроивший шапку
  // вчера, после обновления не должен увидеть заводской вид. Встроенную тему не правим: раскладка уходит в копию «Моя тема».
  // Старое поле стираем только после успешной записи: упала запись — оно останется и перенос повторится при следующем запуске.
  private перенестиСтарыйВид(): void {
    const сырой = this.настройки.старыйВид()
    if (сырой === undefined) return
    try {
      const в = проверитьВид(сырой)
      if (JSON.stringify(в) !== JSON.stringify(ВИД_ЗАВОДСКОЙ)) {
        const з = this.запись()
        if (з && !з.тема.raskladka) this.записатьРаскладку(з, в)
        else if (!з) { this.создать(слово('m.themes.moyaTema'), 'tekushchaya'); const н = this.запись(); if (н) this.записатьРаскладку(н, в) }
      }
      this.настройки.убратьСтарыйВид()
    } catch { /* не вышло — поле остаётся в settings.json, перенесём при следующем запуске */ }
  }
  private записатьРаскладку(з: { тема: Тема; файл: string }, в: Вид | null): boolean {
    const до = this.файлыТемы(з.тема)
    const н: Тема = { ...з.тема }
    if (в) н.raskladka = в; else delete н.raskladka
    const р = проверитьТему(н)
    if ('ошибки' in р) return false
    writeFileSync(з.файл, JSON.stringify(р.тема, null, 2))
    з.тема = р.тема
    const после = this.файлыТемы(р.тема)
    for (const ф of до) if (!после.has(ф)) this.убратьЕслиНикому(ф)
    return true
  }
  // Раскладку меняет человек (перетаскивание шапки, блоки стартовой). У встроенной темы её не записать — тогда делаем копию «Моя тема»
  // и пишем в неё: изменение не теряется и встроенная остаётся как была. Заводская раскладка = поля в теме нет.
  задатьВид(сырой: unknown): void {
    const в = проверитьВид(сырой), заводская = JSON.stringify(в) === JSON.stringify(ВИД_ЗАВОДСКОЙ)
    let з = this.запись()
    if (!з) { if (заводская) return; this.создать(слово('m.themes.moyaTema'), 'tekushchaya'); з = this.запись() }
    if (!з || !this.записатьРаскладку(з, заводская ? null : в)) return
    this.разослатьВид() // только вид: тема не менялась, и мотив фона/видео перезапускать из-за сдвинутого блока незачем
  }
  разослатьВид(): void {
    const вид = this.вид()
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.send(КАНАЛ.вид, вид)
  }

  private перечитать(): void {
    this.пользовательские = []
    for (const ф of readdirSync(this.папка).filter((x) => x.toLowerCase().endsWith('.json'))) {
      try {
        const п = join(this.папка, ф)
        if (statSync(п).size > МАКС_РАЗМЕР) continue
        const р = проверитьТему(JSON.parse(readFileSync(п, 'utf8')))
        if ('тема' in р && !ВСТРОЕННЫЕ.some((т) => т.imya === р.тема.imya) && !this.пользовательские.some((x) => x.тема.imya === р.тема.imya)) this.пользовательские.push({ тема: р.тема, файл: п })
      } catch { /* битый или чужой файл в папке тем — пропускаем */ }
    }
  }

  все(): Тема[] { return [...ВСТРОЕННЫЕ, ...this.пользовательские.map((x) => x.тема)] }
  текущая(): Тема { return this.все().find((т) => т.imya === this.настройки.получить().тема) ?? ЗАВОДСКАЯ }
  встроенная(т: Тема = this.текущая()): boolean { return ВСТРОЕННЫЕ.some((x) => x.imya === т.imya) }
  private запись() { return this.пользовательские.find((x) => x.тема.imya === this.текущая().imya) }
  private файлПо(имя: string): string { return join(this.папка, имя.replace(/[^\p{L}\p{N}_-]+/gu, '_') + '.json') } // имя файла из проверенного имени: никаких «../»
  private свободноеИмя(основа: string): string {
    let и = основа.slice(0, 40), n = 2
    while (this.все().some((т) => т.imya === и)) и = `${основа.slice(0, 36)} ${n++}`
    return и
  }

  выбрать(имя: string): void {
    const т = this.все().find((x) => x.imya === имя)
    if (!т) return
    this.настройки.задать({ тема: т.imya, правкиТемы: null as never })
    this.разослать(this.текущая())
  }

  // Рассылка всем НАШИМ окнам (file://), сайтам тему не шлём
  разослать(т: Тема): void {
    const вид = this.вид()
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) { wc.send(КАНАЛ.тема, т); wc.send(КАНАЛ.вид, вид) }
    this.приСмене?.(т)
  }

  // Правка из редактора: только СВОЯ тема. Слитую тему проверяем целиком; не прошла — ничего не пишем
  править(п: ПравкиТемы): { ok: true } | Ошибки {
    const з = this.запись()
    if (!з) return { ошибки: [слово('m.themes.vstroennayaTemaNePravitsya')] }
    const т = з.тема
    const мотив = п.motiv ?? т.motiv
    const сырая = {
      ...т,
      tokeny: { ...т.tokeny, ...(п.tokeny ?? {}) },
      motiv: мотив,
      nastrojkiMotiva: { ...(мотив === т.motiv ? т.nastrojkiMotiva : {}), ...(п.nastrojkiMotiva ?? {}) }, // у другого мотива свои настройки
      parametry: { ...(т.parametry ?? {}), ...(п.parametry ?? {}) },
    }
    // Фон-файл: слияние с текущим; null — убрать. Файл должен реально лежать в папке медиа (имя уже проверит проверитьТему)
    const старыеФайлы = this.файлыТемы(т)
    if (п.fonStranicy === null) delete (сырая as Record<string, unknown>).fonStranicy
    else if (п.fonStranicy) {
      const слитый = { ...(т.fonStranicy ?? ФОН_ЗАВОДСКОЙ), ...п.fonStranicy }
      if (typeof слитый.file === 'string' && !existsSync(join(this.медиаПапка, слитый.file))) return { ошибки: [слово('m.themes.faylaFonaNetV')] }
      ;(сырая as Record<string, unknown>).fonStranicy = слитый
    }
    // Поверхности: слияние по элементу поверх текущих; null у элемента — убрать
    if (п.poverkhnosti) {
      const сл: Record<string, unknown> = { ...(т.poverkhnosti ?? {}) }
      for (const [э, в] of Object.entries(п.poverkhnosti)) {
        if (в === null) delete сл[э]
        else if (в && typeof в === 'object') {
          const тип = (в.tip ?? (сл[э] as { tip?: ТипПоверхности } | undefined)?.tip ?? 'steklo') as ТипПоверхности
          сл[э] = { ...ПОВЕРХНОСТЬ_ЗАВОДСКАЯ, prozr: ПРОЗР_ПО_ТИПУ[тип], zatem: ЗАТЕМ_ПО_ТИПУ[тип], ...((сл[э] as object) ?? {}), ...в }
        }
      }
      ;(сырая as Record<string, unknown>).poverkhnosti = сл
    }
    // Точечные цвета: слияние по элементу, null у ключа — вернуть к общему, null у элемента — убрать все его переопределения
    if (п.tochechnye) {
      const сл: Record<string, Record<string, string>> = JSON.parse(JSON.stringify(т.tochechnye ?? {}))
      for (const [э, ц] of Object.entries(п.tochechnye)) {
        if (ц === null) { delete сл[э]; continue }
        сл[э] = { ...(сл[э] ?? {}) }
        for (const [к, в] of Object.entries(ц as Record<string, string | null>)) { if (в === null) delete сл[э][к]; else сл[э][к] = в }
        if (!Object.keys(сл[э]).length) delete сл[э]
      }
      ;(сырая as Record<string, unknown>).tochechnye = сл
    }
    // null в правке — «вернуть заводское»: ключ убираем
    for (const [к, в] of Object.entries(п.parametry ?? {})) if (в === null) delete (сырая.parametry as Record<string, unknown>)[к]
    for (const [к, в] of Object.entries(п.tokeny ?? {})) if (в === null) delete (сырая.tokeny as Record<string, unknown>)[к]
    for (const [к, в] of Object.entries(п.nastrojkiMotiva ?? {})) if (в === null) delete (сырая.nastrojkiMotiva as Record<string, unknown>)[к]
    const р = проверитьТему(сырая)
    if ('ошибки' in р) return { ошибки: р.ошибки }
    writeFileSync(з.файл, JSON.stringify(р.тема, null, 2))
    з.тема = р.тема
    const новые = this.файлыТемы(р.тема)
    for (const ф of старыеФайлы) if (!новые.has(ф)) this.убратьЕслиНикому(ф)
    this.разослать(р.тема)
    return { ok: true }
  }

  // Все файлы медиа, на которые ссылается тема (фон страницы и картиночные поверхности)
  private файлыТемы(т: Тема): Set<string> {
    const н = new Set<string>()
    if (т.fonStranicy) н.add(т.fonStranicy.file)
    for (const п of Object.values(т.poverkhnosti ?? {})) if (п?.file) н.add(п.file)
    for (const б of т.raskladka?.старт.svoi ?? []) if (б.file) н.add(б.file)
    return н
  }

  // Картинка для поверхности элемента (карточка, панель, шапка…): копия в media под именем sf-*, дальше обычный background-image
  async выбратьКартинкуПоверхности(элемент: string): Promise<{ ok: true; файл: string } | Ошибки | { отмена: true }> {
    if (!this.запись()) return { ошибки: [слово('m.themes.vstroennayaTemaNePravitsya')] }
    const ок = this.окно()
    const фильтры = [{ name: слово('sapp.kartinka'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
    const р = ок ? await dialog.showOpenDialog(ок, { properties: ['openFile'], filters: фильтры }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: фильтры })
    const путь = р.filePaths[0]
    if (р.canceled || !путь) return { отмена: true }
    try {
      const расш = путь.split('.').pop()!.toLowerCase()
      if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(расш)) return { ошибки: [слово('m.themes.nuzhnaKartinkaJpgPng')] }
      if (statSync(путь).size > 10 * 1024 * 1024) return { ошибки: [слово('m.themes.kartinkaBolshe10Mb')] }
      mkdirSync(this.медиаПапка, { recursive: true })
      const файл = `sf-${randomBytes(6).toString('hex')}.${расш}`
      copyFileSync(путь, join(this.медиаПапка, файл))
      const п = this.править({ poverkhnosti: { [элемент]: { tip: 'kartinka', file: файл } } })
      if ('ошибки' in п) { try { unlinkSync(join(this.медиаПапка, файл)) } catch { /* нечего чистить */ } return п }
      return { ok: true, файл }
    } catch { return { ошибки: [слово('m.themes.neUdalosSkopirovatFayl')] } }
  }

  // Файл фона копируется в userData/themes/media: оригинал можно удалить, тема живёт сама. Имя — случайное, не из оригинала
  // (в имени файла чужого происхождения может быть что угодно). Размер: картинка до 40 МБ, видео до 300 МБ — выше уже не фон, а ошибка.
  async выбратьФон(): Promise<{ ok: true; файл: string; байт: number } | Ошибки | { отмена: true }> {
    const з = this.запись()
    if (!з) return { ошибки: [слово('m.themes.vstroennayaTemaNePravitsya')] }
    const ок = this.окно()
    const фильтры = [{ name: слово('sapp.kartinkaIliVideo'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm'] }]
    const р = ок ? await dialog.showOpenDialog(ок, { properties: ['openFile'], filters: фильтры }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: фильтры })
    const путь = р.filePaths[0]
    if (р.canceled || !путь) return { отмена: true }
    try {
      const расш = путь.split('.').pop()!.toLowerCase()
      if (!['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm'].includes(расш)) return { ошибки: [слово('m.themes.nuzhnaKartinkaJpgPng2')] }
      const байт = statSync(путь).size
      const видео = расш === 'mp4' || расш === 'webm'
      if (байт > (видео ? 300 : 40) * 1024 * 1024) return { ошибки: [слово('m.themes.faylSlishkomBolshoyMb', { p1: String(Math.round(байт / 1048576)) })] }
      mkdirSync(this.медиаПапка, { recursive: true })
      const файл = `bg-${randomBytes(6).toString('hex')}.${расш}`
      copyFileSync(путь, join(this.медиаПапка, файл))
      const п = this.править({ fonStranicy: { file: файл } })
      if ('ошибки' in п) { try { unlinkSync(join(this.медиаПапка, файл)) } catch { /* нечего чистить */ } return п }
      return { ok: true, файл, байт }
    } catch { return { ошибки: [слово('m.themes.neUdalosSkopirovatFayl')] } }
  }
  // Картинка для своего блока на стартовой: тоже копируется в media (до 10 МБ), имя случайное, префикс pic- — по нему чистим сирот
  async выбратьКартинку(): Promise<{ ok: true; файл: string } | Ошибки | { отмена: true }> {
    const ок = this.окно()
    const фильтры = [{ name: слово('sapp.kartinka'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
    const р = ок ? await dialog.showOpenDialog(ок, { properties: ['openFile'], filters: фильтры }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: фильтры })
    const путь = р.filePaths[0]
    if (р.canceled || !путь) return { отмена: true }
    try {
      const расш = путь.split('.').pop()!.toLowerCase()
      if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(расш)) return { ошибки: [слово('m.themes.nuzhnaKartinkaJpgPng')] }
      if (statSync(путь).size > 10 * 1024 * 1024) return { ошибки: [слово('m.themes.kartinkaBolshe10Mb')] }
      mkdirSync(this.медиаПапка, { recursive: true })
      const файл = `pic-${randomBytes(6).toString('hex')}.${расш}`
      copyFileSync(путь, join(this.медиаПапка, файл))
      return { ok: true, файл }
    } catch { return { ошибки: [слово('m.themes.neUdalosSkopirovatFayl')] } }
  }
  // Файлы pic-*, на которые не ссылается ни одна тема (в раскладке блоков), стираем: выбрал картинку и передумал — файл не копится на диске
  почиститьКартинки(): void {
    try {
      const используются = new Set<string>()
      for (const т of this.все()) for (const ф of this.файлыТемы(т)) используются.add(ф)
      for (const ф of readdirSync(this.медиаПапка)) if (ф.startsWith('pic-') && !используются.has(ф)) unlinkSync(join(this.медиаПапка, ф))
    } catch { /* папки ещё нет */ }
  }
  размерФона(файл: string): number { try { return statSync(join(this.медиаПапка, файл)).size } catch { return 0 } }

  // Файл удаляем, только когда на него не ссылается ни одна тема (копия темы ссылается на тот же файл)
  private убратьЕслиНикому(файл: string): void {
    if (this.все().some((т) => this.файлыТемы(т).has(файл))) return
    try { unlinkSync(join(this.медиаПапка, файл)) } catch { /* уже нет */ }
  }

  // Новая тема: с заводской или с текущей; пишется и выбирается сразу
  создать(имя: string, основа: 'zavod' | 'tekushchaya'): { ok: true; имя: string } | Ошибки {
    const база = основа === 'zavod' ? ЗАВОДСКАЯ : this.текущая()
    const и = this.свободноеИмя(имя.trim() || слово('m.themes.moyaTema'))
    const р = проверитьТему({ ...база, imya: и, avtor: 'Я', versiya: '1' })
    if ('ошибки' in р) return { ошибки: р.ошибки }
    writeFileSync(this.файлПо(р.тема.imya), JSON.stringify(р.тема, null, 2))
    this.перечитать()
    this.выбрать(р.тема.imya)
    return { ok: true, имя: р.тема.imya }
  }
  дублировать(): { ok: true; имя: string } | Ошибки { return this.создать(слово('m.themes.kopiya', { p1: String(this.текущая().imya) }), 'tekushchaya') }

  переименовать(имя: string): { ok: true; имя: string } | Ошибки {
    const з = this.запись()
    if (!з) return { ошибки: [слово('m.themes.vstroennuyuTemuPereimenovatNel')] }
    const н = имя.trim().slice(0, 40)
    if (!н) return { ошибки: [слово('m.themes.nuzhnoImya')] }
    if (н !== з.тема.imya && this.все().some((т) => т.imya === н)) return { ошибки: [слово('m.themes.temaUzheEst', { н: String(н) })] }
    const р = проверитьТему({ ...з.тема, imya: н })
    if ('ошибки' in р) return { ошибки: р.ошибки }
    const новыйФайл = this.файлПо(н)
    writeFileSync(новыйФайл, JSON.stringify(р.тема, null, 2))
    if (новыйФайл !== з.файл) try { unlinkSync(з.файл) } catch { /* уже нет */ }
    this.перечитать()
    this.выбрать(н)
    return { ok: true, имя: н }
  }

  удалить(): { ok: true } | Ошибки {
    const з = this.запись()
    if (!з) return { ошибки: [слово('m.themes.vstroennuyuTemuUdalitNelzya')] }
    try { unlinkSync(з.файл) } catch { /* файла уже нет */ }
    this.перечитать()
    for (const ф of this.файлыТемы(з.тема)) this.убратьЕслиНикому(ф)
    this.выбрать(ЗАВОДСКАЯ.imya)
    return { ok: true }
  }

  // К заводской: выбираем встроенную «Сталь». Свои темы и их файлы не трогаем
  сбросить(): void { this.выбрать(ЗАВОДСКАЯ.imya) }

  // Импорт: .silastheme (zip с theme.json и media/) или старый .json. Всё проверяется ДО записи на диск: тема — белым списком полей,
  // архив — составом (только theme.json и media/), сигнатурами и размерами (main/silastheme.ts). Ошибки — списком, понятным текстом.
  async импортировать(): Promise<{ ok: true; имя: string } | Ошибки | { отмена: true }> {
    const ок = this.окно()
    const фильтры = [{ name: слово('m.themes.temaSilas'), extensions: ['silastheme', 'json'] }]
    const р = ок ? await dialog.showOpenDialog(ок, { properties: ['openFile'], filters: фильтры }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: фильтры })
    const путь = р.filePaths[0]
    if (р.canceled || !путь) return { отмена: true }
    return this.импортироватьФайл(путь, this.вопросПроРасстановку.bind(this))
  }
  // Диалог «применить ещё и расстановку блоков?» — иначе человек молча потерял бы свою настроенную шапку
  private async вопросПроРасстановку(): Promise<boolean> {
    const ок = this.окно()
    const о = { type: 'question' as const, buttons: [слово('m.themes.primenitRasstanovku'), слово('m.themes.tolkoOformlenie')], defaultId: 1, cancelId: 1, title: слово('m.themes.importTemy'), message: слово('m.themes.vTemeEstRasstanovka'), detail: слово('m.themes.primenitEeTozheEsli') }
    return (ок ? await dialog.showMessageBox(ок, о) : await dialog.showMessageBox(о)).response === 0
  }
  // Отдельно от диалогов, чтобы проверять без окна. спросить — решение человека про расстановку.
  async импортироватьФайл(путь: string, спросить: () => Promise<boolean>): Promise<{ ok: true; имя: string } | Ошибки> {
    try {
      const размер = statSync(путь).size
      if (/\.silastheme$/i.test(путь)) {
        if (размер > 460 * 1048576) return { ошибки: [слово('m.themes.faylBolshe460Mb')] }
        let разобрано
        try { разобрано = проверитьСодержимое(распаковать(readFileSync(путь))) } catch (e) { return { ошибки: e instanceof ОшибкаФормата ? e.причины : [слово('m.themes.neUdalosProchitatArhiv')] } }
        return await this.принятьТему(разобрано.тема, разобрано.медиа, спросить)
      }
      if (размер > МАКС_РАЗМЕР) return { ошибки: [слово('m.themes.faylBolshe20Kb')] }
      let json: unknown
      try { json = JSON.parse(readFileSync(путь, 'utf8')) } catch { return { ошибки: [слово('m.themes.faylNeJson')] } }
      return await this.принятьТему(json, new Map(), спросить)
    } catch { return { ошибки: [слово('m.themes.neUdalosProchitatFayl')] } }
  }

  private async принятьТему(сырая: unknown, медиа: Map<string, Buffer>, спросить: () => Promise<boolean>): Promise<{ ok: true; имя: string } | Ошибки> {
    const п = проверитьТему(сырая)
    if ('ошибки' in п) return { ошибки: п.ошибки }
    if (ВСТРОЕННЫЕ.some((т) => т.imya === п.тема.imya)) return { ошибки: [слово('m.themes.imyaZanyatoVstroennoyTemoy', { imya: String(п.тема.imya) })] }
    const т: Тема = JSON.parse(JSON.stringify(п.тема))
    // Расстановка: не хочет — остаётся его текущая (она живёт в теме, а не в настройках, поэтому переносим её в новую тему явно)
    let расстановкаСвоя = false
    if (т.raskladka && !(await спросить())) {
      const тек = this.текущая().raskladka
      if (тек) { т.raskladka = копияВида(тек); расстановкаСвоя = true } else delete т.raskladka
    }
    // Медиа из архива копируем под НОВЫМИ именами (чужое имя в нашей папке — лишнее доверие и риск затереть свой файл). Ссылки переписываем.
    const новые = new Map<string, string>()
    const взять = (роль: string, старое: string, своё: boolean): string | null => {
      const ключ = роль + старое
      if (новые.has(ключ)) return новые.get(ключ)!
      if (своё) return existsSync(join(this.медиаПапка, старое)) ? старое : null // ссылка из его же текущей раскладки: файл уже у него
      const данные = медиа.get(старое)
      if (!данные) return null // архив ссылается на файл, которого в нём нет: ссылку убираем, а не оставляем висеть
      mkdirSync(this.медиаПапка, { recursive: true })
      const имя = `${роль}${randomBytes(6).toString('hex')}.${старое.split('.').pop()!.toLowerCase()}`
      writeFileSync(join(this.медиаПапка, имя), данные)
      новые.set(ключ, имя)
      return имя
    }
    if (т.fonStranicy) { const н = взять('bg-', т.fonStranicy.file, false); if (н) т.fonStranicy.file = н; else delete т.fonStranicy }
    if (т.poverkhnosti) for (const [э, в] of Object.entries(т.poverkhnosti) as Array<[ЭлементПоверхности, NonNullable<Тема['poverkhnosti']>[ЭлементПоверхности]]>) {
      if (!в || в.tip !== 'kartinka') continue
      const н = взять('sf-', в.file, false); if (н) в.file = н; else delete т.poverkhnosti[э]
    }
    if (т.raskladka) {
      const ост = [] as typeof т.raskladka.старт.svoi
      for (const б of т.raskladka.старт.svoi) {
        if (б.tip !== 'kartinka') { ост.push(б); continue }
        const н = взять('pic-', б.file, расстановкаСвоя); if (н) { б.file = н; ост.push(б) }
      }
      т.raskladka = { ...т.raskladka, старт: { ...т.raskladka.старт, svoi: ост, порядок: т.raskladka.старт.порядок.filter((x) => ост.some((б) => б.id === x) || !/^s[a-z0-9]{4,10}$/.test(x)) } }
    }
    const имя = this.свободноеИмя(т.imya)
    const финал = проверитьТему({ ...т, imya: имя })
    if ('ошибки' in финал) return { ошибки: финал.ошибки }
    writeFileSync(this.файлПо(имя), JSON.stringify(финал.тема, null, 2))
    this.перечитать()
    return { ok: true, имя }
  }

  // Экспорт: текущая тема + её медиа одним файлом .silastheme (zip). Раскладка шапки и стартовой едет внутри theme.json.
  собратьАрхив(т: Тема = this.текущая()): Buffer {
    const файлы: ФайлАрхива[] = [{ имя: 'theme.json', данные: Buffer.from(JSON.stringify(т, null, 2), 'utf8') }]
    for (const ф of this.файлыТемы(т)) { try { файлы.push({ имя: `media/${ф}`, данные: readFileSync(join(this.медиаПапка, ф)) }) } catch { /* файла нет: тема уедет без него */ } }
    return упаковать(файлы)
  }
  async экспортировать(): Promise<boolean> {
    const т = this.текущая(), ок = this.окно()
    const р = await dialog.showSaveDialog(ок ?? undefined as never, { defaultPath: `${т.imya}${РАСШИРЕНИЕ}`, filters: [{ name: слово('m.themes.temaSilas'), extensions: ['silastheme'] }] })
    if (р.canceled || !р.filePath) return false
    writeFileSync(р.filePath, this.собратьАрхив(т))
    return true
  }

  async открытьПапку(): Promise<void> { if (!existsSync(this.папка)) mkdirSync(this.папка, { recursive: true }); await shell.openPath(this.папка) }
}
