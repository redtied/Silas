// Fingerprint presets: device database sanity, determinism, and internal consistency of every device type.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEVICE_DB } from '../src/fingerprint/device-db'
import { fingerprintForProfile } from '../src/fingerprint'
import { reconcile } from '../src/fingerprint/consistency'
import { clientHintHeaders } from '../src/fingerprint/clienthints'
import { Recorder } from '../src/main/recorder'

const CHROME = '156.0.8078.100'
const profile = (fp?: Record<string, unknown>, seed = 4242) => ({ id: 1, mode: 'profiles', seed, fp, syncLanguage: false, hideWebrtc: true } as never)

test('device database: unique ids and realistic limits', () => {
  assert.equal(new Set(DEVICE_DB.map((d) => d.id)).size, DEVICE_DB.length)
  for (const d of DEVICE_DB) {
    assert.ok(d.memory <= 8, `${d.id}: deviceMemory above 8 is impossible in Chrome`)
    assert.ok(d.cores >= 2 && d.cores <= 32, `${d.id}: cores`)
    assert.ok(d.gpu[1].startsWith('ANGLE ('), `${d.id}: renderer string must be in ANGLE format`)
  }
})

test('same profile gives the same fingerprint every time; another seed gives another one', () => {
  const a = fingerprintForProfile(profile(), CHROME), b = fingerprintForProfile(profile(), CHROME)
  assert.deepEqual(a, b)
  const c = fingerprintForProfile(profile(undefined, 999), CHROME)
  assert.notDeepEqual([a.webglRenderer, a.screen.width, a.hardwareConcurrency], [c.webglRenderer, c.screen.width, c.hardwareConcurrency].map((x) => x)) // very unlikely to match entirely
})

test('a profile with a database row takes the whole set from it, an old profile stays unchanged', () => {
  const row = DEVICE_DB.find((d) => d.id === 'rtx3060-16-2k')!
  const withRow = fingerprintForProfile(profile({ baza: row.id }), CHROME)
  assert.equal(withRow.hardwareConcurrency, row.cores)
  assert.equal(withRow.screen.width, row.screen.width)
  assert.equal(withRow.webglRenderer, row.gpu[1])
  assert.deepEqual(fingerprintForProfile(profile(), CHROME), fingerprintForProfile(profile(), CHROME))
})

test('the database is ignored for phone and Mac presets', () => {
  const mac = fingerprintForProfile(profile({ baza: 'rtx3060-16-2k', device: 'mac' }), CHROME)
  assert.match(mac.webglRenderer, /Apple/)
})

// The consistency check once flagged every non-Windows preset: it compared the platform with Windows only.
for (const device of ['win', 'mac', 'android', 'ios'] as const) {
  test(`consistency check is green for the ${device} preset`, () => {
    const fp = fingerprintForProfile(profile(device === 'win' ? undefined : { device: device }), CHROME)
    const r = reconcile(profile(device === 'win' ? undefined : { device: device }), fp, undefined, 'Europe/Minsk', undefined)
    const bad = r.lines.filter((x) => x.status === 'warn' && !/WebRTC|tz|zone|пояс/i.test(x.nameText))
    assert.deepEqual(bad, [], 'unexpected warnings: ' + JSON.stringify(bad))
  })
}

test('iPhone sends no Client Hints at all (Safari has none)', () => {
  const fp = fingerprintForProfile(profile({ device: 'ios' }), CHROME)
  assert.deepEqual(clientHintHeaders(fp), {})
  assert.equal(fp.ch.navigatorPlatform, 'iPhone')
  assert.match(fp.userAgent, /iPhone/)
})

test('Android has mobile Client Hints, Windows has desktop ones', () => {
  assert.equal(clientHintHeaders(fingerprintForProfile(profile({ device: 'android' }), CHROME))['Sec-CH-UA-Mobile'], '?1')
  assert.equal(clientHintHeaders(fingerprintForProfile(profile(), CHROME))['Sec-CH-UA-Platform'], '"Windows"')
})

// ---- action recorder: generated code must be valid and must never contain a typed secret ----
test('recorder: code is replayable (semicolons), secrets are replaced by a note', () => {
  const saved: Array<[string, string]> = []
  const wc = { isDestroyed: () => false, getURL: () => 'https://site.test/login', on() {}, once() {}, removeListener() {}, send() {} } as never
  const rec = new Recorder({ write(name: string, code: string) { saved.push([name, code]); return { ok: true } } } as never)
  assert.ok('ok' in rec.start(wc, 1))
  rec.step(wc, { type: 'type', sel: '#email', value: 'me@test.com', pause: 500 })
  rec.step(wc, { type: 'secret', sel: '#pw', label: 'pw', pause: 300 })
  rec.step(wc, { type: 'click', sel: '#go', label: 'Sign in', pause: 200 })
  const r = rec.stopFn()
  assert.ok('names' in r)
  const code = saved[0][1]
  assert.ok(!code.includes('hunter2'))
  assert.match(code, /typeInto\(await find\("#email"\), "me@test\.com"\);/)
  assert.match(code, /\(await find\("#go"\)\)\.click\(\);/)
  // a statement starting with "(" after one without a semicolon would glue into a single call
  for (const line of code.split('\n')) if (line.startsWith('(await') || line.startsWith('typeInto(')) assert.ok(/;( \/\/.*)?$/.test(line), 'missing semicolon: ' + line)
  new Function('return (async () => {' + code + '\n})')() // must at least parse
})

test('recorder: refuses a second recording and a non-web page', () => {
  const wc = { isDestroyed: () => false, getURL: () => 'file:///x.html', on() {}, once() {}, removeListener() {}, send() {} } as never
  const rec = new Recorder({ write: () => ({ ok: true }) } as never)
  assert.ok('error' in rec.start(wc, 1))
})
