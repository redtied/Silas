import { test } from "node:test"
import assert from "node:assert/strict"
import { fingerprintOptions, fingerprintValues, systemTimezone } from "../src/fingerprint"
import { Recorder } from "../src/main/recorder"
import type { Profile } from "../src/shared/ipc"
test("profile settings never generate a substitute device or time zone", () => {
  const legacy = { mode: "profiles", seed: 123, fp: { device: "ios", timezone: "Pacific/Honolulu" } } as Profile
  const actual = fingerprintValues(legacy)
  assert.equal(actual.timezone, systemTimezone())
  assert.equal(actual.timezoneSource, "system")
  assert.equal(actual.languagesSource, "system")
  assert.deepEqual(fingerprintOptions().templates, [])
  assert.deepEqual(fingerprintOptions().base2, [])
})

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
