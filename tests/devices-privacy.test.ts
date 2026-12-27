import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute, sep } from 'node:path'
import { Devices } from '../src/main/devices'
import { keyFromString, publicKey, signIt, verifyEvent } from '../src/main/nostr'

// No real relays, network, account number, or host identity: all SDK events
// are synthesized and the device name/UID exist before constructing Devices.
async function fixture(run: (device: Devices, account: { number: string | null }, fake: { reads: number; writes: number; mode: 'none' | 'partial' | 'empty' }) => Promise<void>): Promise<void> {
  const root = realpathSync(tmpdir())
  const dir = mkdtempSync(join(root, 'silas-device-test-'))
  const previous = process.env.SILAS_TEST_DIR
  const originalSocket = globalThis.WebSocket
  const fake = { reads: 0, writes: 0, mode: 'none' as 'none' | 'partial' | 'empty' }
  class LocalMockSocket {
    onopen?: () => void
    onclose?: () => void
    onmessage?: (event: { data: string }) => void
    closed = false
    constructor(_url: string) { queueMicrotask(() => this.onopen?.()) }
    send(value: string) {
      const request = JSON.parse(value)
      if (request[0] === 'REQ') {
        const index = fake.reads++
        queueMicrotask(() => {
          if (fake.mode === 'empty' || (fake.mode === 'partial' && index % 3 === 0)) this.onmessage?.({ data: JSON.stringify(['EOSE', 'silas-dev']) })
          this.close()
        })
      } else if (request[0] === 'EVENT') {
        fake.writes++
        queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(['OK', request[1].id, true]) }))
      }
    }
    close() { if (!this.closed) { this.closed = true; queueMicrotask(() => this.onclose?.()) } }
  }
  try {
    process.env.SILAS_TEST_DIR = dir
    writeFileSync(join(dir, 'device.json'), JSON.stringify({ uid: '0123456789abcdef', nameText: 'synthetic-device' }))
    globalThis.WebSocket = LocalMockSocket as unknown as typeof WebSocket
    const account = { number: '0000000000000000' as string | null }
    await run(new Devices(() => account.number), account, fake)
  } finally {
    globalThis.WebSocket = originalSocket
    if (previous === undefined) delete process.env.SILAS_TEST_DIR
    else process.env.SILAS_TEST_DIR = previous
    const path = relative(root, realpathSync(dir))
    assert.ok(path.startsWith('silas-device-test-') && !isAbsolute(path) && !path.includes(sep))
    rmSync(dir, { recursive: true, force: true })
  }
}

test('connection open without a valid EOSE or a partial empty result never writes an account record', async () => {
  await fixture(async (device, _account, fake) => {
    assert.equal((await device.checkIn()).link3, false)
    assert.equal(fake.reads, 3)
    assert.equal(fake.writes, 0)
    fake.mode = 'partial'
    assert.equal((await device.checkIn()).link3, false)
    assert.equal(fake.writes, 0)
    fake.mode = 'empty'
    assert.equal((await device.checkIn()).list.length, 1)
    assert.ok(fake.writes > 0) // every mock answered EOSE; a new record can be created
    const before = fake.writes
    fake.mode = 'none'
    const cached = await device.checkIn()
    assert.equal(cached.link3, false)
    assert.equal(cached.list.length, 1)
    assert.equal(fake.writes, before)
    assert.deepEqual(await device.kick('1111111111111111'), { error: 'devs.noLink' })
    assert.equal(fake.writes, before)
  })
})

test('cached redraw and repeated background refresh never form a relay request loop; account switch clears cache', async () => {
  await fixture(async (device, account, fake) => {
    fake.mode = 'empty'
    const done = new Promise<void>((resolve) => { device.onUpdate = resolve })
    device.refreshInBackground()
    device.refreshInBackground()
    await done
    const reads = fake.reads
    for (let i = 0; i < 10; i++) { assert.equal(device.state().list.length, 1); device.refreshInBackground() }
    assert.equal(fake.reads, reads)
    account.number = '0000000000000001'
    assert.equal(device.state().list.length, 0)
    assert.equal(device.state().link3, false)
    account.number = null
    assert.equal(device.state().list.length, 0)
    assert.equal(fake.reads, reads)
  })
})

test('signed synthetic Nostr device record detects a forged timestamp or content', () => {
  const key = keyFromString('synthetic-device-test', 'synthetic-not-an-account')
  const event = signIt(key, { pubkey: publicKey(key), created_at: 20, kind: 30078, tags: [['d', 'silas-devices']], content: 'synthetic' })
  assert.equal(verifyEvent(event), true)
  assert.equal(verifyEvent({ ...event, created_at: 21 }), false)
  assert.equal(verifyEvent({ ...event, content: 'changed' }), false)
})

test('signout and same-number re-entry invalidate all pending relay sockets before late callbacks', async () => {
  await fixture(async (device, account) => {
    class PendingSocket {
      static all: PendingSocket[] = []
      closed = false
      sent = 0
      onopen?: () => void
      onclose?: () => void
      onmessage?: (event: {data: string}) => void
      constructor(_url: string) { PendingSocket.all.push(this) }
      close() { this.closed = true; this.onclose?.() }
      send(_message: string) { this.sent++ }
    }
    globalThis.WebSocket = PendingSocket as unknown as typeof WebSocket
    const signedIn = account.number
    const pending = device.checkIn()
    const old = [...PendingSocket.all]
    assert.equal(old.length, 3)
    account.number = null
    device.state()
    account.number = signedIn
    device.state()
    for (const socket of old) { socket.onopen?.(); socket.onmessage?.({data: JSON.stringify(['EOSE','silas-dev'])}) }
    assert.ok(old.every(socket => socket.closed && socket.sent === 0))
    await pending
    assert.equal(PendingSocket.all.length, 3)
  })
})

test('explicit stop cancels pending publication, late write callbacks, and old onUpdate notification', async () => {
  await fixture(async (device, account) => {
    class Socket {
      static all: Socket[] = []
      closed = false
      sent: unknown[][] = []
      onopen?: () => void
      onclose?: () => void
      onmessage?: (event: {data: string}) => void
      constructor(_url: string) { Socket.all.push(this) }
      close() { this.closed = true; this.onclose?.() }
      send(message: string) { this.sent.push(JSON.parse(message)) }
    }
    globalThis.WebSocket = Socket as unknown as typeof WebSocket
    let updates = 0
    device.onUpdate = () => { updates++ }
    device.refreshInBackground()
    const reads = [...Socket.all]
    for (const socket of reads) { socket.onopen?.(); socket.onmessage?.({data: JSON.stringify(['EOSE','silas-dev'])}) }
    await new Promise<void>(resolve => setImmediate(resolve))
    const writes = Socket.all.slice(3)
    assert.equal(writes.length, 3)
    // One authorized relay opens before the sign-out; the two delayed ones must not send.
    writes[0].onopen?.(); assert.equal(writes[0].sent.length, 1)
    const savedNumber = account.number
    account.number = null; device.stop(); account.number = savedNumber
    for (const socket of writes.slice(1)) socket.onopen?.()
    assert.ok(writes.every(socket => socket.closed))
    assert.ok(writes.slice(1).every(socket => socket.sent.length === 0))
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(updates, 0)
    assert.equal(device.state().list.length, 0)
  })
})
