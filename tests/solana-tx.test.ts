// Solana helpers: base58 and signature insertion into a serialized transaction.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toBase58, fromBase58, insertSignature } from '../src/main/solana-tx'

const key = new Uint8Array(32).fill(7)
const other = new Uint8Array(32).fill(9)
const blockhash = Buffer.alloc(32, 5)

// message: header [signers, readonlySigned, readonlyUnsigned], compact count of keys, keys, blockhash, 0 instructions
const message = (signers: number, versioned: boolean) => Buffer.concat([
  Buffer.from(versioned ? [0x80] : []), Buffer.from([signers, 0, 1, 3]), Buffer.from(other), Buffer.from(key), Buffer.alloc(32, 1), blockhash, Buffer.from([0]),
])
const tx = (signers: number, versioned: boolean) => Buffer.concat([Buffer.from([signers]), Buffer.alloc(signers * 64), message(signers, versioned)])

test('base58 round trip, including leading zeros', () => {
  const address = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
  assert.equal(toBase58(fromBase58(address)), address)
  assert.equal(fromBase58(address).length, 32)
  assert.equal(toBase58(new Uint8Array([0, 0, 1])), '112')
  assert.deepEqual(Array.from(fromBase58('112')), [0, 0, 1])
})

test('base58 rejects characters outside the alphabet', () => {
  assert.equal(fromBase58('0OIl').length, 0)
})

test('legacy transaction: the signature lands in the slot of our key', () => {
  const sig = new Uint8Array(64).fill(0xab)
  const signed = insertSignature(tx(2, false), sig, key)
  assert.ok(signed)
  assert.equal(signed!.length, tx(2, false).length)
  assert.deepEqual(Array.from(signed!.subarray(1, 65)), new Array(64).fill(0)) // slot 0 untouched
  assert.deepEqual(Array.from(signed!.subarray(65, 129)), Array.from(sig)) // slot 1 is ours
})

test('versioned (v0) transaction is handled too', () => {
  const sig = new Uint8Array(64).fill(0xcd)
  const signed = insertSignature(tx(2, true), sig, key)
  assert.ok(signed)
  assert.deepEqual(Array.from(signed!.subarray(65, 129)), Array.from(sig))
})

test('a key that is not among the signers returns null, never a corrupted transaction', () => {
  assert.equal(insertSignature(tx(2, false), new Uint8Array(64), new Uint8Array(32).fill(3)), null)
  assert.equal(insertSignature(tx(1, false), new Uint8Array(64), key), null) // our key is at index 1 but only one signer
})

test('wrong signature or key length is rejected', () => {
  assert.equal(insertSignature(tx(2, false), new Uint8Array(10), key), null)
  assert.equal(insertSignature(tx(2, false), new Uint8Array(64), new Uint8Array(5)), null)
})
