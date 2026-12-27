import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fieldKind } from '../src/preload/passwords'

function field(type: string, autocomplete: string, labels = '') {
  return { type, name: labels, id: '', placeholder: '', getAttribute: (key: string) => key === 'autocomplete' ? autocomplete : null }
}

test('autofill recognizes standard autocomplete tokens on generic text inputs', () => {
  assert.equal(fieldKind(field('text', 'email')), 'email')
  assert.equal(fieldKind(field('text', 'section-account email')), 'email')
  assert.equal(fieldKind(field('text', 'tel')), 'tel')
  assert.equal(fieldKind(field('text', 'section-main tel-national')), 'tel')
  assert.equal(fieldKind(field('text', 'username')), 'nick')
})
test('autofill leaves unrelated plain fields alone', () => {
  assert.equal(fieldKind(field('text', 'one-time-code')), null)
  assert.equal(fieldKind(field('text', 'notemail')), null)
  assert.equal(fieldKind(field('number', 'tel')), null)
  assert.equal(fieldKind(field('password', 'current-password')), 'password')
})
