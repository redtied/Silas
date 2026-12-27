import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasExplicitUserDataDir } from '../src/main/default-browser'

test('isolated user-data-dir launches do not register as the installed Windows browser', () => {
  assert.equal(hasExplicitUserDataDir(['Silas.exe','--user-data-dir=C:/qa/data']),true)
  assert.equal(hasExplicitUserDataDir(['Silas.exe','--user-data-dir','C:/qa/data']),true)
  assert.equal(hasExplicitUserDataDir(['Silas.exe','https://example.test/']),false)
  assert.equal(hasExplicitUserDataDir(['Silas.exe','--user-data-directory']),false)
})
