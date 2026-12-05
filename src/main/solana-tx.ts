// Pure Solana helpers with no Electron dependencies (so they lie separately and are tested in tests/): base58 and inserting a signature into a transaction.
// --- Solana: base58 and inserting a signature into a transaction ---
const ALPHABET_58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function toBase58(bb: Uint8Array): string {
  const digits: number[] = []
  for (const byte of bb) {
    let wrap = byte
    for (let i = 0; i < digits.length; i++) { wrap += digits[i] << 8; digits[i] = wrap % 58; wrap = (wrap / 58) | 0 }
    while (wrap > 0) { digits.push(wrap % 58); wrap = (wrap / 58) | 0 }
  }
  let ss = ''
  for (const byte of bb) { if (byte === 0) ss += '1'; else break }
  for (let i = digits.length - 1; i >= 0; i--) ss += ALPHABET_58[digits[i]]
  return ss
}
export function fromBase58(ss: string): Uint8Array {
  const bytes: number[] = []
  for (const ch of ss) {
    const v = ALPHABET_58.indexOf(ch)
    if (v < 0) return new Uint8Array(0)
    let wrap = v
    for (let i = 0; i < bytes.length; i++) { wrap += bytes[i] * 58; bytes[i] = wrap & 0xff; wrap >>= 8 }
    while (wrap > 0) { bytes.push(wrap & 0xff); wrap >>= 8 }
  }
  for (const ch of ss) { if (ch === '1') bytes.push(0); else break }
  return new Uint8Array(bytes.reverse())
}

/**
 * Old wallets return one signature, not a ready transaction. A Solana transaction: [number of signatures (compact-u16)][signatures of 64 bytes][message].
 * In the message the first N keys are signers (N in the header), and our key stands in one of these places: the signature goes into the slot with the same number.
 * A versioned message starts with the byte 0x80+version, legacy has none. If our key is not found among the signers we return null, not a corrupted transaction.
 */
export function insertSignature(transaction: Uint8Array, signature: Uint8Array, key: Uint8Array): Uint8Array | null {
  if (signature.length !== 64 || key.length !== 32) return null
  const compact = (oo: number): [number, number] => { let n = 0, shift = 0, i = oo; for (;;) { const bb = transaction[i++]; if (bb === undefined) return [0, i]; n |= (bb & 0x7f) << shift; if (!(bb & 0x80)) break; shift += 7 } return [n, i] }
  const [num, afterNumber] = compact(0)
  let mm = afterNumber + num * 64
  if (transaction[mm] !== undefined && (transaction[mm] & 0x80)) mm += 1
  const signers = transaction[mm]
  mm += 3
  const [keysCount, keysStart] = compact(mm)
  for (let i = 0; i < Math.min(signers, keysCount); i++) {
    const since = keysStart + i * 32
    if (Buffer.compare(Buffer.from(transaction.subarray(since, since + 32)), Buffer.from(key)) === 0) {
      const output = Uint8Array.from(transaction)
      output.set(signature, afterNumber + i * 64)
      return output
    }
  }
  return null
}
