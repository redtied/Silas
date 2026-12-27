// Nostr odds and ends: key format (bech32 npub.../nsec...), the shared secret of two keys, NIP-04 encryption and event signing.
//
// WHY A SEPARATE FILE. This is pure stateless arithmetic, and it is used by more than the chat now: the account's device accounting
// (devices.ts) goes to the same relays with the same events. Keeping it inside Chat would mean either duplicating,
// or dragging the whole chat class to where one function is needed.
//
// There is no cryptography of our own here and there must not be: the curve and signature come from @noble/curves, we only lay out bytes.
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'

export interface Event { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string }

export const toHex = (b: Uint8Array): string => Buffer.from(b).toString('hex')
export const fromHex = (ss: string): Uint8Array => Uint8Array.from(Buffer.from(ss, 'hex'))

// bech32 is needed only to show a key as npub1... and accept the same from the user: it is a display format, not a storage format
const ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
export function bech32(hrp: string, data: Uint8Array): string {
  const five = toFives(data)
  const chk = check2(hrp, five)
  return hrp + '1' + [...five, ...chk].map((zz) => ALPHABET[zz]).join('')
}
export function fromBech32(ss: string): { hrp: string; data: Uint8Array } | null {
  const tt = ss.trim().toLowerCase()
  const i = tt.lastIndexOf('1')
  if (i < 1 || tt.length - i - 1 < 6) return null
  const hrp = tt.slice(0, i)
  const signs: number[] = []
  for (const zz of tt.slice(i + 1)) { const n = ALPHABET.indexOf(zz); if (n < 0) return null; signs.push(n) }
  const five = signs.slice(0, -6)
  if (check2(hrp, five).join(',') !== signs.slice(-6).join(',')) return null
  return { hrp, data: fromFives(five) }
}
function toFives(dd: Uint8Array): number[] {
  const output: number[] = []; let bit = 0, sgn = 0
  for (const bb of dd) { sgn = (sgn << 8) | bb; bit += 8; while (bit >= 5) { bit -= 5; output.push((sgn >> bit) & 31) } }
  if (bit) output.push((sgn << (5 - bit)) & 31)
  return output
}
function fromFives(pp: number[]): Uint8Array {
  const output: number[] = []; let bit = 0, sgn = 0
  for (const zz of pp) { sgn = (sgn << 5) | zz; bit += 5; if (bit >= 8) { bit -= 8; output.push((sgn >> bit) & 255) } }
  return Uint8Array.from(output)
}
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
function polymod(signs: number[]): number {
  let ch = 1
  for (const zz of signs) { const bb = ch >> 25; ch = ((ch & 0x1ffffff) << 5) ^ zz; for (let i = 0; i < 5; i++) if ((bb >> i) & 1) ch ^= GEN[i] }
  return ch
}
function check2(hrp: string, data: number[]): number[] {
  const rr = [...[...hrp].map((ss) => ss.charCodeAt(0) >> 5), 0, ...[...hrp].map((ss) => ss.charCodeAt(0) & 31), ...data, 0, 0, 0, 0, 0, 0]
  const pp = polymod(rr) ^ 1
  return [0, 1, 2, 3, 4, 5].map((i) => (pp >> (5 * (5 - i))) & 31)
}

/** The public key (x-only hex, 32 bytes) from the private one: that is the form it lies in in Nostr events. */
export const publicKey = (isPrivate: Uint8Array): string => toHex(secp256k1.getPublicKey(isPrivate, true).slice(1))

/** A new private key. */
export const newKey = (): Uint8Array => schnorr.utils.randomSecretKey()

/** A private key from any string: device accounting needs it so that all devices of the account arrive at ONE key. */
export function keyFromString(salt: string, secret: string): Uint8Array {
  // One sha256 pass is enough: the secret here is not the user's password but the 16-digit account number, which is anyway
  // stored locally. Stretching it with PBKDF2 makes no sense: what gets brute-forced is not the hash but the number itself.
  return Uint8Array.from(createHash('sha256').update(salt + '\u0000' + secret, 'utf8').digest())
}

/** The shared secret of two keys (ECDH): as in NIP-04, the X coordinate is taken, without hashing. */
function sharedSecret(isPrivate: Uint8Array, foreignPub: string): Buffer {
  const point = secp256k1.getSharedSecret(isPrivate, '02' + foreignPub, true)
  return Buffer.from(point.slice(1, 33))
}

export function encryptNip04(isPrivate: Uint8Array, foreignPub: string, text: string): string {
  const iv = randomBytes(16)
  const sh = createCipheriv('aes-256-cbc', sharedSecret(isPrivate, foreignPub), iv)
  const bodyData = Buffer.concat([sh.update(Buffer.from(text, 'utf8')), sh.final()])
  return `${bodyData.toString('base64')}?iv=${iv.toString('base64')}`
}
export function decryptNip04(isPrivate: Uint8Array, foreignPub: string, data: string): string {
  const [bodyData, iv] = data.split('?iv=')
  if (!bodyData || !iv) return ''
  const rr = createDecipheriv('aes-256-cbc', sharedSecret(isPrivate, foreignPub), Buffer.from(iv, 'base64'))
  return Buffer.concat([rr.update(Buffer.from(bodyData, 'base64')), rr.final()]).toString('utf8')
}

export function signIt(isPrivate: Uint8Array, eh: Omit<Event, 'id' | 'sig'>): Event {
  const serial = JSON.stringify([0, eh.pubkey, eh.created_at, eh.kind, eh.tags, eh.content])
  const uid = createHash('sha256').update(Buffer.from(serial, 'utf8')).digest()
  const signature = schnorr.sign(uid, isPrivate)
  return { ...eh, id: toHex(uid), sig: toHex(signature) }
}

/** Verify the signed content and timestamp, not just the relay's claimed author. */
export function verifyEvent(event: Event): boolean {
  try {
    if (!/^[0-9a-f]{64}$/.test(event.id) || !/^[0-9a-f]{64}$/.test(event.pubkey) || !/^[0-9a-f]{128}$/.test(event.sig) ||
      !Number.isSafeInteger(event.created_at) || !Number.isSafeInteger(event.kind) || typeof event.content !== 'string' ||
      !Array.isArray(event.tags) || !event.tags.every((tag) => Array.isArray(tag) && tag.every((field) => typeof field === 'string'))) return false
    const serial = JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content])
    const hash = createHash('sha256').update(serial, 'utf8').digest()
    return toHex(hash) === event.id && schnorr.verify(fromHex(event.sig), hash, fromHex(event.pubkey))
  } catch { return false }
}

/** A relay is wss only (and ws to loopback: so you can run one yourself for testing). */
export function relayType(aa: string): boolean {
  try {
    const u = new URL(aa)
    return u.protocol === 'wss:' || (u.protocol === 'ws:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'))
  } catch { return false }
}

/** A public key from what the user entered: npub1... or 64 hex. Returns hex or ''. */
export function pubFromInput(ss: unknown): string {
  const tt = String(ss ?? '').trim()
  if (!tt) return ''
  const rr = fromBech32(tt)
  if (rr?.hrp === 'npub' && rr.data.length === 32) return toHex(rr.data)
  return /^[0-9a-f]{64}$/i.test(tt) ? tt.toLowerCase() : ''
}
