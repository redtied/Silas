import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTrustedFilePage, START_PAGES } from '../src/shared/trusted-page'

const root = 'file:///C:/Silas/dist/startpage/'
test('only exact internal pages of the application expose privileged bridges', () => {
  assert.equal(isTrustedFilePage(root + 'settings.html?section=pro#license', root, START_PAGES), true)
  assert.equal(isTrustedFilePage(root + 'error.html?url=https://example.test', root, START_PAGES), true)
  assert.equal(isTrustedFilePage('file:///C:/Downloads/startpage/settings.html', root, START_PAGES), false)
  assert.equal(isTrustedFilePage('https://example.test/startpage/settings.html', root, START_PAGES), false)
  assert.equal(isTrustedFilePage('file:///C:/Silas/dist/startpage-evil/settings.html', root, START_PAGES), false)
  assert.equal(isTrustedFilePage(root + 'settings.html.bak', root, START_PAGES), false)
  assert.equal(isTrustedFilePage(root + 'not-in-list.html', root, START_PAGES), false)
  assert.equal(isTrustedFilePage('file://remotehost/C:/Silas/dist/startpage/settings.html', root, START_PAGES), false)
})
