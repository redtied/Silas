// Резервная копия: один файл .silasbackup, без электрона (чистый node — проверяется отдельно). Формат:
//   'SILASBK1' | длина заголовка u32 | заголовок JSON (манифест, всегда открытый) | тело | sha256 всего, что до него (32 байта)
// Тело — подряд байты файлов в порядке манифеста. Без пароля тело лежит как есть; с паролем режется на куски по 1 МБ, каждый
// шифруется AES-256-GCM (ключ из пароля через scrypt, соль в заголовке; nonce — номер куска, в AAD флаг «последний кусок», поэтому
// обрезанную или переставленную копию GCM не примет). Своё шифрование здесь только из-за того, что партиции — гигабайты: готового
// «zip с паролем» в проекте нет, а читать всё в память нельзя (машина на 8 ГБ).
// ЗАПРЕТНОЕ в копии: кэш (половина объёма и мусор), secrets.bin и account.* (зашифрованы ключом Windows этой машины и на другой не
// откроются; номер Silas вообще не должен лежать в файле, который уедет в облако). Секреты кладёт ТОЛЬКО backup.ts, и только в
// шифрованную копию, уже расшифрованными safeStorage и зашифрованными паролем человека.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'
import { open, mkdir, readdir, stat, rename, rm } from 'node:fs/promises'
import { join, dirname, resolve, sep, relative } from 'node:path'
import { слово } from '../shared/i18n'

export const МАГИЯ = Buffer.from('SILASBK1')
export const РАСШИРЕНИЕ_КОПИИ = '.silasbackup'
const КУСОК = 1024 * 1024
export interface ФайлКопии { путь: string; размер: number; абс?: string; данные?: Buffer }
export interface Манифест {
  формат: 'silas-backup'; версия: 1
  тип: 'nastroyki' | 'polnaya'
  создана: number
  профилей: number
  сДанными: boolean // куки и хранилище сайтов внутри
  сСекретами: boolean
  шифр?: { соль: string; N: number; r: number; p: number }
  файлы: Array<{ путь: string; размер: number }>
}
export class ОшибкаКопии extends Error { constructor(public код: 'format' | 'parol' | 'povrezhdena' | 'put', текст: string) { super(текст) } }

// Кэшей Chromium в партиции профиля: их в копию не берём никогда
const КЭШ = /^(Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|GrShaderCache|ShaderCache|Shared Dictionary|component_crx_cache)$/i
const КЭШ_ВНУТРИ = [/^Service Worker[\\/](CacheStorage|ScriptCache)/i]
const ЗАМОК = /^(LOCK|lockfile|SingletonLock|SingletonCookie|SingletonSocket)$/i
const КУКИ_ФАЙЛЫ = /^Network[\\/]Cookies(-journal|-wal|-shm)?$/i // куки уходят через API сессии (файл Chromium держит открытым и не отдаёт)

export async function обойти(корень: string, префикс: string, пропуск: (отн: string, имя: string) => boolean, сюда: ФайлКопии[]): Promise<void> {
  let записи
  try { записи = await readdir(корень, { withFileTypes: true }) } catch { return }
  for (const з of записи) {
    const отн = префикс ? `${префикс}/${з.name}` : з.name
    if (пропуск(отн, з.name)) continue
    const абс = join(корень, з.name)
    if (з.isDirectory()) await обойти(абс, отн, пропуск, сюда)
    else if (з.isFile()) { try { сюда.push({ путь: отн, размер: (await stat(абс)).size, абс }) } catch { /* исчез во время обхода */ } }
  }
}
// Файлы партиции профиля без кэша, замков и файла кук
export function пропускПартиции(отн: string, имя: string): boolean {
  if (ЗАМОК.test(имя)) return true
  const внутри = отн.split('/').slice(2).join('/') // убрали «Partitions/profile-N»
  return (!внутри.includes('/') && КЭШ.test(имя)) || КЭШ_ВНУТРИ.some((р) => р.test(внутри)) || КУКИ_ФАЙЛЫ.test(внутри)
}

function ключ(пароль: string, соль: Buffer, N: number, r: number, p: number): Buffer { return scryptSync(пароль, соль, 32, { N, r, p, maxmem: 128 * N * r * 2 }) }
const nonce = (n: number) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 4); return b }

export async function записать(выход: string, м: Omit<Манифест, 'файлы' | 'формат' | 'версия'>, файлы: ФайлКопии[], пароль?: string, прогресс?: (байт: number) => void): Promise<void> {
  const манифест: Манифест = { формат: 'silas-backup', версия: 1, ...м, файлы: файлы.map((ф) => ({ путь: ф.путь, размер: ф.размер })) }
  let k: Buffer | null = null
  if (пароль) { const соль = randomBytes(16); манифест.шифр = { соль: соль.toString('base64'), N: 1 << 15, r: 8, p: 1 }; k = ключ(пароль, соль, 1 << 15, 8, 1) }
  const заг = Buffer.from(JSON.stringify(манифест), 'utf8'), длина = Buffer.alloc(4); длина.writeUInt32LE(заг.length)
  const врем = выход + '.part'
  await mkdir(dirname(выход), { recursive: true })
  const out = await open(врем, 'w')
  const хэш = createHash('sha256'); let позиция = 0
  const писать = async (б: Buffer) => { хэш.update(б); await out.write(б, 0, б.length, позиция); позиция += б.length }
  try {
    await писать(МАГИЯ); await писать(длина); await писать(заг)
    const всего = файлы.reduce((а, ф) => а + ф.размер, 0)
    let сделано = 0, номерКуска = 0, буфер = Buffer.alloc(0)
    const сбросить = async (последний: boolean) => {
      while (буфер.length >= КУСОК || (последний && буфер.length > 0)) {
        const часть = буфер.subarray(0, КУСОК); буфер = буфер.subarray(часть.length)
        if (!k) { await писать(часть); continue }
        const посл = последний && буфер.length === 0
        const c = createCipheriv('aes-256-gcm', k, nonce(номерКуска++)); c.setAAD(Buffer.from([посл ? 1 : 0]))
        const шифр = Buffer.concat([c.update(часть), c.final()]), тег = c.getAuthTag(), л = Buffer.alloc(5); л.writeUInt32LE(шифр.length); л[4] = посл ? 1 : 0
        await писать(Buffer.concat([л, шифр, тег]))
      }
    }
    for (const ф of файлы) {
      let осталось = ф.размер
      if (ф.данные) { буфер = Buffer.concat([буфер, ф.данные]); осталось = 0; сделано += ф.размер; await сбросить(сделано >= всего) }
      else {
        const h = await open(ф.абс!, 'r')
        try {
          while (осталось > 0) {
            const б = Buffer.alloc(Math.min(КУСОК, осталось)); const { bytesRead } = await h.read(б, 0, б.length, ф.размер - осталось)
            const ч = bytesRead === б.length ? б : Buffer.concat([б.subarray(0, bytesRead), Buffer.alloc(б.length - bytesRead)]) // файл усох во время копирования — добиваем нулями, манифест не врёт
            осталось -= ч.length; сделано += ч.length; буфер = Buffer.concat([буфер, ч]); прогресс?.(сделано)
            await сбросить(сделано >= всего && осталось === 0)
          }
        } finally { await h.close() }
      }
    }
    if (k && всего === 0) { /* пустое тело: кусков нет */ }
    await сбросить(true)
    const итог = хэш.digest(); await out.write(итог, 0, 32, позиция)
  } finally { await out.close() }
  await rename(врем, выход)
}

export async function прочитатьЗаголовок(путь: string): Promise<{ манифест: Манифест; смещениеТела: number; размерФайла: number }> {
  const h = await open(путь, 'r')
  try {
    const { size } = await h.stat()
    const нач = Buffer.alloc(12); await h.read(нач, 0, 12, 0)
    if (!нач.subarray(0, 8).equals(МАГИЯ)) throw new ОшибкаКопии('format', слово('m.backup-core.etoNeFaylRezervnoy'))
    const л = нач.readUInt32LE(8)
    if (л > 8 * 1024 * 1024 || 12 + л + 32 > size) throw new ОшибкаКопии('povrezhdena', слово('m.backup-core.zagolovokKopiiPovrezhden'))
    const заг = Buffer.alloc(л); await h.read(заг, 0, л, 12)
    let м: Манифест
    try { м = JSON.parse(заг.toString('utf8')) } catch { throw new ОшибкаКопии('povrezhdena', слово('m.backup-core.zagolovokKopiiPovrezhden')) }
    if (м.формат !== 'silas-backup' || м.версия !== 1 || !Array.isArray(м.файлы)) throw new ОшибкаКопии('format', слово('m.backup-core.etaKopiyaSdelanaNesovmestimoy'))
    return { манифест: м, смещениеТела: 12 + л, размерФайла: size }
  } finally { await h.close() }
}

// Безопасный путь внутри папки назначения: ни «..», ни абсолютных, ни дисков
function назначение(куда: string, путь: string): string {
  if (!путь || путь.startsWith('/') || путь.includes('\\') || /(^|\/)\.\.(\/|$)/.test(путь) || /^[A-Za-z]:/.test(путь)) throw new ОшибкаКопии('put', слово('m.backup-core.vKopiiNedopustimyyPut'))
  const п = resolve(куда, путь), ко = resolve(куда)
  if (п !== ко && !п.startsWith(ко + sep)) throw new ОшибкаКопии('put', слово('m.backup-core.vKopiiNedopustimyyPut'))
  return п
}

export async function извлечь(путь: string, куда: string, пароль?: string, прогресс?: (байт: number) => void): Promise<Манифест> {
  const { манифест: м, смещениеТела, размерФайла } = await прочитатьЗаголовок(путь)
  let k: Buffer | null = null
  if (м.шифр) { if (!пароль) throw new ОшибкаКопии('parol', слово('m.backup-core.kopiyaZashifrovanaNuzhenParol')); k = ключ(пароль, Buffer.from(м.шифр.соль, 'base64'), м.шифр.N, м.шифр.r, м.шифр.p) }
  const h = await open(путь, 'r')
  try {
    // целостность всего файла (для зашифрованного дополнительно проверит GCM по кускам)
    const хэш = createHash('sha256'); { const б = Buffer.alloc(КУСОК); let п = 0; const конец = размерФайла - 32; while (п < конец) { const { bytesRead } = await h.read(б, 0, Math.min(КУСОК, конец - п), п); if (!bytesRead) break; хэш.update(б.subarray(0, bytesRead)); п += bytesRead } }
    const ожид = Buffer.alloc(32); await h.read(ожид, 0, 32, размерФайла - 32)
    if (!хэш.digest().equals(ожид)) throw new ОшибкаКопии('povrezhdena', слово('m.backup-core.faylKopiiPovrezhdenIli'))
    let поз = смещениеТела, номер = 0, буфер = Buffer.alloc(0), готово = 0
    const конецТела = размерФайла - 32
    const взять = async (n: number): Promise<Buffer | null> => {
      while (буфер.length < n) {
        if (!k) { if (поз >= конецТела) break; const б = Buffer.alloc(Math.min(КУСОК, конецТела - поз)); await h.read(б, 0, б.length, поз); поз += б.length; буфер = Buffer.concat([буфер, б]) }
        else {
          if (поз >= конецТела) break
          const л = Buffer.alloc(5); await h.read(л, 0, 5, поз); const длина = л.readUInt32LE(0), посл = л[4]; поз += 5
          const шифр = Buffer.alloc(длина), тег = Buffer.alloc(16); await h.read(шифр, 0, длина, поз); await h.read(тег, 0, 16, поз + длина); поз += длина + 16
          const d = createDecipheriv('aes-256-gcm', k, nonce(номер++)); d.setAAD(Buffer.from([посл])); d.setAuthTag(тег)
          try { буфер = Buffer.concat([буфер, d.update(шифр), d.final()]) } catch { throw new ОшибкаКопии(номер === 1 ? 'parol' : 'povrezhdena', номер === 1 ? слово('m.backup-core.nevernyyParol') : слово('m.backup-core.kopiyaPovrezhdena')) }
        }
      }
      if (буфер.length < n) return null
      const р = буфер.subarray(0, n); буфер = буфер.subarray(n); return р
    }
    for (const ф of м.файлы) {
      const цель = назначение(куда, ф.путь); await mkdir(dirname(цель), { recursive: true })
      const o = await open(цель, 'w')
      try { let ост = ф.размер, п = 0; while (ост > 0) { const ч = await взять(Math.min(КУСОК, ост)); if (!ч) throw new ОшибкаКопии('povrezhdena', слово('m.backup-core.kopiyaOborvana')); await o.write(ч, 0, ч.length, п); п += ч.length; ост -= ч.length; готово += ч.length; прогресс?.(готово) } } finally { await o.close() }
    }
  } finally { await h.close() }
  return м
}

export async function размерПапки(путь: string): Promise<number> { const с: ФайлКопии[] = []; await обойти(путь, '', () => false, с); return с.reduce((а, ф) => а + ф.размер, 0) }
export { relative, rm }
