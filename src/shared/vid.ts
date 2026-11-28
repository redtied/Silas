// Вид приложения (раскладка), хранится в settings.json — это вид приложения, а не свойство аккаунта/профиля.
// ПОЧЕМУ слоты, а не свободные координаты: произвольные позиции невозможно чинить при изменении размера окна, и любая правка
// интерфейса ломала бы чужие раскладки. Шапка — три слота (лево / центр / право), элементы переставляются между ними и внутри.
export type ЭлементШапки = 'znak' | 'nav' | 'adres' | 'shield' | 'chip'
export const ЭЛЕМЕНТЫ_ШАПКИ: ЭлементШапки[] = ['znak', 'nav', 'adres', 'shield', 'chip']
// Шапка — свободная расстановка той же модели, что на стартовой (якорь + смещение), но по одной оси: блоки лежат в одной строке.
// Ширина — у каждого блока свой режим: по содержимому / фиксированная px / доля окна / «до следующего блока» (адресная строка).
// Привязка «после/перед блоком X» нужна, чтобы заводская раскладка не наезжала сама на себя: чип профиля имеет переменную ширину
// (длина имени), и щит, стоящий «перед чипом», едет вместе с ним. Перетащил блок руками — привязка снимается, дальше только якорь.
export type РежимШирины = 'avto' | 'fix' | 'dolya' | 'do-soseda'
export interface БлокШапки {
  ax: 'l' | 'c' | 'r'
  dx: number // l/r: отступ от края внутрь, c: смещение от центра
  shirina: { rezhim: РежимШирины; px: number; dolya: number } // px — для fix, dolya (5…100 %) — для dolya
  sloy: number
  skryt: boolean
  privyazka?: { id: ЭлементШапки; storona: 'posle' | 'pered' }
}
export const ШАПКА_МИН_ШИРИНА = { adres: 120, drugie: 24 } // адресную строку нельзя сжать в ноль и потерять
export const ЗАЗОР_ШАПКИ = 6
export type СлотШапки = 'left' | 'center' | 'right' // только для миграции старой раскладки из settings.json

export type ЭлементСтарта = 'znak' | 'nadpis' | 'poisk' | 'karty'
export const ЭЛЕМЕНТЫ_СТАРТА: ЭлементСтарта[] = ['znak', 'nadpis', 'poisk', 'karty']
export type РазмерКарточек = 's' | 'm' | 'l'

// Свои блоки на стартовой: текст или картинка. Только данные: текст выводится через textContent, у картинки — имя файла из папки медиа
// (шаблон как у фона темы, без путей и ссылок). Живут в `порядок` рядом со встроенными блоками под своим id.
export interface СвойБлок {
  id: string // s + 4…10 символов [a-z0-9]
  tip: 'tekst' | 'kartinka'
  tekst: string // для tip=tekst, до 400 символов
  file: string // для tip=kartinka
  razmer: РазмерКарточек
  vyravn: 'left' | 'center' | 'right'
}
export const МАКС_СВОИХ = 12
export const МАКС_ТЕКСТА = 400
export const ID_СВОЕГО = /^s[a-z0-9]{4,10}$/
export const ФАЙЛ_КАРТИНКИ = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif)$/i

// Свободное размещение блока стартовой. Хранится не абсолютными координатами, а якорем + смещением: при отпускании блок привязывается
// к ближайшему краю окна или к центру (по каждой оси), дальше помнится отступ — поэтому при смене размера окна он остаётся там, где его положили.
// dx/dy: для якоря l/t и r/b — отступ от этого края ВНУТРЬ окна, для c — смещение от центра. Нет записи — блок в обычном потоке (заводское место).
export interface Размещение {
  ax: 'l' | 'c' | 'r'
  ay: 't' | 'c' | 'b'
  dx: number
  dy: number
  mashtab: number // 0.5…2.5, масштаб от точки якоря
  sloy: number // -20…20: «вперёд / назад»
}
export const МАСШТАБ_МИН = 0.5, МАСШТАБ_МАКС = 2.5

export interface Вид {
  шапка: Record<ЭлементШапки, БлокШапки>
  старт: { показ: Record<string, boolean>; порядок: string[]; razmerKart: РазмерКарточек; svoi: СвойБлок[]; rasstanovka: Record<string, Размещение> }
}

const авто = { rezhim: 'avto' as РежимШирины, px: 120, dolya: 30 }
export const ШАПКА_ЗАВОДСКАЯ: Record<ЭлементШапки, БлокШапки> = {
  znak: { ax: 'l', dx: 8, shirina: { ...авто }, sloy: 0, skryt: false },
  nav: { ax: 'l', dx: 0, shirina: { ...авто }, sloy: 0, skryt: false, privyazka: { id: 'znak', storona: 'posle' } },
  adres: { ax: 'l', dx: 0, shirina: { rezhim: 'do-soseda', px: 400, dolya: 40 }, sloy: 0, skryt: false, privyazka: { id: 'nav', storona: 'posle' } },
  shield: { ax: 'r', dx: 0, shirina: { ...авто }, sloy: 0, skryt: false, privyazka: { id: 'chip', storona: 'pered' } },
  chip: { ax: 'r', dx: 10, shirina: { ...авто }, sloy: 0, skryt: false },
}
export const ВИД_ЗАВОДСКОЙ: Вид = {
  шапка: JSON.parse(JSON.stringify(ШАПКА_ЗАВОДСКАЯ)),
  старт: { показ: { znak: true, nadpis: true, poisk: true, karty: true }, порядок: ['znak', 'nadpis', 'poisk', 'karty'], razmerKart: 'm', svoi: [], rasstanovka: {} },
}
export const копияВида = (в: Вид): Вид => JSON.parse(JSON.stringify(в))

// Миграция: старая раскладка из трёх слотов → новая. Порядок слева направо сохраняем: всё до адресной строки цепляется «после» друг
// друга от левого края, адресная строка тянется до соседа, всё после неё цепляется «перед» друг другом от правого края.
// Человек, настроивший шапку до обновления, видит тот же порядок, а не заводской вид.
function изСлотов(ш: Record<string, unknown>): Record<ЭлементШапки, БлокШапки> {
  const порядок: ЭлементШапки[] = [], видели = new Set<string>()
  for (const слот of ['left', 'center', 'right'] as const) {
    for (const э of Array.isArray(ш[слот]) ? (ш[слот] as unknown[]) : []) if (typeof э === 'string' && (ЭЛЕМЕНТЫ_ШАПКИ as string[]).includes(э) && !видели.has(э)) { видели.add(э); порядок.push(э as ЭлементШапки) }
  }
  for (const э of ЭЛЕМЕНТЫ_ШАПКИ) if (!видели.has(э)) порядок.push(э) // пропавшие — в конец (адресная строка не потеряется)
  const р = JSON.parse(JSON.stringify(ШАПКА_ЗАВОДСКАЯ)) as Record<ЭлементШапки, БлокШапки>
  const и = порядок.indexOf('adres')
  порядок.forEach((э, i) => {
    const б = р[э]; delete б.privyazka
    if (э === 'adres') { б.shirina = { rezhim: 'do-soseda', px: 400, dolya: 40 }; if (i === 0) { б.ax = 'l'; б.dx = 8 } else б.privyazka = { id: порядок[i - 1], storona: 'posle' }; return }
    if (i < и) { if (i === 0) { б.ax = 'l'; б.dx = 8 } else б.privyazka = { id: порядок[i - 1], storona: 'posle' } }
    else if (i === порядок.length - 1) { б.ax = 'r'; б.dx = 10 } else б.privyazka = { id: порядок[i + 1], storona: 'pered' }
    б.shirina = { rezhim: 'avto', px: 120, dolya: 30 }
  })
  return р
}

// Шапка нового формата: числа с границами, привязки только к известным блокам без циклов; пропавший блок — на заводское место
function проверитьШапку(ш: Record<string, any>): Record<ЭлементШапки, БлокШапки> {
  const р = JSON.parse(JSON.stringify(ШАПКА_ЗАВОДСКАЯ)) as Record<ЭлементШапки, БлокШапки>
  const чис = (в: unknown, мин: number, макс: number, зав: number) => (typeof в === 'number' && Number.isFinite(в) ? Math.min(макс, Math.max(мин, в)) : зав)
  for (const э of ЭЛЕМЕНТЫ_ШАПКИ) {
    const з = ш[э]; if (!з || typeof з !== 'object') continue
    const зав = ШАПКА_ЗАВОДСКАЯ[э], ш2 = з.shirina && typeof з.shirina === 'object' ? з.shirina : {}
    const режим: РежимШирины = ['avto', 'fix', 'dolya', 'do-soseda'].includes(ш2.rezhim) ? ш2.rezhim : зав.shirina.rezhim
    const б: БлокШапки = {
      ax: з.ax === 'c' || з.ax === 'r' ? з.ax : 'l', dx: чис(з.dx, -5000, 5000, зав.dx),
      shirina: { rezhim: режим, px: чис(ш2.px, ШАПКА_МИН_ШИРИНА[э === 'adres' ? 'adres' : 'drugie'], 4000, зав.shirina.px), dolya: чис(ш2.dolya, 5, 100, зав.shirina.dolya) },
      sloy: Math.round(чис(з.sloy, -20, 20, 0)), skryt: з.skryt === true,
    }
    const пр = з.privyazka
    if (пр && typeof пр === 'object' && (ЭЛЕМЕНТЫ_ШАПКИ as string[]).includes(пр.id) && пр.id !== э && (пр.storona === 'posle' || пр.storona === 'pered')) б.privyazka = { id: пр.id, storona: пр.storona }
    р[э] = б
  }
  // циклы привязок (A после B, B после A) ломают расчёт позиций: у блока, чья цепочка замыкается, привязку снимаем
  for (const э of ЭЛЕМЕНТЫ_ШАПКИ) {
    const путь = new Set<string>([э]); let т = р[э].privyazka?.id
    while (т) { if (путь.has(т)) { delete р[э].privyazka; break } путь.add(т); т = р[т as ЭлементШапки].privyazka?.id }
  }
  return р
}

// Проверка из чужого JSON (settings.json или страница): неизвестное выкидываем, пропавшее возвращаем на заводское место,
// каждый элемент встречается ровно один раз — потерять элемент шапки (например, адресную строку) раскладкой нельзя.
export function проверитьВид(сырое: unknown): Вид {
  const р = копияВида(ВИД_ЗАВОДСКОЙ)
  const в = (сырое && typeof сырое === 'object' ? сырое : {}) as Record<string, any>
  const ш = в.шапка && typeof в.шапка === 'object' ? (в.шапка as Record<string, unknown>) : null
  if (ш) р.шапка = Array.isArray(ш.left) || Array.isArray(ш.center) || Array.isArray(ш.right) ? изСлотов(ш) : проверитьШапку(ш)
  const с = в.старт && typeof в.старт === 'object' ? (в.старт as Record<string, any>) : null
  if (с) {
    // свои блоки: неизвестные поля выкидываем, битые — целиком; повтор id и лишнее сверх лимита отбрасываем
    const свои: СвойБлок[] = []
    if (Array.isArray(с.svoi)) for (const б of с.svoi) {
      if (свои.length >= МАКС_СВОИХ || !б || typeof б !== 'object' || typeof б.id !== 'string' || !ID_СВОЕГО.test(б.id) || свои.some((x) => x.id === б.id)) continue
      const tip = б.tip === 'kartinka' ? 'kartinka' : 'tekst'
      const file = typeof б.file === 'string' && ФАЙЛ_КАРТИНКИ.test(б.file) ? б.file : ''
      if (tip === 'kartinka' && !file) continue
      свои.push({
        id: б.id, tip, file: tip === 'kartinka' ? file : '', tekst: tip === 'tekst' && typeof б.tekst === 'string' ? б.tekst.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, МАКС_ТЕКСТА) : '',
        razmer: б.razmer === 's' || б.razmer === 'l' ? б.razmer : 'm', vyravn: б.vyravn === 'left' || б.vyravn === 'right' ? б.vyravn : 'center',
      })
    }
    р.старт.svoi = свои
    const известные = [...(ЭЛЕМЕНТЫ_СТАРТА as string[]), ...свои.map((б) => б.id)]
    // показ и размещение — только для известных блоков; числа с границами, всё остальное выкидываем. Новый блок после обновления
    // (его нет в чужой расстановке) остаётся в потоке на заводском месте и ничего не ломает.
    for (const э of известные) if (с.показ && typeof с.показ[э] === 'boolean') р.старт.показ[э] = с.показ[э]
    const расст: Record<string, Размещение> = {}
    if (с.rasstanovka && typeof с.rasstanovka === 'object') for (const э of известные) {
      const з = (с.rasstanovka as Record<string, any>)[э]
      if (!з || typeof з !== 'object') continue
      const чис = (в: unknown, мин: number, макс: number, зав: number) => (typeof в === 'number' && Number.isFinite(в) ? Math.min(макс, Math.max(мин, в)) : зав)
      расст[э] = {
        ax: з.ax === 'l' || з.ax === 'r' ? з.ax : 'c', ay: з.ay === 'b' || з.ay === 'c' ? з.ay : 't',
        dx: чис(з.dx, -5000, 5000, 0), dy: чис(з.dy, -5000, 5000, 0),
        mashtab: чис(з.mashtab, МАСШТАБ_МИН, МАСШТАБ_МАКС, 1), sloy: Math.round(чис(з.sloy, -20, 20, 0)),
      }
    }
    р.старт.rasstanovka = расст
    if (Array.isArray(с.порядок) || свои.length) {
      const вид = new Set<string>(), п: string[] = []
      for (const э of Array.isArray(с.порядок) ? с.порядок : []) if (известные.includes(э) && !вид.has(э)) { вид.add(э); п.push(э) }
      for (const э of известные) if (!вид.has(э)) п.push(э)
      р.старт.порядок = п
    }
    if (с.razmerKart === 's' || с.razmerKart === 'm' || с.razmerKart === 'l') р.старт.razmerKart = с.razmerKart
  }
  return р
}
