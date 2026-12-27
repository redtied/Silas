import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkTheme, initialThemeName, LIGHT, BUILT_IN } from '../src/shared/theme'
import { resolvePortableLaunch } from '../src/shared/portable-launch'

test('fresh install selects a valid built-in light or dark theme', () => {
  assert.equal(initialThemeName(true), 'Steel')
  assert.equal(initialThemeName(false), 'Light')
  assert.ok(BUILT_IN.includes(LIGHT))
  assert.ok('theme' in checkTheme(LIGHT))
})
test('normal and development launches do not automatically select portable data', () => {
  assert.deepEqual(resolvePortableLaunch('C:\\Apps\\Silas.exe', true, 'win32', {}, () => false), { root: 'C:\\Apps', automatic: false })
  assert.deepEqual(resolvePortableLaunch('C:\\Apps\\electron.exe', false, 'win32', { PORTABLE_EXECUTABLE_DIR: 'D:\\Carry' }, () => true), { root: 'C:\\Apps', automatic: false })
})
test('the portable wrapper uses the external executable, not its temporary extracted app', () => {
  assert.deepEqual(resolvePortableLaunch('C:\\Temp\\Silas.exe', true, 'win32', {
    PORTABLE_EXECUTABLE_DIR: 'D:\\Carry',
    PORTABLE_EXECUTABLE_FILE: 'D:\\Carry\\Silas.exe',
  }, () => true), { root: 'D:\\Carry', automatic: true })
})
test('an incomplete or mismatched portable environment is refused', () => {
  assert.throws(() => resolvePortableLaunch('C:\\Temp\\Silas.exe', true, 'win32', {
    PORTABLE_EXECUTABLE_DIR: 'D:\\Carry',
    PORTABLE_EXECUTABLE_FILE: 'C:\\Apps\\Silas.exe',
  }, () => true), /Invalid portable/)
  assert.throws(() => resolvePortableLaunch('C:\\Temp\\Silas.exe', true, 'win32', {
    PORTABLE_EXECUTABLE_DIR: 'D:\\Carry',
  }, () => true), /Invalid portable/)
})
