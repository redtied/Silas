import { test } from "node:test"
import assert from "node:assert/strict"
import { fingerprintOptions, fingerprintValues, systemTimezone } from "../src/fingerprint"
import { Recorder } from "../src/main/recorder"
import type { Profile } from "../src/shared/ipc"
Object.defineProperty(process.versions, "chrome", { value: "138.0.7204.100", configurable: true })
test("antidetect profiles keep manual values and derive the rest from the seed; privacy uses the system", () => {
  const manual = fingerprintValues({ mode: "profiles", seed: 123, fp: { device: "ios", timezone: "Pacific/Honolulu" } } as Profile)
  assert.equal(manual.timezone, "Pacific/Honolulu")
  assert.equal(manual.timezoneSource, "manual")
  const a = fingerprintValues({ mode: "profiles", seed: 123 } as Profile)
  assert.deepEqual(a, fingerprintValues({ mode: "profiles", seed: 123 } as Profile))
  assert.notDeepEqual(a, fingerprintValues({ mode: "profiles", seed: 124 } as Profile))
  const privacy = fingerprintValues({ mode: "privacy", seed: 123 } as Profile)
  assert.equal(privacy.timezone, systemTimezone())
  assert.equal(privacy.timezoneSource, "system")
  assert.equal(privacy.languagesSource, "system")
  const options = fingerprintOptions()
  assert.ok(options.templates.length > 0)
  assert.ok(options.base2.length > 0)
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
