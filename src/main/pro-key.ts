// Pro key: format and signature check. A pure module, only node:crypto, no Electron: the issuing script imports it too
// at the owner's (scripts/pro-sign.mjs), so the format exists in one place and not in two diverging copies.
//
// There is no verification server and there will not be: the key is verified by an Ed25519 signature on the user's machine. The private key is the owner's, only the public one is here.
//
// Format: "SILAS-" + base64url( body[29] || signature[64] ). The body:
//   [0]      format version (currently 1)
//   [1..16]  hash of the account number (16 bytes of scrypt, see hashNumber)
//   [17..20] end date, unix seconds, uint32 BE
//   [21..28] serial number, 8 bytes
// The signature covers the WHOLE body, including the version: otherwise the version could be swapped and make a new parser read old bytes.
// The "SILAS-" prefix is not signed and decides nothing: it is only so a person recognizes the key in correspondence.
//
// WHY binding to the number: a key without binding is a bearer key, it would be posted online on day one.
// WHY a hash and not the number: the key lands on the clipboard, in correspondence, in the issuing database. The number is both login and password; it must not lie
// openly in the key.
// WHY scrypt and not SHA-256: there are only 10^15 numbers (15 random digits + a check digit). A fast hash of such a space is brute-forced
// on one graphics card in a day, and the "hash" turns into the number in plain text. scrypt (N=2^14) costs ~50 ms per attempt: brute force
// goes into thousands of years, and we need it once per launch.
import { createPublicKey, verify, scrypt, type KeyObject } from 'node:crypto'
// WE DO NOT DRAG THE DICTIONARY IN HERE, AND THIS IS NOT NITPICKING. This file runs not only in the browser: the key-issuing scripts use it
// (scripts/pro-sign.mjs, scripts/pro-issue.mjs) with plain node, no build. The import '../shared/i18n' there
// does not resolve (Node does not guess the extension), and all Pro issuing stopped with ERR_MODULE_NOT_FOUND. Checked
// 2026-11-27, when there was nothing to sign a key with. The text of this error is seen only by the developer in the console.

export const KEY_VERSION = 1
export const BODY_LENGTH = 29
const SIGNATURE_LENGTH = 64
const PREFIX = 'SILAS-'
const SALT = 'silas-pro-v1' // must not be changed: all already issued keys depend on it

export type KeyError2 =
  | 'unchecked' // the build has no public key: there is nothing to verify with, and we do not pretend to verify
  | 'format' // this is not a key at all: truncated when copying, the wrong thing pasted
  | 'caption' // it is a key by shape, but the signature does not match: corrupted or forged
  | 'version' // the signature is ours, but the format is newer than this build
  | 'number' // a real key, issued for another number
  | 'term' // real, for this number, but expired (until when)
export type KeyResult = { ok: true; until: number; series: string } | { error: KeyError2; until?: number }

export function numberHash(number: string): Promise<Buffer> {
  return new Promise((yes, no) => scrypt(number, SALT, 16, { N: 16384, r: 8, p: 1 }, (e, bb) => (e ? no(e) : yes(bb))))
}

// Public keys in .env are base64 of raw 32 Ed25519 bytes, comma separated. A list, not one: when an intermediate issuing key appears
// (plan.md 8c) or a compromised one has to be replaced, old builds must keep accepting what has been issued.
const SPKI = Buffer.from('302a300506032b6570032100', 'hex')
export function parsePublic(line: string): KeyObject[] {
  const keys: KeyObject[] = []
  for (const ch of line.split(',').map((ss) => ss.trim()).filter(Boolean)) {
    try {
      const raw = Buffer.from(ch, 'base64')
      if (raw.length === 32) keys.push(createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' }))
    } catch { /* a malformed key in .env: we skip it: the others must work */ }
  }
  return keys
}

export function buildBody(hash: Buffer, untilSec: number, series: Buffer): Buffer {
  if (hash.length !== 16 || series.length !== 8 || !Number.isInteger(untilSec) || untilSec <= 0 || untilSec > 0xffffffff) throw new Error('key body: wrong fields')
  const tt = Buffer.alloc(BODY_LENGTH)
  tt[0] = KEY_VERSION; hash.copy(tt, 1); tt.writeUInt32BE(untilSec, 17); series.copy(tt, 21)
  return tt
}
export const writeKey = (bodyData: Buffer, signature: Buffer): string => PREFIX + Buffer.concat([bodyData, signature]).toString('base64url')

// The order of checks is the order in which it makes sense to tell the user anything: until the signature matches, the content cannot be trusted
// at all, so "another number" and "expired" are reported only for a REAL key.
export function verifyKey(key: string, hash: Buffer, publicOnes: KeyObject[], now: number): KeyResult {
  if (!publicOnes.length) return { error: 'unchecked' }
  // From messengers and emails a key comes with line breaks, spaces and quotes around the edges
  let ss = key.replace(/[\s"'«»]/g, '')
  if (ss.toUpperCase().startsWith(PREFIX)) ss = ss.slice(PREFIX.length)
  if (!/^[A-Za-z0-9_-]+$/.test(ss)) return { error: 'format' }
  const bb = Buffer.from(ss, 'base64url')
  if (bb.length !== BODY_LENGTH + SIGNATURE_LENGTH) return { error: 'format' }
  const bodyData = bb.subarray(0, BODY_LENGTH), signature = bb.subarray(BODY_LENGTH)
  let matched = false
  for (const kk of publicOnes) { try { if (verify(null, bodyData, kk, signature)) { matched = true; break } } catch { /* the next one */ } }
  if (!matched) return { error: 'caption' }
  if (bodyData[0] !== KEY_VERSION) return { error: 'version' }
  if (!bodyData.subarray(1, 17).equals(hash)) return { error: 'number' }
  const until = bodyData.readUInt32BE(17) * 1000
  if (until <= now) return { error: 'term', until }
  return { ok: true, until, series: bodyData.subarray(21, 29).toString('hex') }
}
