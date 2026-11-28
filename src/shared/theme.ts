import { СТАТИЧНЫЕ_ТОКЕНЫ } from './tokens'
// Контракт темы. Тема — это JSON и больше ничего: палитра токенов + название мотива фона + числа/цвета этого мотива.
// ПОЧЕМУ так жёстко: тема, умеющая позвать внешний ресурс (url(), @import, внешний шрифт), сливает факт запуска браузера и IP
// того, кто её поставил, — это дыра того сорта, от которого браузер приватности и продаётся. Поэтому проверка при ИМПОРТЕ
// (а не доверие к файлу): белый список полей, цвета строго #rgb/#rrggbb, числа с потолком, строки с длиной; всё остальное
// отвергается с объяснением. Никакого CSS-текста и JS в теме быть не может — там просто нет поля, куда их положить.

import { проверитьВид, type Вид } from './vid'

export type Мотив ='znaki' | 'galaktika' | 'net' | 'dozhd'
export const МОТИВЫ: Мотив[] = ['znaki', 'galaktika', 'net', 'dozhd']

// Ключи токенов: все — цвета. Всё остальное (прозрачности, градиенты, свечение) строится из них кодом, а не лежит в теме.
export const КЛЮЧИ_ТОКЕНОВ = [
  'fon', 'panel', 'panelNiz', 'tekst', 'steel', 'steelHi', 'hromTemny', 'hromSredny', 'hromSvetly', 'svechenie', 'kromka', 'opasnost',
  'p1', 'p2', 'p3', 'p4', 'p5', 'p6',
] as const
export type КлючТокена = (typeof КЛЮЧИ_ТОКЕНОВ)[number]
// Необязательные токены (старые темы без них остаются валидными): значение по умолчанию подставляется при применении
export const НЕОБЯЗАТЕЛЬНЫЕ_ТОКЕНЫ = { uspeh: '#4ee08a', vnimanie: '#e0c24e', steklo: '' } as const // steklo '' — цвет стекла = цвет текста
export type КлючНеобязательного = keyof typeof НЕОБЯЗАТЕЛЬНЫЕ_ТОКЕНЫ

// Параметры формы, движения и прокрутки. Все необязательные: нет поля — заводское значение.
export interface Параметры {
  radius: number // 0 (острые) … 1 (круглые); заводское 0.5
  stekloProzr: number // прозрачность заливки стекла, 0.02…0.2
  skorostAnim: number // множитель скорости анимаций 0.5…1.5
  bezDvizheniya: boolean // отключить движение
  polzunok: 'tonkiy' | 'obychnyy'
  polzunokVsegda: boolean // ползунок прокрутки всегда виден (иначе исчезает в покое)
  shriftZag: 'unbounded' | 'onest' | 'mono' // шрифт заголовков — только из встроенных в приложение (внешних шрифтов не бывает)
  shriftTekst: 'onest' | 'unbounded' | 'mono'
  razmerTeksta: 's' | 'm' | 'l' // базовый размер текста страниц Silas (настройки, стартовая); шапка не масштабируется
  bukvZag: number // межбуквенное расстояние заголовков, em
  kromka: 'tonkaya' | 'obychnaya' | 'tolstaya' // толщина кромок карточек, полей и панелей
  ikony: 'tonkie' | 'obychnye' // толщина линии иконок
  tochkiMotiva: 'beliy' | 'akcent' // цвет точек/знаков мотива: нейтральный или по акценту темы
}
export const ПАРАМЕТРЫ_ЗАВОДСКИЕ: Параметры = { radius: 0.5, stekloProzr: 0.055, skorostAnim: 1, bezDvizheniya: false, polzunok: 'tonkiy', polzunokVsegda: false, shriftZag: 'unbounded', shriftTekst: 'onest', razmerTeksta: 'm', bukvZag: -0.03, kromka: 'obychnaya', ikony: 'obychnye', tochkiMotiva: 'beliy' }
const ПРАВИЛА_ПАРАМЕТРОВ: Record<keyof Параметры, Правило | { t: 'perech'; из: string[] }> = {
  radius: { t: 'chislo', min: 0, max: 1 }, stekloProzr: { t: 'chislo', min: 0.02, max: 0.2 }, skorostAnim: { t: 'chislo', min: 0.5, max: 1.5 },
  bezDvizheniya: { t: 'bool' }, polzunok: { t: 'perech', из: ['tonkiy', 'obychnyy'] }, polzunokVsegda: { t: 'bool' },
  shriftZag: { t: 'perech', из: ['unbounded', 'onest', 'mono'] }, shriftTekst: { t: 'perech', из: ['onest', 'unbounded', 'mono'] }, razmerTeksta: { t: 'perech', из: ['s', 'm', 'l'] },
  bukvZag: { t: 'chislo', min: -0.06, max: 0.1 }, kromka: { t: 'perech', из: ['tonkaya', 'obychnaya', 'tolstaya'] }, ikony: { t: 'perech', из: ['tonkie', 'obychnye'] },
  tochkiMotiva: { t: 'perech', из: ['beliy', 'akcent'] },
}
const ШРИФТЫ = { unbounded: "'Unbounded', system-ui, 'Segoe UI', sans-serif", onest: "'Onest', system-ui, 'Segoe UI', sans-serif", mono: "'JetBrains Mono', ui-monospace, Consolas, monospace" }
const ТОЛЩИНА_КРОМКИ = { tonkaya: '1px', obychnaya: '1px', tolstaya: '2px' }

// Фон страницы из файла: картинка или видео, лежит в userData/themes/media. В теме — только ИМЯ файла по строгому шаблону
// (без путей, схем и слэшей): сетевой адрес сюда положить нельзя, а фон по сети выдал бы IP того, кто поставил тему.
export interface ФонСтраницы {
  file: string
  rezhim: 'cover' | 'contain' | 'plitka' // плитка — только для картинок
  x: number // положение по горизонтали, 0…100 %
  y: number
  zatemnenie: number // 0…80 %, заводское 35: на пёстрой картинке текст иначе не читается
  razmytie: number // 0…20 px
}
export const ФОН_ЗАВОДСКОЙ: Omit<ФонСтраницы, 'file'> = { rezhim: 'cover', x: 50, y: 50, zatemnenie: 35, razmytie: 0 }
export const ИМЯ_ФАЙЛА_ФОНА = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif|mp4|webm)$/i
export const ЭТО_ВИДЕО = (файл: string): boolean => /\.(mp4|webm)$/i.test(файл)

// Поверхность элемента: чем залит и что видно сквозь него. «Окно в фон» — низкая прозрачность + размытие: сквозь карточку видно общий
// фон страницы (мотив, картинка, видео) без отдельного видеослоя на карточку — по ресурсам это ничего не стоит.
// Только данные (цвета #rrggbb и числа): картинки и видео у карточек и панелей нет намеренно, восемь видеослоёв положат машину.
// matovaya — для элементов, под которыми нет пикселей страницы (окна поверх вкладки, шапка): прозрачность + лёгкое затемнение + шум.
// kartinka — один файл из userData/themes/media (sf-*), дальше обычный background-image: на ресурсы не влияет, сколько бы карточек ни было.
export const ТИПЫ_ПОВЕРХНОСТИ = ['splosh', 'gradient', 'metallik', 'steklo', 'okno', 'matovaya', 'kartinka'] as const
export type ТипПоверхности = (typeof ТИПЫ_ПОВЕРХНОСТИ)[number]
export const ЭЛЕМЕНТЫ_ПОВЕРХНОСТИ = ['karta', 'poisk', 'panel', 'knopka', 'shapka'] as const
export type ЭлементПоверхности = (typeof ЭЛЕМЕНТЫ_ПОВЕРХНОСТИ)[number]
// Размытие подложки возможно только там, где под элементом лежат пиксели той же страницы (стартовая). Окна настроек/профиля/менеджера —
// отдельный слой поверх вкладки, шапка — отдельное окно: страницы под собой они не видят, и снимок страницы не подделываем (устаревает, жрёт память).
export const РАЗМЫТИЕ_ПОДЛОЖКИ: readonly ЭлементПоверхности[] = ['karta', 'poisk']
export interface Поверхность { tip: ТипПоверхности; cvet: string; cvet2: string; ugol: number; prozr: number; razmytie: number; file: string; rezhim: 'cover' | 'contain' | 'plitka'; x: number; y: number; zatem: number }
export const ПОВЕРХНОСТЬ_ЗАВОДСКАЯ: Поверхность = { tip: 'steklo', cvet: '#ffffff', cvet2: '#8e8e96', ugol: 135, prozr: 0.08, razmytie: 12, file: '', rezhim: 'cover', x: 50, y: 50, zatem: 0 }
export const ПРОЗР_ПО_ТИПУ: Record<ТипПоверхности, number> = { splosh: 1, gradient: 0.9, metallik: 0.5, steklo: 0.08, okno: 0.04, matovaya: 0.6, kartinka: 1 }
export const ЗАТЕМ_ПО_ТИПУ: Record<ТипПоверхности, number> = { splosh: 0, gradient: 0, metallik: 0, steklo: 0, okno: 0, matovaya: 0.2, kartinka: 0.35 }
export const ФАЙЛ_КАРТИНКИ_ТЕМЫ = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif)$/i

// Точечные цвета: локальное переопределение токена для ОДНОГО элемента (цвет текста, фон, кромка, свечение). Живёт в теме;
// у изменённого в редакторе есть «вернуть к общему». Только #rgb/#rrggbb и белый список элементов — правила CSS из этого строит наш код.
export const ЭЛЕМЕНТЫ_ТОЧЕЧНЫЕ = ['shapka', 'znak', 'nav', 'adres', 'shield', 'chip', 'nadpis', 'poisk', 'karta', 'panel', 'knopka'] as const
export type ЭлементТочечный = (typeof ЭЛЕМЕНТЫ_ТОЧЕЧНЫЕ)[number]
export const КЛЮЧИ_ТОЧЕЧНЫЕ = ['tekst', 'fon', 'kromka', 'svechenie'] as const
export type КлючТочечный = (typeof КЛЮЧИ_ТОЧЕЧНЫЕ)[number]
export type Точечные = Partial<Record<ЭлементТочечный, Partial<Record<КлючТочечный, string>>>>

export interface Тема {
  imya: string
  avtor: string
  versiya: string
  tokeny: Record<КлючТокена, string> & Partial<Record<КлючНеобязательного, string>>
  parametry?: Partial<Параметры>
  motiv: Мотив
  nastrojkiMotiva: Record<string, number | string | boolean>
  fonStranicy?: ФонСтраницы
  poverkhnosti?: Partial<Record<ЭлементПоверхности, Поверхность>>
  tochechnye?: Точечные
  raskladka?: Вид // расстановка блоков шапки и стартовой — часть темы (раньше жила в settings.json)
}

// Настройки мотивов: тип, границы. Любое поле вне этой таблицы — ошибка импорта.
type Правило = { t: 'chislo'; min: number; max: number; целое?: boolean } | { t: 'cvet' } | { t: 'bool' }
export const НАСТРОЙКИ_МОТИВОВ: Record<Мотив, Record<string, Правило>> = {
  znaki: { znakov: { t: 'chislo', min: 30, max: 180, целое: true }, minimum: { t: 'chislo', min: 30, max: 180, целое: true } },
  galaktika: {
    tochek: { t: 'chislo', min: 100, max: 1200, целое: true }, // потолок 1200 на этой машине
    rukavov: { t: 'chislo', min: 2, max: 5, целое: true },
    skorost: { t: 'chislo', min: 0, max: 0.1 }, // рад/с
    parallaks: { t: 'chislo', min: 0, max: 1 },
    svechenie: { t: 'chislo', min: 0.2, max: 2 },
    svyazi: { t: 'bool' },
    yadro: { t: 'cvet' },
  },
  net: { setka: { t: 'bool' }, ton: { t: 'cvet' } },
  dozhd: { plotnost: { t: 'chislo', min: 0.15, max: 1 }, skorost: { t: 'chislo', min: 0.2, max: 2 }, yarkost: { t: 'chislo', min: 0.2, max: 1.5 } }, // «Терминал»: доля колонок, множитель скорости, яркость
}

const ЦВЕТ = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
// Любой намёк на внешний ресурс или код в строках темы — отказ (url(), @import, javascript:, теги, экранирование)
const ЗАПРЕТ = /url\s*\(|@import|javascript:|expression\s*\(|<|>|\\|\/\*|data:|https?:|\/\//i

export type РезультатПроверки = { тема: Тема } | { ошибки: string[] }

const ВЕРХ = ['imya', 'avtor', 'versiya', 'tokeny', 'motiv', 'nastrojkiMotiva', 'parametry', 'fonStranicy', 'poverkhnosti', 'tochechnye', 'raskladka']

export function проверитьТему(сырое: unknown): РезультатПроверки {
  const о: string[] = []
  if (!сырое || typeof сырое !== 'object' || Array.isArray(сырое)) return { ошибки: ['Тема должна быть JSON-объектом'] }
  const т = сырое as Record<string, unknown>
  for (const к of Object.keys(т)) if (!ВЕРХ.includes(к)) о.push(`Поле «${к}» не из списка (разрешены: ${ВЕРХ.join(', ')})`)

  const строка = (имя: string, макс: number, обяз: boolean, шаблон?: RegExp): string => {
    const в = т[имя]
    if (в === undefined) { if (обяз) о.push(`Нет поля «${имя}»`); return '' }
    if (typeof в !== 'string') { о.push(`«${имя}» должно быть строкой`); return '' }
    if (в.length > макс) { о.push(`«${имя}» длиннее ${макс} символов`); return '' }
    if (обяз && !в.trim()) { о.push(`«${имя}» пустое`); return '' }
    if (ЗАПРЕТ.test(в) || /[\u0000-\u001f]/.test(в)) { о.push(`«${имя}»: запрещённое содержимое (url(), ссылки, теги, управляющие символы)`); return '' }
    if (шаблон && в && !шаблон.test(в)) { о.push(`«${имя}» в неверном формате`); return '' }
    return в.trim()
  }
  const imya = строка('imya', 40, true), avtor = строка('avtor', 40, false), versiya = строка('versiya', 16, false, /^[0-9A-Za-z.+-]*$/)

  const токены: Partial<Record<КлючТокена, string>> = {}
  const тк = т.tokeny
  if (!тк || typeof тк !== 'object' || Array.isArray(тк)) o_push(о, 'Нет объекта «tokeny»')
  else {
    const ввод = тк as Record<string, unknown>
    const разрешены = [...КЛЮЧИ_ТОКЕНОВ, ...Object.keys(НЕОБЯЗАТЕЛЬНЫЕ_ТОКЕНЫ)] as string[]
    for (const к of Object.keys(ввод)) if (!разрешены.includes(к)) о.push(`tokeny.${к}: такого токена нет (разрешены: ${разрешены.join(', ')})`)
    for (const к of [...КЛЮЧИ_ТОКЕНОВ, ...(Object.keys(НЕОБЯЗАТЕЛЬНЫЕ_ТОКЕНЫ) as КлючНеобязательного[])]) {
      const в = ввод[к]
      if (в === undefined) { if (!(к in НЕОБЯЗАТЕЛЬНЫЕ_ТОКЕНЫ)) о.push(`tokeny.${к}: нет значения`); continue }
      if (typeof в !== 'string' || !ЦВЕТ.test(в)) о.push(`tokeny.${к}: цвет должен быть #rgb или #rrggbb (получено: ${typeof в === 'string' ? в.slice(0, 30) : typeof в})`)
      else (токены as Record<string, string>)[к] = нормальныйЦвет(в)
    }
  }

  const motiv = т.motiv
  let мотив: Мотив = 'net'
  if (typeof motiv !== 'string' || !(МОТИВЫ as string[]).includes(motiv)) о.push(`motiv: должен быть один из ${МОТИВЫ.join(', ')}`)
  else мотив = motiv as Мотив

  const настр: Record<string, number | string | boolean> = {}
  const нм = т.nastrojkiMotiva
  if (нм !== undefined) {
    if (!нм || typeof нм !== 'object' || Array.isArray(нм)) о.push('nastrojkiMotiva должно быть объектом')
    else {
      const правила = НАСТРОЙКИ_МОТИВОВ[мотив]
      for (const [к, в] of Object.entries(нм as Record<string, unknown>)) {
        const п = правила[к]
        if (!п) { о.push(`nastrojkiMotiva.${к}: такой настройки у мотива «${мотив}» нет (есть: ${Object.keys(правила).join(', ')})`); continue }
        if (п.t === 'chislo') {
          if (typeof в !== 'number' || !Number.isFinite(в) || в < п.min || в > п.max || (п.целое && !Number.isInteger(в))) о.push(`nastrojkiMotiva.${к}: ${п.целое ? 'целое ' : ''}число от ${п.min} до ${п.max}`)
          else настр[к] = в
        } else if (п.t === 'bool') {
          if (typeof в !== 'boolean') о.push(`nastrojkiMotiva.${к}: true или false`); else настр[к] = в
        } else if (typeof в !== 'string' || !ЦВЕТ.test(в)) о.push(`nastrojkiMotiva.${к}: цвет #rgb или #rrggbb`)
        else настр[к] = нормальныйЦвет(в)
      }
    }
  }
  // Параметры формы/движения/прокрутки: белый список, границы
  const парам: Partial<Параметры> = {}
  const пр = т.parametry
  if (пр !== undefined) {
    if (!пр || typeof пр !== 'object' || Array.isArray(пр)) о.push('parametry должно быть объектом')
    else for (const [к, в] of Object.entries(пр as Record<string, unknown>)) {
      const п = (ПРАВИЛА_ПАРАМЕТРОВ as Record<string, Правило | { t: 'perech'; из: string[] } | undefined>)[к]
      if (!п) { о.push(`parametry.${к}: такого параметра нет (есть: ${Object.keys(ПРАВИЛА_ПАРАМЕТРОВ).join(', ')})`); continue }
      if (п.t === 'chislo') { if (typeof в !== 'number' || !Number.isFinite(в) || в < п.min || в > п.max) о.push(`parametry.${к}: число от ${п.min} до ${п.max}`); else (парам as Record<string, unknown>)[к] = в }
      else if (п.t === 'bool') { if (typeof в !== 'boolean') о.push(`parametry.${к}: true или false`); else (парам as Record<string, unknown>)[к] = в }
      else if (п.t === 'perech') { if (typeof в !== 'string' || !п.из.includes(в)) о.push(`parametry.${к}: одно из ${п.из.join(', ')}`); else (парам as Record<string, unknown>)[к] = в }
    }
  }
  // Фон страницы: имя файла строго по шаблону, остальное — числа с границами, режим из списка
  let фон: ФонСтраницы | undefined
  const фв = т.fonStranicy
  if (фв !== undefined) {
    if (!фв || typeof фв !== 'object' || Array.isArray(фв)) о.push('fonStranicy должно быть объектом')
    else {
      const ф = фв as Record<string, unknown>
      for (const к of Object.keys(ф)) if (!['file', 'rezhim', 'x', 'y', 'zatemnenie', 'razmytie'].includes(к)) о.push(`fonStranicy.${к}: такого поля нет`)
      const чис = (к: string, мин: number, макс: number): number => {
        const в = ф[к]
        if (в === undefined) return (ФОН_ЗАВОДСКОЙ as Record<string, number | string>)[к] as number
        if (typeof в !== 'number' || !Number.isFinite(в) || в < мин || в > макс) { о.push(`fonStranicy.${к}: число от ${мин} до ${макс}`); return мин }
        return в
      }
      if (typeof ф.file !== 'string' || !ИМЯ_ФАЙЛА_ФОНА.test(ф.file)) о.push('fonStranicy.file: только имя файла из папки медиа (буквы, цифры, _ и -; jpg, png, webp, gif, mp4, webm) — путей и ссылок быть не может')
      const р = ф.rezhim === undefined ? ФОН_ЗАВОДСКОЙ.rezhim : ф.rezhim
      if (р !== 'cover' && р !== 'contain' && р !== 'plitka') о.push('fonStranicy.rezhim: cover, contain или plitka')
      const x = чис('x', 0, 100), y = чис('y', 0, 100), зат = чис('zatemnenie', 0, 80), раз = чис('razmytie', 0, 20)
      if (typeof ф.file === 'string' && ИМЯ_ФАЙЛА_ФОНА.test(ф.file) && (р === 'cover' || р === 'contain' || р === 'plitka')) {
        фон = { file: ф.file, rezhim: ЭТО_ВИДЕО(ф.file) && р === 'plitka' ? 'cover' : р, x, y, zatemnenie: зат, razmytie: раз }
      }
    }
  }
  // Поверхности: белый список элементов и типов, цвета #rgb/#rrggbb, числа с границами
  const повер: Partial<Record<ЭлементПоверхности, Поверхность>> = {}
  const пв = т.poverkhnosti
  if (пв !== undefined) {
    if (!пв || typeof пв !== 'object' || Array.isArray(пв)) о.push('poverkhnosti должно быть объектом')
    else for (const [э, знач] of Object.entries(пв as Record<string, unknown>)) {
      if (!(ЭЛЕМЕНТЫ_ПОВЕРХНОСТИ as readonly string[]).includes(э)) { о.push(`poverkhnosti.${э}: такого элемента нет (есть: ${ЭЛЕМЕНТЫ_ПОВЕРХНОСТИ.join(', ')})`); continue }
      if (!знач || typeof знач !== 'object' || Array.isArray(знач)) { о.push(`poverkhnosti.${э}: должно быть объектом`); continue }
      const з = знач as Record<string, unknown>, ош0 = о.length
      for (const к of Object.keys(з)) if (!['tip', 'cvet', 'cvet2', 'ugol', 'prozr', 'razmytie', 'file', 'rezhim', 'x', 'y', 'zatem'].includes(к)) о.push(`poverkhnosti.${э}.${к}: такого поля нет`)
      const tip = з.tip
      if (typeof tip !== 'string' || !(ТИПЫ_ПОВЕРХНОСТИ as readonly string[]).includes(tip)) o_push(о, `poverkhnosti.${э}.tip: один из ${ТИПЫ_ПОВЕРХНОСТИ.join(', ')}`)
      const цв = (к: 'cvet' | 'cvet2'): string => {
        const в = з[к]
        if (в === undefined) return ПОВЕРХНОСТЬ_ЗАВОДСКАЯ[к]
        if (typeof в !== 'string' || !ЦВЕТ.test(в)) { о.push(`poverkhnosti.${э}.${к}: цвет #rgb или #rrggbb`); return ПОВЕРХНОСТЬ_ЗАВОДСКАЯ[к] }
        return нормальныйЦвет(в)
      }
      const чс = (к: 'ugol' | 'prozr' | 'razmytie' | 'x' | 'y' | 'zatem', мин: number, макс: number, зав: number): number => {
        const в = з[к]
        if (в === undefined) return зав
        if (typeof в !== 'number' || !Number.isFinite(в) || в < мин || в > макс) { о.push(`poverkhnosti.${э}.${к}: число от ${мин} до ${макс}`); return зав }
        return в
      }
      const c1 = цв('cvet'), c2 = цв('cvet2'), у = чс('ugol', 0, 360, 135)
      const тип = (ТИПЫ_ПОВЕРХНОСТИ as readonly string[]).includes(tip as string) ? (tip as ТипПоверхности) : 'steklo'
      const пр = чс('prozr', 0.02, 1, ПРОЗР_ПО_ТИПУ[тип]), рз = чс('razmytie', 0, 30, ПОВЕРХНОСТЬ_ЗАВОДСКАЯ.razmytie)
      const фx = чс('x', 0, 100, 50), фy = чс('y', 0, 100, 50), зт = чс('zatem', 0, 0.8, ЗАТЕМ_ПО_ТИПУ[тип])
      const рж = з.rezhim === undefined ? 'cover' : з.rezhim
      if (рж !== 'cover' && рж !== 'contain' && рж !== 'plitka') о.push(`poverkhnosti.${э}.rezhim: cover, contain или plitka`)
      // файл — только имя из папки медиа по строгому шаблону (ссылок и путей быть не может); для картинки обязателен
      const ф = з.file === undefined ? '' : з.file
      if (typeof ф !== 'string' || (ф !== '' && !ФАЙЛ_КАРТИНКИ_ТЕМЫ.test(ф))) о.push(`poverkhnosti.${э}.file: только имя картинки из папки медиа (jpg, png, webp, gif), без путей и ссылок`)
      else if (тип === 'kartinka' && !ф) о.push(`poverkhnosti.${э}: для типа kartinka нужен file`)
      if (о.length === ош0) повер[э as ЭлементПоверхности] = { tip: тип, cvet: c1, cvet2: c2, ugol: у, prozr: пр, razmytie: рз, file: тип === 'kartinka' ? (ф as string) : '', rezhim: рж as Поверхность['rezhim'], x: фx, y: фy, zatem: зт }
    }
  }
  // Точечные цвета: только известные элементы и ключи, значения — цвета
  const точ: Точечные = {}
  const тч = т.tochechnye
  if (тч !== undefined) {
    if (!тч || typeof тч !== 'object' || Array.isArray(тч)) о.push('tochechnye должно быть объектом')
    else for (const [э, знач] of Object.entries(тч as Record<string, unknown>)) {
      if (!(ЭЛЕМЕНТЫ_ТОЧЕЧНЫЕ as readonly string[]).includes(э)) { о.push(`tochechnye.${э}: такого элемента нет (есть: ${ЭЛЕМЕНТЫ_ТОЧЕЧНЫЕ.join(', ')})`); continue }
      if (!знач || typeof знач !== 'object' || Array.isArray(знач)) { о.push(`tochechnye.${э}: должно быть объектом`); continue }
      const один: Partial<Record<КлючТочечный, string>> = {}
      for (const [к, в] of Object.entries(знач as Record<string, unknown>)) {
        if (!(КЛЮЧИ_ТОЧЕЧНЫЕ as readonly string[]).includes(к)) o_push(о, `tochechnye.${э}.${к}: такого цвета нет (есть: ${КЛЮЧИ_ТОЧЕЧНЫЕ.join(', ')})`)
        else if (typeof в !== 'string' || !ЦВЕТ.test(в)) o_push(о, `tochechnye.${э}.${к}: цвет #rgb или #rrggbb`)
        else one_set(один, к as КлючТочечный, нормальныйЦвет(в))
      }
      if (Object.keys(один).length) точ[э as ЭлементТочечный] = один
    }
  }
  // Раскладка: проходит ту же проверку, что и при чтении из настроек (числа с границами, имена файлов по шаблону, тексты ≤ 400 символов)
  let раскладка: Вид | undefined
  if (т.raskladka !== undefined) {
    if (!т.raskladka || typeof т.raskladka !== 'object' || Array.isArray(т.raskladka)) o_push(о, 'raskladka должно быть объектом')
    else раскладка = проверитьВид(т.raskladka)
  }
  if (о.length) return { ошибки: о }
  return { тема: { imya, avtor, versiya, tokeny: токены as Тема['tokeny'], ...(Object.keys(парам).length ? { parametry: парам } : {}), motiv: мотив, nastrojkiMotiva: настр, ...(фон ? { fonStranicy: фон } : {}), ...(Object.keys(повер).length ? { poverkhnosti: повер } : {}), ...(Object.keys(точ).length ? { tochechnye: точ } : {}), ...(раскладка ? { raskladka: раскладка } : {}) } }
}
const o_push = (о: string[], с: string) => { о.push(с) }
const one_set = (о: Partial<Record<КлючТочечный, string>>, к: КлючТочечный, в: string) => { о[к] = в }

// #abc → #aabbcc, нижний регистр: дальше с цветом работают единообразно
export const нормальныйЦвет = (с: string): string => {
  const х = с.toLowerCase()
  return х.length === 4 ? '#' + х[1] + х[1] + х[2] + х[2] + х[3] + х[3] : х
}
const rgba = (hex: string, а: number): string => {
  const н = нормальныйЦвет(hex)
  return `rgba(${parseInt(н.slice(1, 3), 16)}, ${parseInt(н.slice(3, 5), 16)}, ${parseInt(н.slice(5, 7), 16)}, ${а})`
}

// Поверхности → переменные --pv-<элемент>-bg / -blur. Не заданные не выдаём: CSS берёт заводское значение через var(--pv-…, запас).
// Металлик строится из хром-токенов темы с прозрачностью, а не лежит в теме готовым градиентом.
// Шум для «матовости»: статичная SVG-текстура (fractalNoise) из нашего кода, не из темы; рисуется один раз и тайлится
const ШУМ = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .07 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`
const затемнение = (з: number) => `linear-gradient(rgba(0,0,0,${з}), rgba(0,0,0,${з}))`

// база — file:// URL папки медиа (её знает только main; страница получает её через прелоад). Без базы картиночные поверхности пропускаются.
function переменныеПоверхностей(т: Тема, база = '', подмены: Record<string, string> = {}): Record<string, string> {
  const р: Record<string, string> = {}
  for (const [э, п] of Object.entries(т.poverkhnosti ?? {}) as Array<[ЭлементПоверхности, Поверхность]>) {
    const к = т.tokeny, а = п.prozr
    let фон: string
    if (п.tip === 'kartinka') {
      if (!база || !п.file) continue
      const размер = п.rezhim === 'plitka' ? 'auto' : п.rezhim, повтор = п.rezhim === 'plitka' ? 'repeat' : 'no-repeat'
      фон = `${затемнение(п.zatem)}, url("${подмены[э] ?? база + п.file}") ${п.x}% ${п.y}% / ${размер} ${повтор}`
    } else if (п.tip === 'matovaya') фон = `${затемнение(п.zatem)}, ${ШУМ}, ${rgba(п.cvet, а)}`
    else if (п.tip === 'splosh') фон = нормальныйЦвет(п.cvet)
    else if (п.tip === 'gradient') фон = `linear-gradient(${п.ugol}deg, ${rgba(п.cvet, а)}, ${rgba(п.cvet2, а)})`
    else if (п.tip === 'metallik') фон = `linear-gradient(${п.ugol}deg, ${rgba(к.hromTemny, а)} 0%, ${rgba(к.steelHi, а)} 30%, ${rgba(к.hromSvetly, а)} 50%, ${rgba(к.steel, а)} 70%, ${rgba(к.hromSredny, а)} 100%)`
    else фон = rgba(п.cvet, а) // steklo и okno
    р[`--pv-${э}-bg`] = фон
    // размытие подложки — только там, где есть что размывать (см. РАЗМЫТИЕ_ПОДЛОЖКИ); у остальных ползунка нет и переменной тоже
    if ((п.tip === 'steklo' || п.tip === 'okno') && РАЗМЫТИЕ_ПОДЛОЖКИ.includes(э)) р[`--pv-${э}-blur`] = `blur(${п.razmytie}px)`
  }
  return р
}

// Токены темы → значения CSS-переменных на :root. Всё, что не цвет напрямую (стекло, линии, градиент хрома, свечение, кольцо),
// строится здесь из цветов темы, чтобы файл темы оставался голыми данными.
export function переменныеТемы(т: Тема, медиаБаза = '', подмены: Record<string, string> = {}): Record<string, string> {
  const к = т.tokeny, п = { ...ПАРАМЕТРЫ_ЗАВОДСКИЕ, ...(т.parametry ?? {}) }
  const стекло = к.steklo || к.tekst
  const м = п.radius * 2 // 0.5 → ×1 (заводское), 0 → острые, 1 → ×2
  // «уменьшить движение» в системе сильнее настройки темы: inline-переменная перебила бы медиа-запрос, поэтому проверяем здесь
  const тихо = п.bezDvizheniya || (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const мс = (базa: number) => (тихо ? '0ms' : Math.round(базa / п.skorostAnim) + 'ms')
  return {
    ...СТАТИЧНЫЕ_ТОКЕНЫ, '--r-xs': Math.round(4 * м) + 'px', '--r-sm': Math.round(8 * м) + 'px', '--r': Math.round(12 * м) + 'px', '--r-lg': Math.round(18 * м) + 'px',
    '--t-tap': мс(120), '--t': мс(200), '--t-panel': мс(320),
    ...переменныеПоверхностей(т, медиаБаза, подмены),
    '--font-h': ШРИФТЫ[п.shriftZag], '--font': ШРИФТЫ[п.shriftTekst], '--ls-h': п.bukvZag + 'em', '--bw': ТОЛЩИНА_КРОМКИ[п.kromka],
    '--sb-w': п.polzunok === 'obychnyy' ? '9px' : '5px', '--sb-always': п.polzunokVsegda ? '1' : '0',
    '--ok': к.uspeh || НЕОБЯЗАТЕЛЬНЫЕ_ТОКЕНЫ.uspeh, '--warn': к.vnimanie || НЕОБЯЗАТЕЛЬНЫЕ_ТОКЕНЫ.vnimanie,
    '--bg': к.fon, '--bg-raised': к.panel, '--bg-sunken': к.panelNiz, '--raised': к.panel, '--sunken': к.panelNiz,
    '--text': к.tekst, '--dim': rgba(к.tekst, 0.62), '--dim-2': rgba(к.tekst, 0.52),
    '--glass': rgba(стекло, п.stekloProzr), '--glass-hi': rgba(стекло, Math.min(0.4, п.stekloProzr * 1.8)), '--line': rgba(к.tekst, 0.09), '--line-hi': rgba(к.tekst, 0.16),
    '--steel': к.steel, '--steel-hi': к.steelHi,
    '--chrome': `linear-gradient(135deg, ${к.hromTemny} 0%, ${к.steelHi} 26%, ${к.hromSvetly} 44%, ${к.steel} 58%, ${к.hromSredny} 76%, ${к.hromTemny} 100%)`,
    '--glow': `radial-gradient(closest-side, ${rgba(к.svechenie, 0.13)}, ${rgba(к.svechenie, 0.04)} 60%, transparent)`,
    '--ring': rgba(к.kromka, 0.5), '--ring-soft': rgba(к.kromka, 0.12),
    '--on-chrome': к.fon, // текст на хромированной кнопке — цвет фона темы
    '--danger': к.opasnost,
    '--p-1': к.p1, '--p-2': к.p2, '--p-3': к.p3, '--p-4': к.p4, '--p-5': к.p5, '--p-6': к.p6,
  }
}

// ---- встроенные темы (тоже данные, прошедшие ту же проверку) ----
export const СТАЛЬ: Тема = {
  imya: 'Сталь', avtor: 'Silas', versiya: '1.0',
  tokeny: {
    fon: '#000000', panel: '#07070b', panelNiz: '#0b0b11', tekst: '#f2f2f5', steel: '#8e8e96', steelHi: '#c9c9d2',
    hromTemny: '#5c5c66', hromSredny: '#d7d7de', hromSvetly: '#ffffff', svechenie: '#ffffff', kromka: '#ffffff', opasnost: '#d8565f',
    p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b',
  },
  motiv: 'znaki', nastrojkiMotiva: { znakov: 180, minimum: 90 },
}
export const ГАЛАКТИКА: Тема = {
  imya: 'Галактика', avtor: 'Silas', versiya: '1.0',
  tokeny: {
    fon: '#02030a', panel: '#070918', panelNiz: '#0b0e22', tekst: '#eef1ff', steel: '#8a93c0', steelHi: '#c6cdf0',
    hromTemny: '#4a5388', hromSredny: '#c3cbf2', hromSvetly: '#f4f6ff', svechenie: '#7c9bff', kromka: '#a9bbff', opasnost: '#e0607a',
    p1: '#5ab0ff', p2: '#3be0b4', p3: '#ffb24d', p4: '#ff6fa0', p5: '#b78cff', p6: '#f0dc5a',
  },
  motiv: 'galaktika', nastrojkiMotiva: { tochek: 1200, rukavov: 3, skorost: 0.015, parallaks: 0.5, svechenie: 1, svyazi: true, yadro: '#ffffff' },
}
// «Терминал»: почти чёрный фон и ОДИН ядовитый акцент — зелёный (#39ff7a), которого держимся везде: кромки, свечение, символы мотива. Метки профилей 
// p1…p6 остаются прежними (они единственное, что обязано отличаться цветом). Шрифт — встроенный моноширинный JetBrains Mono, не файл из темы.
export const ТЕРМИНАЛ: Тема = {
  imya: 'Терминал', avtor: 'Silas', versiya: '1.0',
  tokeny: {
    fon: '#020403', panel: '#050906', panelNiz: '#07100a', tekst: '#c9f5d6', steel: '#4f9a69', steelHi: '#7dffa5',
    hromTemny: '#1c5a34', hromSredny: '#5fe58d', hromSvetly: '#b8ffd0', svechenie: '#39ff7a', kromka: '#39ff7a', opasnost: '#ff4d5e',
    p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b',
  },
  // Размер текста на ступень меньше обычного: JetBrains Mono заметно шире Onest при том же кегле, и в коробках,
  // рассчитанных под Onest (кнопки, строки настроек, карточки), подписи начинают упираться в края и переноситься.
  parametry: { shriftZag: 'mono', shriftTekst: 'mono', razmerTeksta: 's', radius: 0.12, kromka: 'tonkaya', stekloProzr: 0.04, bukvZag: 0, tochkiMotiva: 'akcent' },
  motiv: 'dozhd', nastrojkiMotiva: { plotnost: 0.45, skorost: 0.6, yarkost: 0.7 },
}
export const ВСТРОЕННЫЕ: Тема[] = [СТАЛЬ, ГАЛАКТИКА, ТЕРМИНАЛ]
