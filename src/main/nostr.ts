// Мелочи Nostr: формат ключей (bech32 npub…/nsec…), общий секрет двух ключей, шифрование NIP-04 и подпись события.
//
// ПОЧЕМУ ОТДЕЛЬНЫМ ФАЙЛОМ. Это чистая арифметика без состояния, и ею пользуется уже не только чат: учёт устройств
// аккаунта (ustroystva.ts) ходит на те же релеи и теми же событиями. Держать её внутри Чата значило бы либо дублировать,
// либо тянуть весь класс чата туда, где нужна одна функция.
//
// Своей криптографии тут нет и быть не должно: кривая и подпись — из @noble/curves, мы только раскладываем байты.
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'

export interface Событие { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string }

export const вHex = (b: Uint8Array): string => Buffer.from(b).toString('hex')
export const изHex = (с: string): Uint8Array => Uint8Array.from(Buffer.from(с, 'hex'))

// bech32 нужен только чтобы показать ключ как npub1… и принять такой же от человека: это формат отображения, не формат хранения
const АЛФАВИТ = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
export function bech32(хрп: string, данные: Uint8Array): string {
  const пять = вПятёрки(данные)
  const чек = контроль(хрп, пять)
  return хрп + '1' + [...пять, ...чек].map((з) => АЛФАВИТ[з]).join('')
}
export function изBech32(с: string): { хрп: string; данные: Uint8Array } | null {
  const т = с.trim().toLowerCase()
  const i = т.lastIndexOf('1')
  if (i < 1 || т.length - i - 1 < 6) return null
  const хрп = т.slice(0, i)
  const знаки: number[] = []
  for (const з of т.slice(i + 1)) { const n = АЛФАВИТ.indexOf(з); if (n < 0) return null; знаки.push(n) }
  const пять = знаки.slice(0, -6)
  if (контроль(хрп, пять).join(',') !== знаки.slice(-6).join(',')) return null
  return { хрп, данные: изПятёрок(пять) }
}
function вПятёрки(д: Uint8Array): number[] {
  const вых: number[] = []; let бит = 0, зн = 0
  for (const б of д) { зн = (зн << 8) | б; бит += 8; while (бит >= 5) { бит -= 5; вых.push((зн >> бит) & 31) } }
  if (бит) вых.push((зн << (5 - бит)) & 31)
  return вых
}
function изПятёрок(п: number[]): Uint8Array {
  const вых: number[] = []; let бит = 0, зн = 0
  for (const з of п) { зн = (зн << 5) | з; бит += 5; if (бит >= 8) { бит -= 8; вых.push((зн >> бит) & 255) } }
  return Uint8Array.from(вых)
}
const ГЕН = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
function полином(знаки: number[]): number {
  let ч = 1
  for (const з of знаки) { const б = ч >> 25; ч = ((ч & 0x1ffffff) << 5) ^ з; for (let i = 0; i < 5; i++) if ((б >> i) & 1) ч ^= ГЕН[i] }
  return ч
}
function контроль(хрп: string, данные: number[]): number[] {
  const р = [...[...хрп].map((с) => с.charCodeAt(0) >> 5), 0, ...[...хрп].map((с) => с.charCodeAt(0) & 31), ...данные, 0, 0, 0, 0, 0, 0]
  const п = полином(р) ^ 1
  return [0, 1, 2, 3, 4, 5].map((i) => (п >> (5 * (5 - i))) & 31)
}

/** Публичный ключ (x-only hex, 32 байта) из приватного — в таком виде он и лежит в событиях Nostr. */
export const публичный = (приватный: Uint8Array): string => вHex(secp256k1.getPublicKey(приватный, true).slice(1))

/** Новый приватный ключ. */
export const новыйКлюч = (): Uint8Array => schnorr.utils.randomSecretKey()

/** Приватный ключ из любой строки: нужен учёту устройств, чтобы все устройства аккаунта пришли к ОДНОМУ ключу. */
export function ключИзСтроки(соль: string, секрет: string): Uint8Array {
  // Один проход sha256 достаточен: секрет здесь — не пароль человека, а 16-значный номер аккаунта, который и так
  // хранится локально. Растягивать его PBKDF2 смысла нет: подбирают не хеш, а сам номер.
  return Uint8Array.from(createHash('sha256').update(соль + '\u0000' + секрет, 'utf8').digest())
}

/** Общий секрет двух ключей (ECDH) — как в NIP-04: берётся X-координата, без хеширования. */
function общийСекрет(приватный: Uint8Array, чужойPub: string): Buffer {
  const точка = secp256k1.getSharedSecret(приватный, '02' + чужойPub, true)
  return Buffer.from(точка.slice(1, 33))
}

export function зашифроватьNip04(приватный: Uint8Array, чужойPub: string, текст: string): string {
  const iv = randomBytes(16)
  const ш = createCipheriv('aes-256-cbc', общийСекрет(приватный, чужойPub), iv)
  const тело = Buffer.concat([ш.update(Buffer.from(текст, 'utf8')), ш.final()])
  return `${тело.toString('base64')}?iv=${iv.toString('base64')}`
}
export function расшифроватьNip04(приватный: Uint8Array, чужойPub: string, данные: string): string {
  const [тело, iv] = данные.split('?iv=')
  if (!тело || !iv) return ''
  const р = createDecipheriv('aes-256-cbc', общийСекрет(приватный, чужойPub), Buffer.from(iv, 'base64'))
  return Buffer.concat([р.update(Buffer.from(тело, 'base64')), р.final()]).toString('utf8')
}

export function подписать(приватный: Uint8Array, е: Omit<Событие, 'id' | 'sig'>): Событие {
  const сериал = JSON.stringify([0, е.pubkey, е.created_at, е.kind, е.tags, е.content])
  const ид = createHash('sha256').update(Buffer.from(сериал, 'utf8')).digest()
  const подпись = schnorr.sign(ид, приватный)
  return { ...е, id: вHex(ид), sig: вHex(подпись) }
}

/** Релей — только wss (и ws на петлю: так его можно поднять у себя для проверки). */
export function типРелея(а: string): boolean {
  try {
    const u = new URL(а)
    return u.protocol === 'wss:' || (u.protocol === 'ws:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'))
  } catch { return false }
}

/** Публичный ключ из того, что ввёл человек: npub1… или 64 hex. Возвращает hex или ''. */
export function pubИзВвода(с: unknown): string {
  const т = String(с ?? '').trim()
  if (!т) return ''
  const р = изBech32(т)
  if (р?.хрп === 'npub' && р.данные.length === 32) return вHex(р.данные)
  return /^[0-9a-f]{64}$/i.test(т) ? т.toLowerCase() : ''
}
