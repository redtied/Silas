import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { classifyExternalLink, ExternalAppConsent, handleExternalWindowOpen, guardAuxiliaryExternalNavigation, handleAuxiliaryWindowOpen } from '../src/main/external-app'

const flush = () => new Promise<void>(resolve => setImmediate(resolve))
const SYNTHETIC = 'mailto:qa@example.invalid'

test('ordinary browser routes remain browser navigations; unknown or malformed external protocols are blocked', () => {
  for (const url of ['https://synthetic.invalid/', 'http://synthetic.invalid/', 'about:blank', 'file:///synthetic.html', 'blob:https://synthetic.invalid/abc']) assert.equal(classifyExternalLink(url).kind, 'browser')
  for (const url of ['unknown:synthetic', 'unknown://[', 'mailto:qa@example.invalid\n', 'mailto:'+'x'.repeat(2048)]) assert.equal(classifyExternalLink(url).kind, 'blocked')
  assert.equal(classifyExternalLink(SYNTHETIC).kind, 'external')
})

test('external consent requires active authorization before and after the dialog; rapid reentry is consumed', async () => {
  let allowed = true, now = 1000, prompts = 0
  let answer: (approved: boolean) => void = () => {}
  const dispatched: string[] = []
  const gate = new ExternalAppConsent(() => { prompts++; return new Promise(resolve => { answer = resolve }) }, async url => { dispatched.push(url) }, () => now)
  assert.equal(gate.handle(1, 'https://synthetic.invalid/', () => true), false)
  assert.equal(gate.handle(1, 'unknown:synthetic', () => true), true)
  assert.equal(prompts, 0)
  allowed = false
  assert.equal(gate.handle(1, SYNTHETIC, () => allowed), true); assert.equal(prompts, 0)
  allowed = true
  assert.equal(gate.handle(1, SYNTHETIC, () => allowed), true); assert.equal(prompts, 1)
  now += 9000; gate.handle(1, SYNTHETIC, () => allowed); assert.equal(prompts, 1)
  answer(false); await flush(); assert.deepEqual(dispatched, [])
  gate.handle(1, SYNTHETIC, () => allowed); assert.equal(prompts, 1) // cooldown also applies after cancel
  now += 3000; gate.handle(1, SYNTHETIC, () => allowed); assert.equal(prompts, 2)
  allowed = false; answer(true); await flush(); assert.deepEqual(dispatched, [])
  allowed = true; now += 3000; gate.handle(1, SYNTHETIC, () => allowed); answer(true); await flush()
  assert.deepEqual(dispatched, [SYNTHETIC])
})

test('dialog preview omits credentials and query content; all actual dispatch remains mocked', () => {
  const result = classifyExternalLink('tg://user:secret@synthetic.invalid/path?token=secret#secret')
  assert.equal(result.kind, 'external')
  if (result.kind === 'external') assert.equal(result.link.destination, 'synthetic.invalid')
})

test('background window-open consumes external and unknown protocols without consent; preserves ordinary tab handling', () => {
  const requests: string[] = []
  const request = (url: string) => { requests.push(url); return classifyExternalLink(url).kind !== 'browser' }
  assert.equal(handleExternalWindowOpen(SYNTHETIC, 'background-tab', request), true)
  assert.equal(handleExternalWindowOpen('unknown:synthetic', 'background-tab', request), true)
  assert.deepEqual(requests, [])
  assert.equal(handleExternalWindowOpen('https://synthetic.invalid/', 'background-tab', request), false)
  assert.equal(handleExternalWindowOpen(SYNTHETIC, 'foreground-tab', request), true)
  assert.deepEqual(requests, ['https://synthetic.invalid/', SYNTHETIC])
})


test('auxiliary navigation guards consume external and unknown protocols, preserve browser navigation', () => {
  const wc = new EventEmitter()
  guardAuxiliaryExternalNavigation(wc as never)
  for (const name of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
    for (const url of [SYNTHETIC, 'unknown:synthetic', 'https://synthetic.invalid/', 'http://synthetic.invalid/', 'about:blank', 'blob:https://synthetic.invalid/a']) {
      let prevented = false
      wc.emit(name, { url, preventDefault: () => { prevented = true } }, url)
      assert.equal(prevented, classifyExternalLink(url).kind !== 'browser', `${name}: ${url}`)
    }
  }
})

test('auxiliary window-open forwards browser links only and denies new windows', () => {
  const forwarded: string[] = []
  for (const url of [SYNTHETIC, 'unknown:synthetic', 'http://synthetic.invalid/', 'https://synthetic.invalid/', 'about:blank']) {
    assert.deepEqual(handleAuxiliaryWindowOpen(url, target => forwarded.push(target)), { action: 'deny' })
  }
  assert.deepEqual(forwarded, ['http://synthetic.invalid/', 'https://synthetic.invalid/', 'about:blank'])
})
