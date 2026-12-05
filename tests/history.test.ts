// Browsing history storage: one encrypted file per profile, only changed profiles are rewritten, old single-file format is migrated.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'silas-hist-'))
  process.env.SILAS_TEST_DIR = dir
  const { openVault } = await import('../src/main/vault')
  await openVault()
  const { History } = await import('../src/main/history')
  const h = new History()
  await h.load()
  return { dir, h, History }
}
const flush = async (h: { onExit(): void }) => { h.onExit(); await sleep(60) }

test('visits are written to a per-profile file, and come back after a restart', async () => {
  const { dir, h, History } = await fresh()
  try {
    h.visit(1, 'https://a.example/', 'A')
    h.visit(2, 'https://b.example/', 'B')
    await flush(h)
    assert.deepEqual(readdirSync(join(dir, 'history')).sort(), ['1.bin', '2.bin'])
    const again = new History(); await again.load()
    assert.equal(again.history(1)[0].url, 'https://a.example/')
    assert.equal(again.history(2)[0].url, 'https://b.example/')
    assert.equal(again.history(3).length, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a change in one profile rewrites only that profile’s file', async () => {
  const { dir, h } = await fresh()
  try {
    h.visit(1, 'https://a.example/', 'A'); h.visit(2, 'https://b.example/', 'B')
    await flush(h)
    const before2 = readFileSync(join(dir, 'history', '2.bin')).toString()
    const m2 = statSync(join(dir, 'history', '2.bin')).mtimeMs
    await sleep(30)
    h.visit(1, 'https://a2.example/', 'A2')
    await flush(h)
    assert.equal(readFileSync(join(dir, 'history', '2.bin')).toString(), before2)
    assert.equal(statSync(join(dir, 'history', '2.bin')).mtimeMs, m2, 'profile 2 must not be touched')
    assert.match(readFileSync(join(dir, 'history', '1.bin')).toString(), /a2\.example/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('clearing a profile removes its file', async () => {
  const { dir, h } = await fresh()
  try {
    h.visit(1, 'https://a.example/', 'A'); await flush(h)
    assert.ok(existsSync(join(dir, 'history', '1.bin')))
    h.clear(1); await flush(h)
    assert.ok(!existsSync(join(dir, 'history', '1.bin')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the old single history.bin is migrated into per-profile files and kept as .migrated', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-hist-'))
  process.env.SILAS_TEST_DIR = dir
  try {
    // legacy format: Russian keys, exactly as an older Silas wrote them
    const old = { 'и': { '5': [{ url: 'https://old.example/', title: 'Old', 'когда': 1 }] }, 'з': { '5': [{ url: 'https://bm.example/', title: 'BM', 'когда': 2 }] } }
    writeFileSync(join(dir, 'history.bin'), Buffer.from('ENC1' + JSON.stringify(old)))
    const { openVault } = await import('../src/main/vault'); await openVault()
    const { History } = await import('../src/main/history')
    const h = new History(); await h.load(); await sleep(80)
    assert.equal(h.history(5)[0].url, 'https://old.example/')
    assert.equal(h.bookmarks(5)[0].url, 'https://bm.example/')
    assert.ok(existsSync(join(dir, 'history', '5.bin')))
    assert.ok(existsSync(join(dir, 'history.bin.migrated')) && !existsSync(join(dir, 'history.bin')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('an unreadable profile file is never overwritten', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-hist-'))
  process.env.SILAS_TEST_DIR = dir
  try {
    mkdirSync(join(dir, 'history'))
    writeFileSync(join(dir, 'history', '7.bin'), 'not encrypted garbage')
    const { openVault } = await import('../src/main/vault'); await openVault()
    const { History } = await import('../src/main/history')
    const h = new History(); await h.load()
    h.visit(7, 'https://new.example/', 'New'); await flush(h)
    assert.equal(readFileSync(join(dir, 'history', '7.bin')).toString(), 'not encrypted garbage')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('restoring from a backup replaces the state: profiles missing in the backup lose their files', async () => {
  const { dir, h } = await fresh()
  try {
    h.visit(1, 'https://a.example/', 'A'); h.visit(2, 'https://b.example/', 'B'); await flush(h)
    h.restore(JSON.stringify({ ii: { '1': [{ url: 'https://restored.example/', title: 'R', when: 3 }] }, zz: {} }))
    await flush(h)
    assert.deepEqual(readdirSync(join(dir, 'history')), ['1.bin'])
    assert.match(readFileSync(join(dir, 'history', '1.bin')).toString(), /restored\.example/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
