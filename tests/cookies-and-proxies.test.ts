// Cookie import parsing (JSON and Netscape) and proxy line parsing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCookies } from '../src/shared/cookies-parse'
import { parseLine } from '../src/main/proxies'

test('EditThisCookie JSON: httpOnly, sameSite and dotted domains survive', () => {
  const json = JSON.stringify([
    { domain: '.example.com', name: 'sid', value: 'abc', path: '/', secure: true, httpOnly: true, sameSite: 'lax', expirationDate: 4102444800 },
    { domain: 'example.com', name: 'pref', value: '1', path: '/', session: true },
  ])
  const r = parseCookies(json)
  assert.equal(r.format, 'json')
  assert.equal(r.errors.length, 0)
  assert.equal(r.records.length, 2)
  assert.equal(r.records[0].httpOnly, true)
  assert.equal(r.records[0].domain, '.example.com')
})

test('Netscape format: zero expiry means a session cookie', () => {
  const txt = ['# Netscape HTTP Cookie File', '.example.com\tTRUE\t/\tTRUE\t4102444800\tsid\tabc', '.example.com\tTRUE\t/\tFALSE\t0\tsess\txyz'].join('\n')
  const r = parseCookies(txt)
  assert.equal(r.format, 'netscape')
  assert.equal(r.records.length, 2)
  assert.equal(r.records[1].expirationDate, undefined)
})

test('garbage input produces an error, not a crash', () => {
  const r = parseCookies('this is not cookies at all')
  assert.equal(r.records.length, 0)
  assert.ok(r.errors.length > 0)
})

test('proxy line: host:port', () => {
  assert.deepEqual(parseLine('1.2.3.4:8080'), { host: '1.2.3.4', port: 8080, type: 'http' })
})

test('proxy line: host:port:login:password, the password may contain colons', () => {
  assert.deepEqual(parseLine('proxy.example.com:1080:user:pa:ss'), { host: 'proxy.example.com', port: 1080, type: 'http', login: 'user', password: 'pa:ss' })
})

test('proxy line: socks5 scheme is recognised', () => {
  const r = parseLine('socks5://9.9.9.9:1080')
  assert.ok(typeof r === 'object' && r.type === 'socks5')
})

test('proxy line: bad port and bad host return an error text', () => {
  assert.equal(typeof parseLine('1.2.3.4:99999'), 'string')
  assert.equal(typeof parseLine('1.2.3.4:abc'), 'string')
  assert.equal(typeof parseLine('bad host!:80'), 'string')
  assert.equal(typeof parseLine('just-a-word'), 'string')
})
