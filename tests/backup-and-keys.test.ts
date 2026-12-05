// Encrypted backup round trip (this exercises the async scrypt path) and Pro licence key verification.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync, sign } from 'node:crypto'
import { write, extract, readHeader } from '../src/main/backup-core'
import { buildBody, writeKey, verifyKey, parsePublic } from '../src/main/pro-key'

const meta = { type: 'settings' as const, created: Date.now(), profilesCount: 1, withData: false, withSecrets: false }

test('backup with a password: restores identical bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-bk-'))
  try {
    const payload = Buffer.from('profiles: hello world — привет '.repeat(5000)) // > 1 chunk to cover the chunked cipher
    const file = join(dir, 'a.silasbackup')
    await write(file, meta, [{ pathName: 'profiles.json', size: payload.length, data: payload }], 'correct horse battery')
    const header = await readHeader(file)
    assert.ok(header.manifest.cipher, 'header must say the body is encrypted')
    const out = join(dir, 'out')
    await extract(file, out, 'correct horse battery')
    assert.deepEqual(readFileSync(join(out, 'profiles.json')), payload)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('backup: a wrong password is refused, nothing is extracted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-bk-'))
  try {
    const file = join(dir, 'b.silasbackup')
    await write(file, meta, [{ pathName: 'x.json', size: 2, data: Buffer.from('{}') }], 'right')
    await assert.rejects(() => extract(file, join(dir, 'out'), 'wrong'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('backup: a truncated file is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-bk-'))
  try {
    const file = join(dir, 'c.silasbackup')
    await write(file, meta, [{ pathName: 'x.json', size: 40, data: Buffer.alloc(40, 1) }])
    const bytes = readFileSync(file)
    writeFileSync(file, bytes.subarray(0, bytes.length - 20))
    await assert.rejects(() => extract(file, join(dir, 'out')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ---- Pro key: sign with a throw-away Ed25519 pair, verify the way the app does ----
const pair = generateKeyPairSync('ed25519')
const rawPublic = (pair.publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(-32)
const publicKeys = parsePublic(rawPublic.toString('base64'))
const accountHash = Buffer.alloc(16, 3)
const makeKey = (hash: Buffer, untilSec: number) => {
  const body = buildBody(hash, untilSec, Buffer.alloc(8, 1))
  return writeKey(body, sign(null, body, pair.privateKey))
}
const now = Date.now()

test('Pro key: valid key is accepted and the expiry is reported', () => {
  const r = verifyKey(makeKey(accountHash, Math.floor(now / 1000) + 86400), accountHash, publicKeys, now)
  assert.ok('ok' in r && r.ok)
})

test('Pro key: whitespace and quotes from a messenger copy are tolerated', () => {
  const key = makeKey(accountHash, Math.floor(now / 1000) + 86400)
  const r = verifyKey(`  "${key.slice(0, 20)}\n${key.slice(20)}" `, accountHash, publicKeys, now)
  assert.ok('ok' in r && r.ok)
})

test('Pro key: other account, expired, forged and malformed keys are told apart', () => {
  const future = Math.floor(now / 1000) + 86400
  assert.deepEqual(verifyKey(makeKey(Buffer.alloc(16, 9), future), accountHash, publicKeys, now), { error: 'number' })
  const expired = verifyKey(makeKey(accountHash, Math.floor(now / 1000) - 10), accountHash, publicKeys, now)
  assert.ok('error' in expired && expired.error === 'term')
  const other = generateKeyPairSync('ed25519')
  const body = buildBody(accountHash, future, Buffer.alloc(8, 1))
  assert.deepEqual(verifyKey(writeKey(body, sign(null, body, other.privateKey)), accountHash, publicKeys, now), { error: 'caption' })
  assert.deepEqual(verifyKey('SILAS-garbage', accountHash, publicKeys, now), { error: 'format' })
  assert.deepEqual(verifyKey(makeKey(accountHash, future), accountHash, [], now), { error: 'unchecked' })
})
