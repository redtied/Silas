import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkStoredProxy } from '../src/main/proxy-routing'
import { capturePaymentRoute, captureSavedPaymentRoute, paymentRouteCurrent } from '../src/main/payment-route'
import type { Proxy } from '../src/shared/ipc'
import { Library } from '../src/main/proxies'

test('a library ID can only read the password for the exact existing endpoint', () => {
  const lib = Object.create(Library.prototype) as Library
  const entry = { id: 1, name: 'synthetic', type: 'socks5' as const, host: 'synthetic.test', port: 1080, login: 'qa', passwordEnc: 'synthetic' }
  lib.find = (id) => id === 1 ? entry : undefined
  let reads = 0
  lib.password = () => { reads++; return 'synthetic-test-password' }
  const exact: Proxy = { type: 'socks5', host: 'SYNTHETIC.TEST', port: 1080, login: 'qa', libraryId: 1 }
  for (const draft of [{ ...exact, type: 'http' as const }, { ...exact, host: 'other.test' }, { ...exact, port: 8080 }, { ...exact, login: 'other' }, { ...exact, libraryId: 2 }]) {
    assert.equal(lib.passwordFor(draft), null)
    assert.equal(lib.credentialUnavailable(draft), true)
  }
  assert.equal(reads, 0)
  assert.equal(lib.passwordFor(exact), 'synthetic-test-password')
  assert.equal(lib.credentialUnavailable(exact), false)
  lib.password = () => null
  assert.equal(lib.credentialUnavailable(exact), true)
  const noPassword = { ...entry, passwordEnc: undefined }
  lib.find = () => noPassword
  assert.equal(lib.credentialUnavailable(exact), false)
})

test('deleted, malformed or direct library entries never invoke a direct proxy diagnostic', async () => {
  let checks = 0, passwords = 0
  const store = new Map<number, Proxy>([
    [1, { type: 'http', host: 'synthetic.test', port: 8080 }],
    [2, { type: 'net', host: '', port: 0 }],
  ])
  const lookup = (id: number) => store.get(id)
  const password = (_id: number) => { passwords++; return 'synthetic' }
  const check = async (_proxy: Proxy, _secret: string | null) => { checks++; return { ok: true } }
  assert.equal(await checkStoredProxy(2, lookup, password, check), null)
  assert.equal(await checkStoredProxy(999, lookup, password, check), null)
  assert.equal(await checkStoredProxy('1', lookup, password, check), null)
  assert.equal(checks, 0)
  assert.equal(passwords, 0)
  assert.deepEqual(await checkStoredProxy(1, lookup, password, check), { ok: true })
  store.delete(1)
  assert.equal(await checkStoredProxy(1, lookup, password, check), null)
  assert.equal(checks, 1)
  assert.equal(passwords, 1)
})

test('payment route capture refuses unknown/deleted profile and invalidates any proxy change before dispatch', () => {
  const profiles = new Map<number, { id: number; proxy?: Proxy }>([
    [11, { id: 11, proxy: { type: 'socks5', host: 'synthetic.test', port: 1080 } }],
    [22, { id: 22 }],
  ])
  const find = (id: number) => profiles.get(id)
  assert.equal(capturePaymentRoute(-1, find), null)
  assert.equal(capturePaymentRoute(999, find), null)
  assert.equal(capturePaymentRoute(0, find)?.via, 0)
  const protectedRoute = capturePaymentRoute(11, find)!
  const directRoute = capturePaymentRoute(22, find)!
  assert.equal(protectedRoute.via, 11)
  assert.equal(directRoute.via, 0)
  assert.equal(paymentRouteCurrent(protectedRoute, find), true)
  profiles.set(11, { id: 11 })
  assert.equal(paymentRouteCurrent(protectedRoute, find), false)
  assert.equal(captureSavedPaymentRoute(11, find), null)
  profiles.set(22, { id: 22, proxy: { type: 'http', host: 'new.test', port: 8000 } })
  assert.equal(paymentRouteCurrent(directRoute, find), false)
  const next = captureSavedPaymentRoute(22, find)!
  assert.equal(next.via, 22)
  profiles.delete(22)
  assert.equal(paymentRouteCurrent(next, find), false)
  assert.equal(captureSavedPaymentRoute(22, find), null)
  assert.equal(captureSavedPaymentRoute(-1, find), null)
})
