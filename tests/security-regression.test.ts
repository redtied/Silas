// Regression tests for CodeQL findings. All wallet and Bitcoin requests below are synthetic and local.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCipheriv, createHash, scryptSync, webcrypto } from 'node:crypto'
import { write, extract, readHeader, MAGIC } from '../src/main/backup-core'
import { walletProvider } from '../src/preload/eip1193'
import { solanaProvider } from '../src/preload/solana'
import { escapeCssString } from '../src/preload/recorder'
import { btcWatcher } from '../worker/src/chains/btc'
import type { DepositAsset, Env } from '../worker/src/coins'

const meta = { type: 'full' as const, created: 1, profilesCount: 1, withData: true, withSecrets: true }

function makeLegacyArchive(password: string, payload: Buffer, overrides: Record<string, unknown> = {}) {
  const salt = Buffer.alloc(16, 5)
  const cipherParams = { salt: salt.toString('base64'), N: 2 ** 15, r: 8, p: 1, ...overrides }
  // An archive generated exactly as the previous v1 writer did, before the new scrypt parameters.
  const key = scryptSync(password, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  const cipher = createCipheriv('aes-256-gcm', key, Buffer.alloc(12))
  cipher.setAAD(Buffer.from([1]))
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()])
  const framed = Buffer.alloc(5); framed.writeUInt32LE(encrypted.length); framed[4] = 1
  const manifest = { format: 'silas-backup', version: 1, ...meta, files: [{ pathName: '_secrets.json', size: payload.length }], cipher: cipherParams }
  const header = Buffer.from(JSON.stringify(manifest)), length = Buffer.alloc(4)
  length.writeUInt32LE(header.length)
  const body = Buffer.concat([MAGIC, length, header, framed, encrypted, cipher.getAuthTag()])
  return Buffer.concat([body, createHash('sha256').update(body).digest()])
}

test('encrypted backup v1: newly generated archives use stronger KDF; old v1 archive still extracts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-security-bk-'))
  try {
    const payload = Buffer.from(JSON.stringify({ onlySynthetic: 'test-secret-not-a-real-password' }))
    const password = 'test-passphrase'
    const old = join(dir, 'old.silasbackup')
    writeFileSync(old, makeLegacyArchive(password, payload))
    await extract(old, join(dir, 'old-output'), password)
    assert.deepEqual(readFileSync(join(dir, 'old-output', '_secrets.json')), payload)
    const fresh = join(dir, 'new.silasbackup')
    await write(fresh, meta, [{ pathName: '_secrets.json', data: payload, size: payload.length }], password)
    const { manifest } = await readHeader(fresh)
    assert.equal(manifest.version, 1)
    assert.equal(manifest.cipher?.N, 2 ** 17)
    assert.equal(manifest.cipher?.r, 8)
    assert.equal(manifest.cipher?.p, 1)
    assert.equal(manifest.cipher?.aad, 1)
    const bytes = readFileSync(fresh)
    assert.equal(bytes.includes(payload), false)
    assert.deepEqual(createHash('sha256').update(bytes.subarray(0, -32)).digest(), bytes.subarray(-32))
    await extract(fresh, join(dir, 'new-output'), password)
    assert.deepEqual(readFileSync(join(dir, 'new-output', '_secrets.json')), payload)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('encrypted backup header is authenticated against tampering and downgrade', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-header-auth-'))
  try {
    const file = join(dir, 'original.silasbackup'), password = 'synthetic-password'
    const a = Buffer.from('synthetic-a'), b = Buffer.from('synthetic-b')
    await write(file, meta, [{ pathName: 'a.json', data: a, size: a.length }, { pathName: 'b.json', data: b, size: b.length }], password)
    const bytes = readFileSync(file), headerLength = bytes.readUInt32LE(8), body = bytes.subarray(12 + headerLength, -32)
    for (const [i, tamper] of [
      (m: any) => { m.files.reverse() },
      (m: any) => { m.created++ },
      (m: any) => { delete m.cipher.aad },
    ].entries()) {
      const manifest = JSON.parse(bytes.subarray(12, 12 + headerLength).toString('utf8')); tamper(manifest)
      const hdr = Buffer.from(JSON.stringify(manifest)), len = Buffer.alloc(4); len.writeUInt32LE(hdr.length)
      const changed = Buffer.concat([MAGIC, len, hdr, body]); const altered = join(dir, `tampered-${i}.silasbackup`)
      writeFileSync(altered, Buffer.concat([changed, createHash('sha256').update(changed).digest()]))
      await assert.rejects(() => extract(altered, join(dir, `tampered-${i}`), password), { code: 'password' })
    }
    await assert.rejects(() => write(join(dir, 'empty.silasbackup'), meta, [], password), { code: 'damaged' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('backup: refuses secrets without encryption and rejects excessive/untrusted KDF parameters', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-security-bk-'))
  try {
    const path = join(dir, 'bad.silasbackup'), payload = Buffer.from('{"synthetic":true}')
    await assert.rejects(() => write(path, meta, [{ pathName: '_secrets.json', data: payload, size: payload.length }]), { code: 'password' })
    assert.equal(existsSync(path), false)
    assert.equal(existsSync(path + '.part'), false)
    for (const bad of [{ N: 2 ** 29 }, { N: 100 }, { p: 2 ** 30 }, { r: -1 }, { salt: '!!!' }]) {
      writeFileSync(path, makeLegacyArchive('test-passphrase', payload, bad))
      await assert.rejects(() => extract(path, join(dir, 'never'), 'test-passphrase'), { code: 'damaged' })
      assert.equal(existsSync(join(dir, 'never')), false)
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('EIP provider remains self-contained when serialized and uses secure request IDs and UUID v4 fallback', async () => {
  const bridge = 'test-eip-'
  const window = new EventTarget() as EventTarget & { ethereum: { request(a: {method: string}): Promise<unknown> } }
  const crypto = { getRandomValues: (b: Uint8Array) => webcrypto.getRandomValues(b) }
  const ids: string[] = []
  let uuid = ''
  window.addEventListener('eip6963:announceProvider', e => { uuid = (e as CustomEvent).detail.info.uuid })
  window.addEventListener(bridge + 'req', e => {
    const r = JSON.parse((e as CustomEvent).detail)
    ids.push(r.uid)
    window.dispatchEvent(new CustomEvent(bridge + r.uid, { detail: JSON.stringify({ result: '0x1' }) }))
  })
  // No randomUUID, just as on an insecure origin. This is the same serialization path as page.ts.
  Function('window', 'crypto', '(' + walletProvider.toString() + ')(' + JSON.stringify(bridge) + ', "0x1", "")')(window, crypto)
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(await window.ethereum.request({ method: 'eth_chainId' }), '0x1')
  assert.equal(await window.ethereum.request({ method: 'eth_chainId' }), '0x1')
  assert.equal(ids.length, 2)
  assert.match(ids[0], /^r1-[0-9a-f]{32}$/)
  assert.match(ids[1], /^r2-[0-9a-f]{32}$/)
  assert.notEqual(ids[0].slice(3), ids[1].slice(3))
})

test('Solana provider remains self-contained and request IDs use a secure token', async () => {
  const bridge = 'test-sol-'
  const window = new EventTarget() as EventTarget & { solana: { connect(): Promise<{publicKey: unknown}> } }
  const ids: string[] = []
  const crypto = { getRandomValues: (b: Uint8Array) => webcrypto.getRandomValues(b) }
  window.addEventListener(bridge + 'req', e => {
    const r = JSON.parse((e as CustomEvent).detail)
    ids.push(r.uid)
    window.dispatchEvent(new CustomEvent(bridge + r.uid, { detail: JSON.stringify({ result: { address: '11111111111111111111111111111111' } }) }))
  })
  Function('window', 'crypto', '(' + solanaProvider.toString() + ')(' + JSON.stringify(bridge) + ', "")')(window, crypto)
  assert.ok((await window.solana.connect()).publicKey)
  assert.match(ids[0], /^s1-[0-9a-f]{32}$/)
})

test('recorder quoted CSS attribute escaping handles backslashes, quotes, and line breaks', () => {
  assert.equal(escapeCssString('plain text'), 'plain text')
  assert.equal(escapeCssString('a"b\\c\n\t\r'), 'a\\"b\\\\c\\a \\9 \\d ')
  assert.equal(escapeCssString('\x00\x7f'), '\uFFFD\\7f ')
})

test('Bitcoin endpoint trimming removes only trailing slashes and handles a long slash-only value linearly', async () => {
  const asset = { contract: null, confirmations: 1 } as unknown as DepositAsset
  const previous = globalThis.fetch
  const urls: string[] = []
  globalThis.fetch = async (input) => { urls.push(String(input)); return new Response('100', { status: 200 }) }
  try {
    for (const value of [' https://unit.invalid/api//// ', '/'.repeat(100000)]) {
      const watcher = btcWatcher([asset], 'synthetic', { ESPLORA_API_BASE: value } as Env, () => {})
      const result = await watcher.poll('100')
      assert.equal(result.transfers.length, 0)
    }
  } finally { globalThis.fetch = previous }
  assert.deepEqual(urls, ['https://unit.invalid/api/blocks/tip/height', 'https://blockstream.info/api/blocks/tip/height'])
})
