// Формат .silastheme: обычный zip с theme.json и папкой media/. Модуль без electron: чистая упаковка/распаковка и проверка содержимого.
// ПОЧЕМУ проверка при ИМПОРТЕ жёсткая: архив пришёл от кого угодно, а тема не должна уметь ничего, кроме как поменять вид. Поэтому внутри
// допускаются ровно theme.json и media/<имя по шаблону>; любой другой файл (js, css, html, svg, exe, вложенные папки) — отказ целиком,
// а не «пропустим лишнее». У медиа проверяется сигнатура (png, который на деле html, не пройдёт). Размеры считаются по факту распаковки,
// а не по заявленному в заголовке (zip-бомба). Шрифтов в формате нет намеренно: внешний шрифт — это ещё одна дорога к чужому коду и сети.
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { слово } from '../shared/i18n'

export const РАСШИРЕНИЕ = '.silastheme'
export const ИМЯ_МЕДИА = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif|mp4|webm)$/i
const МАКС_ФАЙЛОВ = 64, МАКС_ТЕМЫ = 200 * 1024, МАКС_ВИДЕО = 300 * 1048576, МАКС_КАРТИНКИ = 40 * 1048576, МАКС_ВСЕГО = 450 * 1048576

export interface ФайлАрхива { имя: string; данные: Buffer }
export class ОшибкаФормата extends Error { constructor(public причины: string[]) { super(причины.join('; ')) } }

// ---- crc32 (своя: не тянем зависимость, таблица на 256 слов) ----
const ТАБЛИЦА = (() => { const т = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; т[n] = c >>> 0 } return т })()
export function crc32(б: Buffer): number { let c = 0xffffffff; for (let i = 0; i < б.length; i++) c = ТАБЛИЦА[(c ^ б[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

// ---- упаковка: JSON сжимаем, медиа (уже сжатое) кладём как есть ----
export function упаковать(файлы: ФайлАрхива[]): Buffer {
  const части: Buffer[] = [], каталог: Buffer[] = []
  let смещение = 0
  for (const ф of файлы) {
    const имя = Buffer.from(ф.имя, 'utf8'), сжатый = /\.json$/i.test(ф.имя), данные = сжатый ? deflateRawSync(ф.данные) : ф.данные, метод = сжатый ? 8 : 0, crc = crc32(ф.данные)
    const л = Buffer.alloc(30); л.writeUInt32LE(0x04034b50, 0); л.writeUInt16LE(20, 4); л.writeUInt16LE(0x0800, 6); л.writeUInt16LE(метод, 8)
    л.writeUInt16LE(0, 10); л.writeUInt16LE(0x21, 12) /* 1980-01-01 */; л.writeUInt32LE(crc, 14); л.writeUInt32LE(данные.length, 18); л.writeUInt32LE(ф.данные.length, 22); л.writeUInt16LE(имя.length, 26); л.writeUInt16LE(0, 28)
    const ц = Buffer.alloc(46); ц.writeUInt32LE(0x02014b50, 0); ц.writeUInt16LE(20, 4); ц.writeUInt16LE(20, 6); ц.writeUInt16LE(0x0800, 8); ц.writeUInt16LE(метод, 10)
    ц.writeUInt16LE(0, 12); ц.writeUInt16LE(0x21, 14); ц.writeUInt32LE(crc, 16); ц.writeUInt32LE(данные.length, 20); ц.writeUInt32LE(ф.данные.length, 24); ц.writeUInt16LE(имя.length, 28); ц.writeUInt32LE(смещение, 42)
    части.push(л, имя, данные); каталог.push(ц, имя)
    смещение += 30 + имя.length + данные.length
  }
  const кат = Buffer.concat(каталог), конец = Buffer.alloc(22)
  конец.writeUInt32LE(0x06054b50, 0); конец.writeUInt16LE(файлы.length, 8); конец.writeUInt16LE(файлы.length, 10); конец.writeUInt32LE(кат.length, 12); конец.writeUInt32LE(смещение, 16)
  return Buffer.concat([...части, кат, конец])
}

// ---- распаковка с лимитами ----
export function распаковать(буф: Buffer): ФайлАрхива[] {
  const беда = (с: string) => { throw new ОшибкаФормата([с]) }
  let e = -1
  for (let i = буф.length - 22; i >= Math.max(0, буф.length - 22 - 65535); i--) if (буф.readUInt32LE(i) === 0x06054b50) { e = i; break }
  if (e < 0) беда(слово('m.silastheme.etoNeZipArhiv'))
  const число = буф.readUInt16LE(e + 10), размерКаталога = буф.readUInt32LE(e + 12), началоКаталога = буф.readUInt32LE(e + 16)
  if (число > МАКС_ФАЙЛОВ) беда(слово('m.silastheme.vArhiveBolsheFaylov', { МАКС_ФАЙЛОВ: String(МАКС_ФАЙЛОВ) }))
  if (началоКаталога + размерКаталога > буф.length) беда(слово('m.silastheme.povrezhdennyyKatalogArhiva'))
  const файлы: ФайлАрхива[] = []
  let п = началоКаталога, всего = 0
  for (let i = 0; i < число; i++) {
    if (п + 46 > буф.length || буф.readUInt32LE(п) !== 0x02014b50) беда(слово('m.silastheme.povrezhdennyyKatalogArhiva'))
    const флаги = буф.readUInt16LE(п + 8), метод = буф.readUInt16LE(п + 10), crc = буф.readUInt32LE(п + 16), сж = буф.readUInt32LE(п + 20), раз = буф.readUInt32LE(п + 24)
    const дл = буф.readUInt16LE(п + 28), доп = буф.readUInt16LE(п + 30), ком = буф.readUInt16LE(п + 32), лок = буф.readUInt32LE(п + 42)
    const имя = буф.subarray(п + 46, п + 46 + дл).toString('utf8')
    п += 46 + дл + доп + ком
    if (флаги & 1) беда(слово('m.silastheme.zashifrovannyeArhivyNePodderzh', { имя: String(имя) }))
    if (имя.endsWith('/')) { if (раз !== 0) беда(слово('m.silastheme.papkaSSoderzhimym', { имя: String(имя) })); файлы.push({ имя, данные: Buffer.alloc(0) }); continue }
    if (сж === 0xffffffff || раз === 0xffffffff) беда(слово('m.silastheme.zip64NePodderzhivaetsyaFayly'))
    if (метод !== 0 && метод !== 8) беда(слово('m.silastheme.neizvestnyySposobSzhatiya', { имя: String(имя) }))
    const макс = имя === 'theme.json' ? МАКС_ТЕМЫ : /\.(mp4|webm)$/i.test(имя) ? МАКС_ВИДЕО : МАКС_КАРТИНКИ
    if (раз > макс) беда(слово('m.silastheme.faylSlishkomBolshoyMb', { имя: String(имя), p1: String(Math.round(раз / 1048576)) }))
    всего += раз
    if (всего > МАКС_ВСЕГО) беда(слово('m.silastheme.arhivSlishkomBolshoyPosle'))
    if (лок + 30 > буф.length || буф.readUInt32LE(лок) !== 0x04034b50) беда(слово('m.silastheme.povrezhdennyyZagolovokFayla', { имя: String(имя) }))
    const старт = лок + 30 + буф.readUInt16LE(лок + 26) + буф.readUInt16LE(лок + 28)
    if (старт + сж > буф.length) беда(слово('m.silastheme.faylObrezan', { имя: String(имя) }))
    const сырой = буф.subarray(старт, старт + сж)
    // maxOutputLength — защита от бомбы: заявленный размер в заголовке мог соврать, считаем по факту
    let данные: Buffer
    try { данные = метод === 8 ? inflateRawSync(сырой, { maxOutputLength: раз + 1 }) : Buffer.from(сырой) } catch { return беда(слово('m.silastheme.neUdalosRaspakovat', { имя: String(имя) })) }
    if (данные.length !== раз) беда(слово('m.silastheme.razmerNeSovpalS', { имя: String(имя) }))
    if (crc32(данные) !== crc) беда(слово('m.silastheme.kontrolnayaSummaNeSoshlas', { имя: String(имя) }))
    файлы.push({ имя, данные })
  }
  return файлы
}

// ---- сигнатуры медиа: расширение — это заявление, сигнатура — это факт ----
const начинается = (б: Buffer, сиг: number[], смещ = 0) => сиг.every((x, i) => б[смещ + i] === x)
export function сигнатураПодходит(имя: string, б: Buffer): boolean {
  const р = имя.split('.').pop()!.toLowerCase()
  if (р === 'jpg' || р === 'jpeg') return начинается(б, [0xff, 0xd8, 0xff])
  if (р === 'png') return начинается(б, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (р === 'gif') return начинается(б, [0x47, 0x49, 0x46, 0x38])
  if (р === 'webp') return начинается(б, [0x52, 0x49, 0x46, 0x46]) && начинается(б, [0x57, 0x45, 0x42, 0x50], 8)
  if (р === 'mp4') return начинается(б, [0x66, 0x74, 0x79, 0x70], 4)
  if (р === 'webm') return начинается(б, [0x1a, 0x45, 0xdf, 0xa3])
  return false
}

// Что внутри архива: ровно theme.json и media/<имя>. Всё остальное — отказ с перечнем причин (все сразу, а не по одной).
export function проверитьСодержимое(файлы: ФайлАрхива[]): { тема: unknown; медиа: Map<string, Buffer> } {
  const причины: string[] = [], медиа = new Map<string, Buffer>()
  let темаБуф: Buffer | null = null
  for (const ф of файлы) {
    if (ф.имя === 'media/') continue
    if (ф.имя === 'theme.json') { темаБуф = ф.данные; continue }
    const м = /^media\/([^/\\]+)$/.exec(ф.имя)
    if (!м || !ИМЯ_МЕДИА.test(м[1])) { причины.push(слово('m.silastheme.postoronniyFaylVnutriDopuskayu', { имя: String(ф.имя) })); continue }
    if (!сигнатураПодходит(м[1], ф.данные)) { причины.push(слово('m.silastheme.neYavlyaetsyaTemChem', { имя: String(ф.имя), p1: String(м[1].split('.').pop()) })); continue }
    медиа.set(м[1], ф.данные)
  }
  if (!темаБуф) причины.push(слово('m.silastheme.vArhiveNetTheme'))
  let тема: unknown = null
  if (темаБуф) { try { тема = JSON.parse(темаБуф.toString('utf8')) } catch { причины.push(слово('m.silastheme.themeJsonNeJson')) } }
  if (причины.length) throw new ОшибкаФормата(причины)
  return { тема, медиа }
}
