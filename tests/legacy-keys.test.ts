// Reading files written by older Silas versions (Russian property names) and by the current one (English names).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renameLegacyKeys, LEGACY_KEYS } from '../src/shared/legacy-keys'

test('legacy Russian keys are renamed, nested objects and arrays included', () => {
  const old = { 'профили': [{ 'имя': 'A', 'ошибка': null }], 'окна': [] }
  const now = renameLegacyKeys<Record<string, unknown>>(old)
  assert.deepEqual(Object.keys(now).sort(), ['profiles', 'windows'])
  assert.deepEqual(now.profiles, [{ nameText: 'A', error: null }])
})

test('files that are already in the new format pass through unchanged', () => {
  const current = { profiles: [{ nameText: 'A', url: 'https://x' }], 'ключ-не-из-таблицы': 1 }
  assert.deepEqual(renameLegacyKeys(current), current)
})

test('values and string data are never touched, only object keys', () => {
  assert.deepEqual(renameLegacyKeys({ title: 'профили', list: ['имя'] }), { title: 'профили', list: ['имя'] })
})

test('no two Russian (Cyrillic) legacy keys collapse into one English key', () => {
  // The transliterated keys may share a target (new and new are both "new"), they live in different objects; the Cyrillic ones must stay one-to-one.
  const values = Object.entries(LEGACY_KEYS).filter(([k]) => /[Ѐ-ӿ]/.test(k)).map(([, v]) => v)
  assert.equal(new Set(values).size, values.length)
})

test('transliterated keys and enum values of older files are renamed', () => {
  const out = renameLegacyKeys({ tokens: { a: 1 }, motif: 'rain', mode: 'privacy', proxy: { tip: 'socks5', host: 'h' }, mode: 'share' })
  assert.deepEqual(out, { tokens: { a: 1 }, motif: 'rain', mode: 'share', proxy: { type: 'socks5', host: 'h' } })
})

test('legacy import ignores prototype-mutating names recursively', () => {
  const malicious = JSON.parse('{"__proto__":{"isAdmin":true},"constructor":{"prototype":{"isAdmin":true}},"profiles":[{"prototype":{"inherited":true},"nameText":"A"}]}')
  const result = renameLegacyKeys(malicious)
  assert.equal(Object.getPrototypeOf(result), Object.prototype)
  assert.equal(result.isAdmin, undefined)
  assert.equal(Object.getPrototypeOf(result.profiles[0]), Object.prototype)
  assert.deepEqual(result, { profiles: [{ nameText: 'A' }] })
})


test('legacy conversion preserves ordinary own keys and last-entry precedence', () => {
  const result = renameLegacyKeys({ 'имя': 'old', nameText: 'new', nested: { customField: 42 } })
  assert.deepEqual(result, { nameText: 'new', nested: { customField: 42 } })
  assert.equal(Object.getPrototypeOf(result), Object.prototype)
  assert.equal(Object.hasOwn(result, 'nameText'), true)
})
