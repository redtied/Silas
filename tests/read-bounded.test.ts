import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileSizeError, readBounded, readBoundedSync } from '../src/main/read-bounded'

test('bounded file read accepts exact limits and rejects oversized and non-file paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-read-bounded-'))
  try {
    const path = join(dir, 'input')
    writeFileSync(path, '1234')
    assert.equal(readBoundedSync(path, 4).toString(), '1234')
    assert.equal((await readBounded(path, 4)).toString(), '1234')
    assert.throws(() => readBoundedSync(path, 3), FileSizeError)
    await assert.rejects(readBounded(path, 3), FileSizeError)
    assert.throws(() => readBoundedSync(dir, 1000))
    await assert.rejects(readBounded(dir, 1000))
    writeFileSync(path, '')
    assert.equal(readBoundedSync(path, 0).length, 0)
    assert.equal((await readBounded(path, 0)).length, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('plain-file reads reject a symlink without opening it', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-read-bounded-'))
  try {
    const input = join(dir, 'input')
    const link = join(dir, 'link')
    writeFileSync(input, 'data')
    try { symlinkSync(input, link, 'file') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EPERM') { t.skip('platform denies symlink creation'); return }
      throw e
    }
    assert.throws(() => readBoundedSync(link, 10, true))
    await assert.rejects(readBounded(link, 10, { noLinks: true }))
    assert.equal(readBoundedSync(input, 10, true).toString(), 'data')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('cache freshness is checked on the actual bounded descriptor', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'silas-read-fresh-'))
  try {
    const file = join(dir,'cache')
    writeFileSync(file,'fresh')
    assert.equal((await readBounded(file,10,{noLinks:true,maxAgeMs:3600_000})).toString(),'fresh')
    const old = new Date(Date.now()-2*3600_000)
    utimesSync(file,old,old)
    await assert.rejects(readBounded(file,10,{noLinks:true,maxAgeMs:3600_000}),/stale/)
  } finally { rmSync(dir,{recursive:true,force:true}) }
})
