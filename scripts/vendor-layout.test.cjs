const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, writeFileSync, symlinkSync, rmSync, unlinkSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { assertVendorLayout, platformHelpers, license } = require('./vendor-layout.cjs')
for (const [platform, helpers] of Object.entries(platformHelpers)) test(platform + ' exact vendor contents only', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'silas-vendor-layout-'))
  const dir = join(scratch, 'vendor'), outside = join(scratch, 'outside')
  try {
    mkdirSync(dir); writeFileSync(outside, 'synthetic data')
    const expected = [license, ...helpers]
    for (const name of expected) writeFileSync(join(dir, name), 'synthetic fixture')
    assert.doesNotThrow(() => assertVendorLayout(dir, helpers))
    for (const name of ['private.txt', '.env', 'wireproxy.log']) {
      writeFileSync(join(dir, name), 'synthetic'); assert.throws(() => assertVendorLayout(dir, helpers), /Unexpected vendor entry/); unlinkSync(join(dir, name))
    }
    mkdirSync(join(dir, 'private')); assert.throws(() => assertVendorLayout(dir, helpers), /Unexpected vendor entry/); rmSync(join(dir, 'private'), { recursive:true })
    symlinkSync(outside, join(dir, 'unknown-link')); assert.throws(() => assertVendorLayout(dir, helpers), /Unexpected vendor entry/); unlinkSync(join(dir, 'unknown-link'))
    unlinkSync(join(dir, expected[1])); assert.throws(() => assertVendorLayout(dir, helpers), /Missing vendor entry/)
    assert.doesNotThrow(() => assertVendorLayout(dir, helpers, { allowMissing:true }))
    symlinkSync(outside, join(dir, expected[1])); assert.throws(() => assertVendorLayout(dir, helpers), /regular file/); unlinkSync(join(dir, expected[1]))
    mkdirSync(join(dir, expected[1])); assert.throws(() => assertVendorLayout(dir, helpers), /regular file/)
    symlinkSync(dir, join(scratch, 'vendor-link')); assert.throws(() => assertVendorLayout(join(scratch, 'vendor-link'), helpers), /real directory/)
  } finally { rmSync(scratch, { recursive:true, force:true }) }
})
