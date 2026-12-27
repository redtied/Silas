import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { join, relative, isAbsolute, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { nativeTheme } from 'electron'
import { applyPageTheme, Settings } from '../src/main/settings'

test('native page preference accepts light, dark and system with legacy light fallback', () => {
  for (const mode of ['light', 'dark', 'system', undefined] as const) {
    applyPageTheme(mode)
    assert.equal(nativeTheme.themeSource, mode ?? 'light')
  }
})

test('website preference starts light independently of UI theme, saved choices persist', () => {
  const base = realpathSync(tmpdir())
  const dir = mkdtempSync(join(base, 'silas-page-theme-unit-'))
  const rel = relative(base, realpathSync(dir))
  assert.ok(!isAbsolute(rel) && !rel.includes(sep) && rel.startsWith('silas-page-theme-unit-'))
  const before = process.env.SILAS_TEST_DIR
  process.env.SILAS_TEST_DIR = dir
  try {
    const settings = new Settings(true)
    assert.equal(settings.get().pageTheme, 'light')
    assert.equal(settings.get().theme, 'Steel')
    assert.equal(new Settings(false).get().theme, 'Light')
    let changed = 0
    settings.onPageThemeChanged = () => { changed++ }
    settings.set({ pageTheme: 'dark' })
    assert.equal(nativeTheme.themeSource, 'dark')
    assert.equal(new Settings(false).get().pageTheme, 'dark')
    settings.set({ pageTheme: 'light' }); settings.set({ pageTheme: 'light' })
    assert.equal(changed, 2)
    assert.equal(new Settings(true).get().pageTheme, 'light')
    settings.set({ pageTheme: 'system' })
    assert.equal(new Settings(false).get().pageTheme, 'system')
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({language:'ru'}))
    const old = new Settings(true); applyPageTheme(old.get().pageTheme)
    assert.equal(old.get().pageTheme, 'light')
    assert.equal(nativeTheme.themeSource, 'light')
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({language:'ru',pageTheme:'invalid'}))
    assert.equal(new Settings(true).get().pageTheme, 'light')
  } finally {
    if (before === undefined) delete process.env.SILAS_TEST_DIR; else process.env.SILAS_TEST_DIR = before
    rmSync(dir, { recursive: true, force: true })
  }
})
